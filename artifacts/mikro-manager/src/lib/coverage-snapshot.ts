import { z } from "zod/v4";
import type { BackupCoveragePage } from "@workspace/api-client-react";

const count = z.number().int().nonnegative();
const id = z.number().int().positive();
const instant = z.iso.datetime({ offset: true });
const counts = z
  .object({ total: count, current: count, overdue: count, never: count, failed: count, repeated: count })
  .refine(
    (c) => c.current + c.overdue + c.never === c.total && c.failed <= c.total && c.repeated <= c.total,
  );
const device = z.object({
  id,
  name: z.string(),
  freshness: z.enum(["current", "overdue", "never"]),
  lastSuccessId: id.nullable(),
  lastSuccessAt: instant.nullable(),
  attemptId: id.nullable(),
  attemptAt: instant.nullable(),
  latestFailed: z.boolean(),
  failedAttempts: count,
  failedDays: count.max(7),
  // An older API does not send this. Silence would read as "nothing waiting".
  openBackup: z.enum(["none", "waiting", "running"]),
});
// Seven dates, both ends included.
const days = z
  .object({ zone: z.string(), first: z.iso.date(), last: z.iso.date() })
  .refine((d) => Date.parse(d.last) - Date.parse(d.first) === 6 * 86_400_000);
export const selection = z.object({
  group: z.string().regex(/^(all|ungrouped|[1-9]\d{0,9})$/),
  status: z.enum(["all", "current", "overdue", "never", "failed", "repeated"]),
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
  days,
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
export function completeSnapshot(
  raw: unknown,
  params: CoverageSelection & { zone: string },
): BackupCoveragePage | null {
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
    data.days.zone !== params.zone ||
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
  for (const [i, d] of data.items.entries()) {
    const above = data.items[i - 1];
    if (
      (d.lastSuccessId === null) !== (d.lastSuccessAt === null) ||
      (d.freshness === "never") !== (d.lastSuccessAt === null) ||
      (d.attemptId === null) !== (d.attemptAt === null) ||
      (d.latestFailed
        ? !d.attemptId || d.attemptId === d.lastSuccessId
        : d.attemptId !== d.lastSuccessId || d.attemptAt !== d.lastSuccessAt) ||
      (d.attemptAt && Date.parse(d.attemptAt) > Date.parse(data.asOf)) ||
      (d.lastSuccessAt && (!d.attemptAt || Date.parse(d.lastSuccessAt) > Date.parse(d.attemptAt))) ||
      // Days need attempts and attempts need days, never more days than attempts.
      d.failedDays > d.failedAttempts ||
      !d.failedDays !== !d.failedAttempts ||
      (d.failedAttempts && !d.attemptId) ||
      (status === "failed" && !d.latestFailed) ||
      (status === "repeated" && d.failedDays < 2) ||
      // The page says the worst devices come first, so check that they do.
      (status === "repeated" &&
        above &&
        (d.failedDays - above.failedDays || d.failedAttempts - above.failedAttempts) > 0) ||
      // The same for the longest wait. How names sort depends on the database, so
      // the name order of equal times can't be checked here.
      (status === "overdue" &&
        above &&
        Date.parse(d.lastSuccessAt!) < Date.parse(above.lastSuccessAt!)) ||
      (["current", "overdue", "never"].includes(status) && status !== d.freshness)
    )
      return null;
  }
  return data;
}
