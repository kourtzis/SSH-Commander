import { z } from "zod/v4";
import type { BackupCoveragePage } from "@workspace/api-client-react";

const count = z.number().int().nonnegative();
const id = z.number().int().positive();
const instant = z.iso.datetime({ offset: true });
const counts = z
  .object({ total: count, current: count, overdue: count, never: count, failed: count })
  .refine((c) => c.current + c.overdue + c.never === c.total && c.failed <= c.total);
const device = z.object({
  id,
  name: z.string(),
  freshness: z.enum(["current", "overdue", "never"]),
  lastSuccessId: id.nullable(),
  lastSuccessAt: instant.nullable(),
  attemptId: id.nullable(),
  attemptAt: instant.nullable(),
  latestFailed: z.boolean(),
});
export const selection = z.object({
  group: z.string().regex(/^(all|ungrouped|[1-9]\d{0,9})$/),
  status: z.enum(["all", "current", "overdue", "never", "failed"]),
  page: z
    .string()
    .regex(/^[1-9]\d{0,9}$/)
    .transform(Number)
    .refine((n) => n <= 2147483647),
});
export type CoverageSelection = z.output<typeof selection>;
const snapshot = z.object({
  complete: z.literal(true),
  asOf: instant,
  overall: counts,
  groups: z.array(z.object({ key: z.string(), name: z.string(), counts })),
  items: z.array(device),
  group: z.string(),
  status: selection.shape.status,
  page: id,
  pages: id,
  total: count,
});
// A successful HTTP response alone does not establish that all the counts
// and the requested page were received. Never default missing data to zero.
export function completeSnapshot(raw: unknown, params: CoverageSelection): BackupCoveragePage | null {
  const result = snapshot.safeParse(raw);
  if (!result.success) return null;
  const data = result.data;
  const { group, status, page } = params;
  const byKey = new Map(data.groups.map((g) => [g.key, g.counts]));
  const selected = group === "all" ? data.overall : byKey.get(group);
  if (
    !selected ||
    data.group !== group ||
    data.status !== status ||
    !byKey.has("ungrouped") ||
    byKey.size !== data.groups.length ||
    data.groups.some((g) => g.counts.total > data.overall.total) ||
    data.total !== selected[status === "all" ? "total" : status] ||
    data.pages !== Math.max(1, Math.ceil(data.total / 25)) ||
    data.page !== Math.min(page, data.pages) ||
    data.items.length !== Math.min(25, data.total - (data.page - 1) * 25) ||
    new Set(data.items.map((d) => d.id)).size !== data.items.length
  )
    return null;
  for (const d of data.items) {
    if (
      (d.lastSuccessId === null) !== (d.lastSuccessAt === null) ||
      (d.freshness === "never") !== (d.lastSuccessAt === null) ||
      (d.attemptId === null) !== (d.attemptAt === null) ||
      (d.latestFailed
        ? !d.attemptId || d.attemptId === d.lastSuccessId
        : d.attemptId !== d.lastSuccessId || d.attemptAt !== d.lastSuccessAt) ||
      (d.attemptAt && Date.parse(d.attemptAt) > Date.parse(data.asOf)) ||
      (d.lastSuccessAt && (!d.attemptAt || Date.parse(d.lastSuccessAt) > Date.parse(d.attemptAt))) ||
      (status !== "all" && (status === "failed" ? !d.latestFailed : status !== d.freshness))
    )
      return null;
  }
  return data;
}
