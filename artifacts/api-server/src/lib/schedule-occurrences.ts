import {
  db,
  scheduleOccurrences as history,
  schedulesTable as schedules,
  type Schedule,
} from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { computeNextRun } from "./schedule-math.js";
import type { Tx } from "./operations/queue.js";

export const historyCapacity = 500;
export type Decision =
  | "empty"
  | "previous"
  | "window"
  | "targets"
  | "template"
  | "access"
  | "policy"
  | "deferred"
  | "queued"
  | "review"
  | "missed";

// Only the advancing tick knows which slots it passed over. Never reconstruct
// older history from today's (possibly edited) schedule on a read. The open
// upper bound matters: the interval engine can leave an exactly-due slot next.
function passedOver(s: Schedule, observed: Date, next: Date | null): Date[] {
  if (!next || !s.nextRunAt || !s.recordingSince || s.type === "once" || next <= s.nextRunAt) return [];
  const start = +s.nextRunAt;
  const end = Math.min(+observed + 1, +next);
  const since = +s.recordingSince;
  if (end <= since) return [];
  const slots: Date[] = [];
  if (s.type === "interval") {
    const step = (s.intervalMinutes ?? 0) * 60000;
    if (step <= 0) return [];
    const count = Math.ceil((end - start) / step) - 1;
    const first = Math.max(1, count - historyCapacity + 2, Math.ceil((since - start) / step));
    for (let i = first; i <= count; i++) slots.push(new Date(start + i * step));
    return slots;
  }
  // Bound work even for very old rules. Start close enough to retain the
  // latest daily/weekly slots. Monthly rules can omit a fifth weekday.
  const days = s.type === "daily" ? 1 : s.type === "weekly" ? 7 : 124;
  let cursor = new Date(Math.max(start, since - 1, end - (historyCapacity + 1) * days * 86400000));
  for (let i = 0; i < historyCapacity * 8; i++) {
    const slot = computeNextRun(s, cursor);
    if (!slot || !(slot > cursor && +slot < end)) break;
    slots.push(slot);
    cursor = slot;
  }
  return slots.slice(1 - historyCapacity);
}

// Called under the schedule row lock in the same transaction as advancement,
// tasks and approval/queue creation. A failed check may be superseded by a
// retry, but never overwrite a committed decision with a later observation.
export async function recordOccurrence(
  tx: Tx,
  s: Schedule,
  observedAt: Date,
  next: Date | null,
  decision: Decision,
  jobId?: number,
  reviewId?: number,
) {
  if (!s.nextRunAt) return;
  const base = { scheduleId: s.id, observedAt };
  await tx
    .insert(history)
    .values({
      ...base,
      plannedAt: s.nextRunAt,
      decision,
      jobId,
      reviewId,
    })
    .onConflictDoUpdate({
      target: [history.scheduleId, history.plannedAt],
      set: { observedAt, decision, jobId: jobId ?? null, reviewId: reviewId ?? null, retried: true },
      setWhere: eq(history.decision, "deferred"),
    });
  const missed = passedOver(s, observedAt, next);
  if (missed.length)
    await tx
      .insert(history)
      .values(missed.map((plannedAt) => ({ ...base, plannedAt, decision: "missed" })))
      .onConflictDoNothing();
  await tx.execute(sql`delete from schedule_occurrences where schedule_id=${s.id}
    and planned_at <= (select planned_at from schedule_occurrences where schedule_id=${s.id}
      order by planned_at desc offset ${historyCapacity} limit 1)`);
}

// Failure paths run after the dispatch transaction rolled back. Recheck the
// due slot before recording so a losing tick cannot overwrite a newer result.
export async function recordScheduleFailure(
  s: Schedule,
  observed: Date,
  decision: Decision,
  update?: Partial<typeof schedules.$inferInsert>,
) {
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(schedules)
      .where(
        and(
          eq(schedules.id, s.id),
          eq(schedules.enabled, true),
          eq(schedules.jobId, s.jobId),
          eq(schedules.nextRunAt, s.nextRunAt!),
        ),
      )
      .for("update");
    if (!current) return;
    if (update) await tx.update(schedules).set(update).where(eq(schedules.id, s.id));
    await recordOccurrence(tx, current, observed, update?.nextRunAt ?? null, decision);
  });
}
