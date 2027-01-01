import { changes, db } from "@workspace/db";
import { type ChangeCalendar, GetChangeCalendarQueryParams } from "@workspace/api-zod";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { type Actor, denied } from "../governance/access.js";
import { PolicyError } from "../rollout-policy.js";
import { visibleChanges } from "./records.js";

const pageSize = 30;
const query = GetChangeCalendarQueryParams.strict();
// Reject repeated parameters and non-decimal IDs before Orval coerces strings.
const selection = z
  .record(z.string(), z.string())
  .refine((fields) =>
    ["day", "page", "focus"].every((key) => fields[key] === undefined || /^[1-9]\d{0,9}$/.test(fields[key])),
  )
  .transform((fields) => fields as z.input<typeof query>)
  .pipe(query)
  .refine((request) => {
    if (!/^[A-Za-z][\w.+/-]*$/.test(request.zone)) return false;
    try {
      new Intl.DateTimeFormat("en", { timeZone: request.zone });
    } catch {
      return false;
    }
    // A focus link derives its whole selection from one authorized record.
    if (request.focus) return Object.keys(request).length === 2;
    return (
      request.month !== undefined &&
      !request.month.startsWith("0000") &&
      !/[\u0000-\u001f]/.test(request.q ?? "")
    );
  });

export async function changeCalendar(u: Actor, raw: unknown): Promise<ChangeCalendar> {
  const parsed = selection.safeParse(raw);
  if (!parsed.success) throw new PolicyError("Choose a valid calendar month, day and time zone.", 400);
  const request = parsed.data;
  const visible = visibleChanges(u);
  const local = sql`timezone(${request.zone}, ${changes.due})`;
  const title = sql<string>`(${changes.plan}->'definition'->>'title')`;

  // Counts, the focus rank and the result page must all see the same rows,
  // even when a new request is submitted during the read.
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      let { month, day, page = 1 } = request;
      const filter = request.q?.trim();
      let focusDue: string | undefined;
      if (request.focus) {
        const [target] = await tx
          .select({
            date: sql<string>`to_char(${local}, 'YYYY-MM-DD')`,
            due: sql<string>`${changes.due}::text`,
          })
          .from(changes)
          .where(and(visible, eq(changes.id, request.focus)));
        if (!target) throw denied();
        focusDue = target.due;
        month = target.date.slice(0, 7);
        day = Number(target.date.slice(8));
      }
      if (!month) throw new PolicyError("Choose a calendar month.", 400);
      const first = `${month}-01`;
      const last = new Date(`${first}T00:00:00Z`);
      last.setUTCMonth(last.getUTCMonth() + 1, 0);
      const counts = Array<number>(last.getUTCDate()).fill(0);
      if (day && day > counts.length) throw new PolicyError("That day does not exist in this month.", 400);

      // Compare wall dates at the actual instant, including repeated or skipped
      // midnights. The outer UTC bounds limit candidates before zone conversion.
      const monthScope = and(
        visible,
        sql`${changes.due} >= (${first}::date - interval '1 day') at time zone 'UTC'`,
        sql`${changes.due} < (${first}::date + interval '1 month 1 day') at time zone 'UTC'`,
        sql`${local} >= ${first}::date and ${local} < ${first}::date + interval '1 month'`,
        filter
          ? sql`strpos(lower('#' || ${changes.id}::text || ' ' || ${title}), lower(${filter})) > 0`
          : undefined,
      );
      const localDay = sql<number>`extract(day from ${local})::int`;
      const totals = await tx
        .select({ day: localDay, count: sql<number>`count(*)::int` })
        .from(changes)
        .where(monthScope)
        .groupBy(sql`1`);
      for (const row of totals) counts[row.day - 1] = row.count;
      const total = day ? counts[day - 1] : counts.reduce((a, b) => a + b, 0);
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const scope = and(monthScope, day ? sql`${localDay} = ${day}` : undefined);
      if (focusDue) {
        // Use the original timestamp precision and the same tiebreaker as the list.
        const [rank] = await tx
          .select({ before: sql<number>`count(*)::int` })
          .from(changes)
          .where(
            and(
              scope,
              sql`(${changes.due}, ${changes.id}) <
          (${focusDue}::timestamptz, ${request.focus})`,
            ),
          );
        page = Math.floor(rank.before / pageSize) + 1;
      }
      page = Math.min(page, pages);
      const rows = await tx
        .select({
          id: changes.id,
          title,
          state: changes.state,
          paused: changes.paused,
          version: sql<number>`(${changes.plan}->>'version')::int`,
          due: changes.due,
          sourceId: changes.sourceId,
          deviceCount: sql<number>`jsonb_array_length(${changes.plan}->'preview'->'devices')`,
        })
        .from(changes)
        .where(scope)
        .orderBy(changes.due, changes.id)
        .limit(pageSize)
        .offset((page - 1) * pageSize);
      return {
        month,
        day,
        counts,
        page,
        pages,
        total,
        changes: rows.map((r) => ({ ...r, sourceId: r.sourceId ?? undefined, due: r.due.toISOString() })),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
