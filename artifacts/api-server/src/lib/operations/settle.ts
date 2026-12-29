// All terminal transitions and progress counters share one short transaction.
// A late heartbeat/worker cannot turn an interrupted operation into success.
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  workQueue as q,
  batchJobsTable as jobs,
  jobTasksTable as tasks,
  upgradeRunsTable as runs,
  upgradeTasksTable as steps,
  auditLogTable,
} from "@workspace/db";
import type { RolloutStatus } from "@workspace/api-zod";
import { event } from "../rollout-policy.js";
import { emitAlert } from "../alerts.js";
import { interactiveSessions } from "../interactive-session.js";
import { mutex, owner, waiting, runWhere, log, type Work, type Tx } from "./queue.js";
export type Result = "done" | "prepared" | "failed" | "interrupted" | "cancelled" | "skipped" | "stale";
const open = ["active", ...waiting];
async function skip(tx: Tx, w: Work, reason: string) {
  const rows = await tx
    .update(q)
    .set({ state: "completed", note: reason, updatedAt: new Date() })
    .where(and(runWhere(w), inArray(q.state, waiting)))
    .returning({ id: q.taskId });
  const ids = rows.map((r) => r.id!);
  if (w.kind === "job" && ids.length)
    await tx
      .update(tasks)
      .set({ status: "skipped", errorMessage: reason, completedAt: new Date() })
      .where(and(inArray(tasks.id, ids), eq(tasks.status, "pending")));
  if (w.kind === "upgrade" && ids.length)
    await tx
      .update(steps)
      .set({ status: "skipped", errorMessage: reason, completedAt: new Date() })
      .where(and(inArray(steps.id, ids), eq(steps.status, "pending")));
}
export async function settle(id: number, result: Result, note: string, captureId?: number | null) {
  const final = await db.transaction(async (tx) => {
    await mutex(tx);
    const [w] = await tx.select().from(q).where(eq(q.id, id)).for("update");
    if (!w || !open.includes(w.state)) return;
    const stale = result === "stale";
    if (stale) {
      if (
        w.state !== "active" ||
        !(
          await tx.execute(
            sql`select 1 from work_queue where id=${id} and heartbeat<now()-interval '60 seconds'`,
          )
        ).rows.length
      )
        return;
    } else if (w.state === "active" && w.worker !== owner) return;
    else if (w.state !== "active" && !["cancelled", "failed", "skipped"].includes(result)) return;
    const jobId = +w.runKey,
      completedAt = new Date();
    const [job] =
      w.kind === "job" ? await tx.select().from(jobs).where(eq(jobs.id, jobId)).for("update") : [];
    const [run] =
      w.kind === "upgrade" ? await tx.select().from(runs).where(eq(runs.id, jobId)).for("update") : [];
    const rollout = job?.rollout as RolloutStatus | null;
    const cancelled =
      result === "cancelled" ||
      job?.status === "cancelled" ||
      run?.status === "cancelled" ||
      !!rollout?.cancelled;
    if (result === "prepared" && !cancelled && !rollout?.stopReason) {
      await tx
        .update(q)
        .set({ prepared: true, state: "queued", worker: null, note: "Backup ready", updatedAt: completedAt })
        .where(eq(q.id, id));
      return;
    }
    if (result === "prepared" || (rollout?.stopReason && (result === "failed" || result === "skipped"))) {
      result = "cancelled";
      note = rollout?.stopReason ?? "Cancelled after backup";
    }
    if (stale) result = "interrupted";
    if (job) {
      const [task] = await tx.select().from(tasks).where(eq(tasks.id, w.taskId!)).for("update");
      if (task && ["success", "failed", "skipped", "needs_attention"].includes(task.status)) {
        // The result may have committed just before a crash. Validate the
        // saved output once without ever re-opening the device session.
        if (
          !rollout &&
          job.launchKey?.startsWith("schedule:") &&
          task.status === "success" &&
          (await import("../ssh.js")).detectFailureSignals(task.output ?? "")
        ) {
          await tx
            .update(tasks)
            .set({ status: "needs_attention", failureReason: "Scheduled output contains a failure signal" })
            .where(eq(tasks.id, task.id));
          note = "Needs attention";
        } else if (
          rollout &&
          task.status === "success" &&
          (!(task.output ?? "").includes(rollout.settings.validateContains) ||
            (await import("../ssh.js")).detectFailureSignals(task.output ?? ""))
        ) {
          await tx
            .update(tasks)
            .set({ status: "failed", errorMessage: "Post-run output validation failed" })
            .where(eq(tasks.id, task.id));
          note = "Validation failed";
        } else note = task.status;
        result = "done";
      } else {
        if (result === "done") result = "interrupted";
        await tx
          .update(tasks)
          .set({
            status:
              result === "interrupted" ? "needs_attention" : result === "cancelled" ? "skipped" : "failed",
            promptText: null,
            errorMessage: note,
            completedAt,
          })
          .where(eq(tasks.id, w.taskId!));
      }
    }
    if (run) {
      const [step] = await tx.select().from(steps).where(eq(steps.id, w.taskId!)).for("update");
      if (step && ["success", "failed", "skipped"].includes(step.status)) {
        note = step.status;
        result = "done";
      } else
        await tx
          .update(steps)
          .set({ status: result === "cancelled" ? "skipped" : "failed", errorMessage: note, completedAt })
          .where(eq(steps.id, w.taskId!));
    }
    const interrupted = result === "interrupted";
    await tx
      .update(q)
      .set({
        ...(w.kind === "backup" && captureId ? { taskId: captureId } : {}),
        state: interrupted ? "interrupted" : "completed",
        worker: null,
        note,
        updatedAt: completedAt,
      })
      .where(eq(q.id, id));
    if (interrupted)
      await tx.insert(auditLogTable).values({
        action: "work.interrupted",
        username: "system",
        resourceType: "work",
        resourceId: String(id),
        details: { kind: w.kind, device: w.routerId },
      });
    if (w.kind === "terminal") return;
    const [count] = (
      await tx.execute<{ ok: number; bad: number }>(
        job
          ? sql`select count(*) filter(where status='success')::int ok,count(*) filter(where status in ('failed','needs_attention'))::int bad from job_tasks where job_id=${jobId}`
          : run
            ? sql`select count(*) filter(where status in ('success','skipped'))::int ok,count(*) filter(where status='failed')::int bad from upgrade_tasks where run_id=${jobId}`
            : sql`select count(*) filter(where state='completed' and note in ('Saved','Unchanged'))::int ok,count(*) filter(where state='interrupted' or note='Backup failed')::int bad from work_queue where kind=${w.kind} and run_key=${w.runKey}`,
      )
    ).rows;
    // Persist the barrier before any concurrent backup can requeue. Interrupted
    // takes precedence over failure even when a later device finishes normally.
    // Aborting a parked prompt reports a failed transport. Keep the task's
    // outcome, but don't turn an operator cancellation into a threshold stop.
    // An interrupted device or an earlier stop still takes precedence.
    if (
      rollout &&
      (interrupted || (!cancelled && (result === "failed" || count.bad >= rollout.settings.stopAt)))
    ) {
      if (interrupted) rollout.interrupted = true;
      if (!rollout.stopReason || interrupted) {
        rollout.stopReason = interrupted
          ? "Interrupted; verify device before continuing"
          : result === "failed"
            ? note
            : "Failure threshold reached";
        rollout.phase = "stopping";
        event(rollout, rollout.stopReason);
      }
    }
    if (cancelled || rollout?.stopReason) await skip(tx, w, rollout?.stopReason ?? "Cancelled");
    const [remaining] = await tx
      .select({ batch: q.batch })
      .from(q)
      .where(and(runWhere(w), inArray(q.state, open)))
      .orderBy(q.batch)
      .limit(1);
    const totals = { completedTasks: count.ok, failedTasks: count.bad };
    if (remaining) {
      if (rollout && !rollout.stopReason && !cancelled && remaining.batch > w.batch) {
        event(rollout, `Batch ${w.batch} finished`);
        rollout.phase = rollout.settings.requireContinue ? "awaiting continue" : "ready";
        if (rollout.settings.delaySeconds)
          rollout.readyAt = new Date(Date.now() + rollout.settings.delaySeconds * 1000).toISOString();
        const hold = rollout.settings.requireContinue ? "blocked" : rollout.readyAt ? "delayed" : "queued";
        await tx
          .update(q)
          .set({
            state: hold,
            note: hold === "blocked" ? "Awaiting continue" : hold === "delayed" ? "Between batches" : "",
            updatedAt: completedAt,
          })
          .where(and(runWhere(w), eq(q.batch, remaining.batch), inArray(q.state, waiting)));
      }
      if (job)
        await tx
          .update(jobs)
          .set({ ...totals, rollout })
          .where(eq(jobs.id, jobId));
      if (run) await tx.update(runs).set(totals).where(eq(runs.id, jobId));
      return;
    }
    const status = rollout?.stopReason
      ? "failed"
      : cancelled
        ? "cancelled"
        : count.bad && (!count.ok || rollout)
          ? "failed"
          : "completed";
    if (rollout) {
      rollout.phase = rollout.interrupted ? "interrupted" : status;
      rollout.paused = false;
      delete rollout.readyAt;
      event(rollout, `Rollout ${rollout.phase}`);
    }
    if (job)
      await tx
        .update(jobs)
        .set({ ...totals, rollout, completedAt, status })
        .where(eq(jobs.id, jobId));
    if (run)
      await tx
        .update(runs)
        .set({ ...totals, completedAt, status })
        .where(eq(runs.id, jobId));
    if (w.kind === "backup" && w.runKey.startsWith("daily:"))
      await tx.insert(auditLogTable).values({
        action: "backup.scheduled_run",
        resourceType: "backup",
        username: "system",
        details: totals,
      });
    return { w, job, run, status, bad: count.bad, ok: count.ok, notify: rollout?.settings.notify };
  });
  if (!final) return;
  const { w, job, run, status, bad, ok, notify } = final;
  const changeKey = job?.launchKey ?? (w.kind === "backup" ? w.runKey : null);
  if (changeKey?.startsWith("change:")) {
    const id = Number(changeKey.split(":")[1]);
    await import("../orchestration/engine.js")
      .then(({ advance }) => advance(id))
      .catch(() => log.warn({ changeId: id }, "Change reconciliation deferred"));
  }
  if (job && !job.autoConfirm) interactiveSessions.finishRollout(job.id, status);
  if (w.kind === "backup" && w.runKey.startsWith("daily:")) {
    const { runAllDriftChecks } = await import("../drift-check.js");
    await runAllDriftChecks();
    await (await import("../governance/compliance.js")).refreshPolicies(true);
  }
  if (
    !(job || run) ||
    status === "cancelled" ||
    (notify && notify !== "all" && !(notify === "failures" && bad))
  )
    return;
  const alert = {
    subject: `${run ? "Upgrade" : "Job"} #${w.runKey} ${bad ? "finished with failures" : "completed"}`,
    message: `${ok} succeeded, ${bad} failed.`,
    entityKey: `${w.kind}:${w.runKey}`,
  };
  void Promise.resolve(
    emitAlert(
      run ? (bad ? "upgrade_failed" : "upgrade_completed") : bad ? "job_failed" : "job_completed",
      alert,
    ),
  ).catch(() => log.warn("Notification unavailable"));
  if (job?.launchKey?.startsWith("schedule:") && bad && !ok) void emitAlert("schedule_failed", alert);
}
export async function recover() {
  const stale = await db
    .select({ id: q.id })
    .from(q)
    .where(and(eq(q.state, "active"), sql`heartbeat<now()-interval '60 seconds'`))
    .limit(100);
  for (const row of stale) await settle(row.id, "stale", "Interrupted: verify device before clearing");
}
