import { auditLogTable as events } from "@workspace/db";
import { and, desc, eq, ilike, lte, or, sql } from "drizzle-orm";
import { z } from "zod/v4";

// Keep the wire timestamp: converting the end of a minute to JS Date loses
// the last 999 microseconds. Require an explicit offset on both transports.
const instant = z.iso
  .datetime({ offset: true })
  .max(32)
  .refine(
    (value) =>
      /T\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/.test(value) &&
      !value.startsWith("0000") &&
      Number.isFinite(Date.parse(value)),
  );
const id = z.int().positive().max(2147483647);
const literal = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\p{Cc}\p{Cs}]*$/u)
    .trim();
const fields = z.strictObject({
  from: instant,
  to: instant,
  q: literal(200).optional(),
  userId: id.optional(),
  action: literal(100).optional(),
  resourceType: literal(80).optional(),
});

function micros(value: string) {
  const fraction = value.match(/\.(\d+)/)?.[1] ?? "";
  return BigInt(Date.parse(value)) * 1000n + BigInt(fraction.padEnd(6, "0").slice(3));
}
type Filters = Partial<z.infer<typeof fields>>;
const ordered = ({ from, to }: Filters) =>
  !from ||
  !to ||
  (instant.safeParse(from).success && instant.safeParse(to).success && micros(from) <= micros(to));

export const auditSelection = fields.refine(ordered);
export const auditDownload = z.strictObject({
  filters: auditSelection,
  cutoff: id,
  asOf: z.iso.datetime({ precision: 3 }),
  revision: z.string().regex(/^[0-9a-f]{64}$/),
});
// Do not coerce ambiguous IDs, arrays or empty filters to a broader query.
const unsigned = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,9})$/)
  .transform(Number)
  .pipe(z.int().max(2147483647));
export const auditQuery = fields
  .partial()
  .extend({
    userId: unsigned.pipe(id).optional(),
    cutoff: unsigned.optional(),
    limit: unsigned.optional(),
    offset: unsigned.optional(),
  })
  .strict()
  .refine(ordered);

export const auditOrder = [desc(events.createdAt), desc(events.id)];
export function auditWhere(filters: Filters, cutoff?: number) {
  const { userId, action, resourceType, q, from, to } = filters;
  const pattern = q && `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  return and(
    cutoff !== undefined ? lte(events.id, cutoff) : undefined,
    userId ? eq(events.userId, userId) : undefined,
    action ? eq(events.action, action) : undefined,
    resourceType ? eq(events.resourceType, resourceType) : undefined,
    pattern
      ? or(
          ilike(events.username, pattern),
          ilike(events.action, pattern),
          ilike(events.resourceName, pattern),
        )
      : undefined,
    from ? sql`${events.createdAt} >= ${from}::timestamptz` : undefined,
    to ? sql`${events.createdAt} <= ${to}::timestamptz` : undefined,
  );
}
