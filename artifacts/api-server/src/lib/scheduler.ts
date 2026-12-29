import { expireReviews } from "./governance/reviews.js";
import { scheduleGate } from "./governance/schedules.js";
import { recordScheduleFailure } from "./schedule-occurrences.js";
import { PolicyError } from "./rollout-policy.js";
// ─── Job Scheduler ──────────────────────────────────────────────────
// Background tick engine that polls every 30 seconds for due schedules.
// When a schedule fires, it clones the template job and runs SSH commands
// against all resolved routers (same execution logic as manual job runs).

import { db, pool, schedulesTable, batchJobsTable } from "@workspace/db";
import { eq, lte, and, inArray } from "drizzle-orm";
import type { PoolClient } from "pg";
import { dispatchScheduled } from "./template-launch.js";
import { computeNextRun } from "./schedule-math.js";
import { childLogger } from "./logger.js";

const log = childLogger("scheduler");

// Every occurrence now commits its per-device queue or approval and its
// next slot in a single transaction. No SSH runs in the scheduler tick.
export const schedulerHealth = { lastSweep: 0, lastError: 0 };
export async function tick() {
  try {
    const now = new Date();
    await expireReviews();
    await (await import("./orchestration/engine.js"))
      .advanceDue()
      .catch(() => log.warn("Change reconciliation deferred"));
    const due = await db
      .select()
      .from(schedulesTable)
      .where(and(eq(schedulesTable.enabled, true), lte(schedulesTable.nextRunAt, now)));
    schedulerHealth.lastSweep = Date.now();
    if (due.length === 0) return;

    // Bulk-fetch every template job referenced by the due schedules in one
    // query instead of one SELECT per schedule (was N+1 in 1.7.x).
    const templateJobIds = Array.from(new Set(due.map((s) => s.jobId)));
    const templates = await db
      .select()
      .from(batchJobsTable)
      .where(inArray(batchJobsTable.id, templateJobIds));
    const templateById = new Map(templates.map((t) => [t.id, t]));

    for (const schedule of due) {
      const templateJob = templateById.get(schedule.jobId);

      // If the template was deleted, disable this schedule
      if (!templateJob) {
        await recordScheduleFailure(schedule, now, "template", { enabled: false });
        continue;
      }

      log.info({ scheduleId: schedule.id, name: schedule.name }, "Running schedule");

      // Authorization failure consumes no SSH slot and must not block other owners.
      try {
        if (!(await scheduleGate(schedule, templateJob)))
          await dispatchScheduled(
            schedule,
            templateJob,
            new Date(),
            schedule.type === "once" ? null : computeNextRun(schedule),
          );
      } catch (err) {
        if (err instanceof PolicyError) {
          const denied = err.status === 403;
          const next = denied || schedule.type === "once" ? null : computeNextRun(schedule);
          const lastOutcome = denied
            ? "Access changed. Review this schedule."
            : `Skipped: ${err.message.slice(0, 190)}`;
          const decision = denied ? "access" : err.message === "Schedule template changed" ? "template"
            : err.message === "Schedule targets changed" ? "targets" : "policy";
          await recordScheduleFailure(schedule, new Date(), decision,
            { enabled: !!next, nextRunAt: next, lastRunAt: now, lastOutcome });
          log.warn({ scheduleId: schedule.id, status: err.status }, "Schedule blocked before dispatch");
        } else {
          schedulerHealth.lastError = Date.now();
          await recordScheduleFailure(schedule, new Date(), "deferred").catch(() =>
            log.warn({ scheduleId: schedule.id }, "Could not record deferred schedule check"));
          log.warn(
            { scheduleId: schedule.id, name: (err as Error)?.name },
            "Schedule check failed; will retry next tick",
          );
        }
      }
    }
  } catch (err) {
    schedulerHealth.lastError = Date.now();
    log.error("tick error");
  }
}

// ─── Scheduler Lifecycle ────────────────────────────────────────────

let intervalHandle: ReturnType<typeof setInterval> | null = null;
let tickInFlight = false; // Prevents overlapping ticks if a run takes longer than 30s

// Postgres advisory-lock key for the scheduler tick. A 32-bit integer is
// fine; the value itself is arbitrary as long as no other process in the
// same database uses it for a different purpose. 0x55h is "U" (for "Update
// schedules") — picked just to be visibly meaningful in pg_locks output.
const SCHEDULER_LOCK_KEY = 0x55_43_4d_44; // "UCMD"

async function safeTick() {
  // In-process guard: skip if a previous tick is still running on THIS
  // instance. Cheap and short-circuits before we touch the DB.
  if (tickInFlight) {
    log.debug("Skipping tick (previous still running)");
    return;
  }
  tickInFlight = true;

  // Cross-instance guard: when SSH Commander runs with multiple API server
  // replicas (HA / rolling deploy), without this every replica would race on
  // the same due schedules and clone the template job N times.
  //
  // We hold a *session-scoped* advisory lock on a single dedicated pooled
  // connection for the lifetime of the tick, and release it on that SAME
  // connection in finally. This is the key change from the earlier
  // transaction-scoped approach: a tick can run for minutes (SSH to hundreds
  // of devices), and wrapping it in a transaction created a minutes-long
  // idle-in-transaction connection that held back autovacuum (xmin horizon)
  // and could be killed by an `idle_in_transaction_session_timeout`, aborting
  // the run. Acquiring and releasing the lock on the same pinned client keeps
  // it safe under pooling (the unlock can never land on a different backend)
  // while tick()'s own queries run on the regular pool — the lock is a
  // coordination primitive, not a data fence, so it does NOT wrap tick's work
  // in a transaction.
  // client is acquired INSIDE the try so that a failure in pool.connect()
  // (DB outage, pool exhaustion) still falls through to the finally that
  // resets tickInFlight — otherwise a single failed connect would wedge the
  // in-process guard and silently disable scheduling on this instance forever.
  let client: PoolClient | null = null;
  let locked = false;
  try {
    client = await pool.connect();
    const lockResult = await client.query<{ locked: boolean }>("select pg_try_advisory_lock($1) as locked", [
      SCHEDULER_LOCK_KEY,
    ]);
    locked = lockResult.rows[0]?.locked === true;
    if (!locked) {
      log.debug("Skipping tick (advisory lock held by another instance)");
      return;
    }
    await tick();
  } catch (err) {
    log.error({ err }, "tick failed");
  } finally {
    if (client) {
      if (locked) {
        try {
          await client.query("select pg_advisory_unlock($1)", [SCHEDULER_LOCK_KEY]);
        } catch (err) {
          log.warn({ err }, "advisory unlock failed");
        }
      }
      client.release();
    }
    tickInFlight = false;
  }
}

export function startScheduler() {
  if (intervalHandle) return;
  log.info("Started (checking every 30s)");
  intervalHandle = setInterval(safeTick, 30_000);
  safeTick();
}

export function stopScheduler() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}
