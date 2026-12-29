// Projection only: never run a worker, review sweep, recovery or delivery.
import { and, count, desc, eq, gte, inArray, lt, notInArray, sql } from "drizzle-orm";
import { GetShiftHandoverResponse } from "@workspace/api-zod";
import {
  db,
  workQueue as q,
  routerGroupsTable as groups,
  changes,
  alertEventsTable as events,
  scheduleOccurrences as history,
  schedulesTable as schedules,
  batchJobsTable as jobs,
  jobTasksTable as tasks,
  changeReviews as reviews,
} from "@workspace/db";
import { deliveryStatus, recordedStatus } from "../fleet-insights.js";
import { done } from "../orchestration/plan.js";
import { historyCapacity } from "../schedule-occurrences.js";
import { outcome } from "../schedule-history.js";
import { getSetting } from "../app-settings.js";
import { defaults, limitsKey, log, waiting, type Tx } from "./queue.js";
import { observe, reasonFilter } from "./observation.js";
import type { ShiftWindow } from "./shift-window.js";

type Section = ReturnType<typeof GetShiftHandoverResponse.parse>["queue"];
type Entry = Section["entries"][number];
const limit = 20;
const totalRows = sql<number>`count(*) over ()::int`;
const unavailable: Section = { total: null, incomplete: true, entries: [] };
function section(total: number, entries: Entry[], gaps = false): Section {
  const shown = entries.slice(0, limit);
  return {
    total,
    entries: shown,
    incomplete:
      gaps ||
      shown.reduce((n, row) => n + row.count, 0) < total ||
      shown.some((r) => r.code === "unknown" || r.code === "unavailable" || r.code.startsWith("legacy_")),
  };
}

async function blockers(tx: Tx, at: Date) {
  const states = [...waiting, "active", "interrupted"];
  const rows = await tx
    .select({ state: q.state, n: count() })
    .from(q)
    .where(inArray(q.state, states))
    .groupBy(q.state);
  const counts = Object.fromEntries(states.map((s) => [s, rows.find((r) => r.state === s)?.n ?? 0]));
  const limits = await getSetting(limitsKey, defaults, tx);
  // A group ID is enough to evaluate membership. Do not copy display names
  // or resources from the console into handover entries.
  const options = limits.groups.length
    ? await tx
        .select({ id: groups.id, name: sql<string>`''` })
        .from(groups)
        .where(
          inArray(
            groups.id,
            limits.groups.map((g) => g.id),
          ),
        )
        .limit(16)
    : [];
  const { observation } = await observe(tx, counts, limits, options, at, +at);
  if (observation.unavailable) return unavailable;
  const entries: Entry[] = [];
  if (counts.interrupted) entries.push({ code: "verify-device", count: counts.interrupted });
  for (const reason of observation.reasons) {
    if (reason.key === "clear") continue;
    const [code, ref] = reasonFilter.parse(reason.key).split(":");
    entries.push({ code: code as Entry["code"], count: reason.count, ...(ref && { id: Number(ref) }) });
  }
  return section(
    entries.reduce((n, r) => n + r.count, 0),
    entries,
    observation.membershipUnknown,
  );
}

async function openChanges(tx: Tx) {
  const rows = await tx
    .select({
      id: changes.id,
      at: changes.due,
      state: changes.state,
      paused: changes.paused,
      total: totalRows,
    })
    .from(changes)
    .where(notInArray(changes.state, done))
    .orderBy(changes.due, changes.id)
    .limit(limit);
  const open = ["scheduled", "checking", "backup", "review", "running", "verify", "held"] as const;
  return section(
    rows[0]?.total ?? 0,
    rows.map(({ id, at, state, paused }) => ({
      id,
      at,
      paused,
      code: open.find((key) => key === state) ?? "unknown",
      count: 1,
    })),
  );
}

