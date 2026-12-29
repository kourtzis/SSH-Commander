// ─── Startup Reaper ─────────────────────────────────────────────────
// Interactive sessions and the parked-prompt registry live only in memory
// (interactive-session.ts, stuck-prompts.ts). When the process restarts —
// Docker stop, k8s rolling deploy, a crash, or a manual workflow restart —
// those SSH streams die, but the database rows that tracked them are left
// in a non-terminal state forever. The UI then shows dead sessions as
// "running" / "waiting for input" with no way to clear them, and the jobs
// list shows perpetual "running" jobs that will never finish.
//
// On boot we sweep the database once and fail anything that was mid-flight,
// because nothing resumes an interrupted in-memory job: there is no startup
// path that re-drives pending/running/waiting_input tasks.
//
// Scheduling note: recurring schedules (interval/daily/weekly/monthly) clone
// a brand-new batch_jobs row per run and leave the template at status
// "scheduled", so reaping status="running" never touches a recurring
// template. A "once" template that was transiently "running" at restart is a
// genuine unrecoverable orphan and is correctly failed here.

import { db, batchJobsTable, jobTasksTable, upgradeRunsTable, upgradeTasksTable } from "@workspace/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { childLogger } from "./logger.js";

const log = childLogger("startup-reaper");

const INTERRUPTED = "Interrupted by server restart";

export async function reapOrphanedJobs(): Promise<void> {
  try {
    // No task that has not been dispatched should be reported as an uncertain failure.
    await db.execute(sql`update job_tasks t set status='skipped', completed_at=now(),error_message='Not dispatched before restart' from batch_jobs j where j.id=t.job_id and j.rollout is not null and j.status='running' and t.status='pending'`);
    // 1. Fail orphaned per-router tasks (pending/running/waiting_input).
    const failedTasks = await db
      .update(jobTasksTable)
      .set({
        status: "failed",
        errorMessage: INTERRUPTED,
        promptText: null,
        completedAt: new Date(),
      })
      .where(and(inArray(jobTasksTable.status, ["pending", "running", "waiting_input"]),
        sql`not exists(select 1 from change_reviews r where r.job_id=${jobTasksTable.jobId} and r.state in ('pending','approved'))`))
      .returning({ id: jobTasksTable.id });

    await db.execute(sql`update batch_jobs j set rollout=rollout || jsonb_build_object('phase','interrupted','paused',false,'events',(rollout->'events') || jsonb_build_array('Interrupted by restart; verify before retrying')),
      failed_tasks=(select count(*) from job_tasks t where t.job_id=j.id and status='failed'),
      completed_tasks=(select count(*) from job_tasks t where t.job_id=j.id and status='success')
      where j.rollout is not null and j.status='running'`);
    // 2. Fail the parent jobs that were still running. Recurring schedule
    //    templates stay "scheduled" and are untouched.
    const failedJobs = await db
      .update(batchJobsTable)
      .set({ status: "failed", completedAt: new Date() })
      .where(inArray(batchJobsTable.status, ["running"]))
      .returning({ id: batchJobsTable.id });

    if (failedTasks.length > 0 || failedJobs.length > 0) {
      log.info(
        { tasks: failedTasks.length, jobs: failedJobs.length },
        "Reaped orphaned tasks/jobs left non-terminal by a previous shutdown",
      );
    }
  } catch (err) {
    // Never block startup on the reaper — a failure here just means stale
    // rows linger until the next restart, which is strictly better than the
    // server refusing to come up.
    log.error({ err }, "Startup reaper failed");
  }
}

// Upgrade orchestrations are driven by an in-process runner (upgrade-runner.ts)
// with no durable resume: a restart mid-run would strand the run "running" and
// its tasks mid-pipeline forever — exactly the misleading state an operator
// cannot afford on a destructive operation. Fail them loudly instead; the
// pre-upgrade backup and the device itself are untouched by this sweep.
export async function reapOrphanedUpgrades(): Promise<void> {
  try {
    const runningRunIds = db
      .select({ id: upgradeRunsTable.id })
      .from(upgradeRunsTable)
      .where(eq(upgradeRunsTable.status, "running"));

    const failedTasks = await db
      .update(upgradeTasksTable)
      .set({ status: "failed", errorMessage: INTERRUPTED, completedAt: new Date() })
      .where(and(
        inArray(upgradeTasksTable.status, ["pending", "backing_up", "upgrading", "rebooting", "verifying"]),
        inArray(upgradeTasksTable.runId, runningRunIds),
      ))
      .returning({ id: upgradeTasksTable.id });

    const orphanRuns = await db.select().from(upgradeRunsTable)
      .where(eq(upgradeRunsTable.status, "running"));
    for (const run of orphanRuns) {
      const tasks = await db
        .select({ status: upgradeTasksTable.status })
        .from(upgradeTasksTable)
        .where(eq(upgradeTasksTable.runId, run.id));
      const completed = tasks.filter((t) => t.status === "success" || t.status === "skipped").length;
      const failed = tasks.filter((t) => t.status === "failed").length;
      await db
        .update(upgradeRunsTable)
        .set({ status: "failed", completedTasks: completed, failedTasks: failed, completedAt: new Date() })
        .where(eq(upgradeRunsTable.id, run.id));
    }

    if (failedTasks.length > 0 || orphanRuns.length > 0) {
      log.warn({ tasks: failedTasks.length, runs: orphanRuns.length }, "Reaped upgrade runs orphaned by restart");
    }
  } catch (err) {
    log.error({ err }, "Upgrade reaper failed — stale upgrade runs may remain");
  }
}
