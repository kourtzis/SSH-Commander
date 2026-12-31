import { z } from "zod/v4";
import type { FirmwareInventoryPage } from "@workspace/api-client-react";

export type InventoryFilters = Pick<FirmwareInventoryPage, "group" | "mixed" | "observed" | "days">;
type Selection = InventoryFilters & { page: number; bucket?: string; from: number };
export const defaults: Selection = {
  group: "all",
  mixed: false,
  observed: "any",
  days: 30,
  page: 1,
  from: 1,
};
const key = z.string().regex(/^[0-9a-f]{64}$/);
const groupId = z
  .string()
  .regex(/^(all|ungrouped|[1-9]\d{0,9})$/)
  .refine((v) => v === "all" || v === "ungrouped" || Number(v) <= 2147483647);
const positive = z.number().int().positive();
const count = z.number().int().nonnegative();
const page = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .transform(Number)
  .refine((n) => n <= 2147483647);
const observed = z.enum(["any", "older", "undated"]);
const params = z.object({
  group: groupId,
  mixed: z.enum(["true", "false"]).transform((v) => v === "true"),
  observed,
  days: page.refine((n) => n <= 3650),
  page,
  from: page,
  bucket: key.optional(),
});
export function readSelection(search: string): Selection | null {
  const q = new URLSearchParams(search);
  const names = ["group", "mixed", "observed", "days", "page", "from", "bucket"];
  if (names.some((name) => q.getAll(name).length > 1)) return null;
  const result = params.safeParse({
    group: q.get("group") ?? defaults.group,
    mixed: q.get("mixed") ?? String(defaults.mixed),
    observed: q.get("observed") ?? defaults.observed,
    days: q.get("days") ?? String(defaults.days),
    page: q.get("page") ?? "1",
    bucket: q.get("bucket") ?? undefined,
    from: q.get("from") ?? "1",
  });
  return result.success ? result.data : null;
}
// Every link names the filters, so opening a count, paging its devices and
// going back all keep the same breakdown.
export function inventoryLink({
  group,
  mixed,
  observed,
  days,
  page = 1,
  bucket,
  from = 1,
}: InventoryFilters & Partial<Selection>) {
  const q = new URLSearchParams({ group, page: String(page) });
  if (mixed) q.set("mixed", "true");
  if (observed !== defaults.observed) q.set("observed", observed);
  if (days !== defaults.days) q.set("days", String(days));
  if (bucket) {
    q.set("bucket", bucket);
    q.set("from", String(from));
  }
  return `/firmware?${q}`;
}

// The generated client is type-only at runtime. Do not trust an incomplete
// response, or let a previous filter's page stand in for a fresh selection.
const value = z.string().nullable();
const snapshot = z.object({
  asOf: z.iso.datetime({ offset: true }),
  group: groupId,
  mixed: z.boolean(),
  observed,
  days: positive,
  groups: z.array(z.object({ key: groupId, name: z.string() })),
  totalDevices: count,
  missingVersion: count,
  mixedModels: count,
  mixedDevices: count,
  mixedMissingVersion: count,
  olderDevices: count,
  undatedDevices: count,
  listedDevices: count,
  totalBuckets: count,
  page: positive,
  pages: positive,
  buckets: z.array(
    z.object({ key, vendor: value, model: value, version: value, count: positive, mixed: z.boolean() }),
  ),
  devices: z.array(
    z.object({
      id: positive,
      name: z.string(),
      address: z.string(),
      observedAt: z.iso.datetime({ offset: true }).nullable(),
    }),
  ),
});
export function checkedInventory(raw: unknown, selection: Selection): FirmwareInventoryPage | null {
  const parsed = snapshot.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  const { bucket, group, mixed, observed, days, page } = selection;
  // The filters narrow the listed combinations; the other totals never change.
  // One filter alone must list exactly its own total. Both list the overlap.
  const listed = data.listedDevices;
  const dated = { any: data.totalDevices, older: data.olderDevices, undated: data.undatedDevices }[observed];
  const limit = Date.parse(data.asOf) - days * 86_400_000;
  if (
    data.group !== group ||
    data.mixed !== mixed ||
    data.observed !== observed ||
    data.days !== days ||
    data.olderDevices + data.undatedDevices > data.totalDevices ||
    listed > dated ||
    (!mixed && listed !== dated) ||
    (mixed && listed > data.mixedDevices) ||
    (mixed && observed === "any" && listed !== data.mixedDevices) ||
    (group !== "all" && !data.groups.some((g) => g.key === group)) ||
    data.missingVersion > data.totalDevices ||
    data.mixedDevices > data.totalDevices ||
    data.mixedMissingVersion > data.missingVersion ||
    data.mixedModels * 2 > data.mixedDevices - data.mixedMissingVersion ||
    (data.mixedModels === 0) !== (data.mixedDevices === 0) ||
    data.totalBuckets > listed ||
    (data.totalBuckets === 0) !== (listed === 0) ||
    data.buckets.reduce((n, b) => n + b.count, 0) > listed ||
    (mixed && data.buckets.some((b) => !b.mixed || !b.vendor?.trim() || !b.model?.trim())) ||
    (observed === "undated" && data.devices.some((d) => d.observedAt !== null)) ||
    (observed === "older" &&
      data.devices.some((d) => d.observedAt === null || Date.parse(d.observedAt) > limit)) ||
    new Set(data.buckets.map((b) => b.key)).size !== data.buckets.length ||
    new Set(data.devices.map((d) => d.id)).size !== data.devices.length
  )
    return null;
  if (bucket && (data.buckets.length !== 1 || data.buckets[0].key !== bucket)) return null;
  const total = bucket ? data.buckets[0].count : data.totalBuckets;
  const expected = Math.min(25, total - (data.page - 1) * 25);
  if (
    data.pages !== Math.max(1, Math.ceil(total / 25)) ||
    data.page !== Math.min(page, data.pages) ||
    (bucket
      ? data.devices.length !== expected
      : data.devices.length !== 0 || data.buckets.length !== expected)
  )
    return null;
  return data;
}