async function failures(tx: Tx, { from, to }: ShiftWindow) {
  // One record per event, not per recipient. Preserve the old aggregate
  // with an explicit warning rather than inferring missing channel outcomes.
  const rows = await tx
    .select({
      id: events.id,
      at: events.createdAt,
      status: recordedStatus,
      legacy: sql<boolean>`${deliveryStatus} = 'legacy'`,
      total: totalRows,
    })
    .from(events)
    .where(
      and(
        gte(events.createdAt, from),
        lt(events.createdAt, to),
        sql`${deliveryStatus} <> 'inbox_only'`,
        sql`${recordedStatus} in ('failed','partial','no_destination')`,
      ),
    )
    .orderBy(desc(events.createdAt), desc(events.id))
    .limit(limit);
  const allowed = [
    "failed",
    "partial",
    "no_destination",
    "legacy_failed",
    "legacy_partial",
    "legacy_no_destination",
  ] as const;
  return section(
    rows[0]?.total ?? 0,
    rows.map(({ id, at, status, legacy }) => ({
      id,
      at,
      count: 1,
      code: allowed.find((k) => k === (legacy ? `legacy_${status}` : status)) ?? "unknown",
    })),
  );
}

async function occurrences(tx: Tx, { from, to }: ShiftWindow) {
  // Count planned slots before paging; only inspect status metadata for
  // the newest twenty. Reuse Scheduler's decision and task-start semantics.
  const slots = tx
    .select({
      slotId: history.scheduleId,
      planned: history.plannedAt,
      observed: history.observedAt,
      decision: history.decision,
      retried: history.retried,
      dispatch: history.jobId,
      approval: history.reviewId,
      total: totalRows.as("total"),
    })
    .from(history)
    .where(and(gte(history.plannedAt, from), lt(history.plannedAt, to)))
    .orderBy(desc(history.plannedAt), desc(history.scheduleId))
    .limit(limit)
    .as("slots");
  const rows = await tx
    .select({
      id: slots.slotId,
      plannedAt: slots.planned,
      observedAt: slots.observed,
      decision: slots.decision,
      retried: slots.retried,
      total: slots.total,
      status: jobs.status,
      jobId: jobs.id,
      failed: jobs.failedTasks,
      phase: sql<string | null>`${jobs.rollout}->>'phase'`,
      reviewId: reviews.id,
      review: reviews.state,
      started: sql<boolean>`exists(select 1 from ${tasks} where ${tasks.jobId}=${jobs.id} and ${tasks.startedAt} is not null)`,
    })
    .from(slots)
    .leftJoin(jobs, eq(jobs.id, slots.dispatch))
    .leftJoin(
      reviews,
      and(eq(reviews.id, slots.approval), eq(reviews.jobId, slots.dispatch), eq(reviews.kind, "job")),
    )
    .orderBy(desc(slots.planned), desc(slots.slotId));
  // A reset recording floor or a full retained buffer can hide part of
  // this period. Gaps are neither successful nor missed runs.
  const [gap] = await tx
    .select({ id: schedules.id })
    .from(schedules)
    .where(
      and(
        lt(schedules.createdAt, to),
        sql`(
      ${schedules.recordingSince} is null or
      ${schedules.recordingSince} > greatest(${from.toISOString()}::timestamptz, ${schedules.createdAt}) or
      (select count(*) from ${history} where ${history.scheduleId}=${schedules.id}
        and ${history.plannedAt} >= ${from.toISOString()}::timestamptz) >= ${historyCapacity}
    )`,
      ),
    )
    .limit(1);
  return section(
    rows[0]?.total ?? 0,
    rows.map((r) => ({
      id: r.id,
      at: r.plannedAt,
      count: 1,
      code: outcome(r, r.started)[0],
    })),
    !!gap,
  );
}

export async function handover(range: ShiftWindow) {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout='2s'`);
      const [{ ms }] = (await tx.execute<{ ms: string }>(sql`select extract(epoch from now())*1000 as ms`))
        .rows;
      const generatedAt = new Date(Number(ms));
      const deadline = Date.now() + 8000;
      // A failed section rolls back only its own savepoint. All successful
      // reads share one database snapshot, even if workers change state.
      async function read(name: string, load: (nested: Tx) => Promise<Section>) {
        if (Date.now() >= deadline) return unavailable;
        try {
          return await tx.transaction(async (nested) =>
            GetShiftHandoverResponse.shape.queue.parse(await load(nested)),
          );
        } catch {
          log.warn({ section: name }, "Handover section unavailable");
          return unavailable;
        }
      }
      return GetShiftHandoverResponse.parse({
        ...range,
        generatedAt,
        changes: await read("changes", openChanges),
        deliveries: await read("deliveries", (nested) => failures(nested, range)),
        schedules: await read("schedules", (nested) => occurrences(nested, range)),
        queue: await read("queue", (nested) => blockers(nested, generatedAt)),
      });
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
