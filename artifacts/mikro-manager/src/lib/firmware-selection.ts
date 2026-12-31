import { z } from "zod/v4";
import type { FirmwareInventoryPage } from "@workspace/api-client-react";

type Selection = { group: string; mixed: boolean; page: number; bucket?: string; from: number };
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
const params = z.object({
  group: groupId,
  mixed: z.enum(["true", "false"]).transform((v) => v === "true"),
  page,
  from: page,
  bucket: key.optional(),
});
export function readSelection(search: string): Selection | null {
  const q = new URLSearchParams(search);
  if (["group", "mixed", "page", "from", "bucket"].some((name) => q.getAll(name).length > 1)) return null;
  const result = params.safeParse({
    group: q.get("group") ?? "all",
    mixed: q.get("mixed") ?? "false",
    page: q.get("page") ?? "1",
    bucket: q.get("bucket") ?? undefined,
    from: q.get("from") ?? "1",
  });
  return result.success ? result.data : null;
}
// Every link names the filter, so opening a count, paging its devices and
// going back all keep the same breakdown.
export function inventoryLink({
  group,
  mixed,
  page = 1,
  bucket,
  from = 1,
}: Pick<Selection, "group" | "mixed"> & Partial<Selection>) {
  const q = new URLSearchParams({ group, page: String(page) });
  if (mixed) q.set("mixed", "true");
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
  group: groupId,
  mixed: z.boolean(),
  groups: z.array(z.object({ key: groupId, name: z.string() })),
  totalDevices: count,
  missingVersion: count,
  mixedModels: count,
  mixedDevices: count,
  mixedMissingVersion: count,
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
  const { bucket, group, mixed, page } = selection;
  // The filter narrows the listed combinations; the other totals never change.
  const listed = mixed ? data.mixedDevices : data.totalDevices;
  if (
    data.group !== group ||
    data.mixed !== mixed ||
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
