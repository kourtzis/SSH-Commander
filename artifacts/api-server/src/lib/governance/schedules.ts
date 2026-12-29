import { enqueue, wake } from "../operations/queue.js";
import {
  db,
  batchJobsTable as jobs,
  jobTasksTable as tasks,
  schedulesTable as schedules,
  routersTable as routers,
  type Schedule,
  type BatchJob,
} from "@workspace/db";
import { eq, inArray, sql } from "drizzle-orm";
import { resolveRouterIds } from "../resolve-routers.js";
import { computeNextRun } from "../schedule-math.js";
import { actor, access, denied, rules } from "./access.js";
import { queueReview } from "./reviews.js";
import { PolicyError } from "../rollout-policy.js";
import { recordOccurrence } from "../schedule-occurrences.js";
// Called with the schedule row locked, before claiming a due occurrence.
// A terminal parent can still have unresolved device work after a cancellation
// or lost connection, so parent status alone is not sufficient.
export async function priorOccurrence(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], id: number) {
  const [row] = (
    await tx.execute<{ id: number }>(
      sql`select j.id from batch_jobs j where j.launch_key like ${`schedule:${id}:%`} and (j.status in ('pending','running') or exists (select 1 from work_queue w where w.kind='job' and w.run_key=j.id::text and w.state<>'completed')) order by j.id desc limit 1`,
    )
  ).rows;
  return row?.id;
}
// Every protected occurrence gets a new job; no approval is inherited from
// its template, the previous occurrence or the operator who set it up.
export async function scheduleGate(s: Schedule, parent: BatchJob) {
  const ids = await resolveRouterIds(parent.targetRouterIds, parent.targetGroupIds);
  const a = await access(await actor(parent.createdBy));
  if ((ids.length && !a.permits("run", ids)) || s.createdBy !== parent.createdBy) throw denied();
  if (parent.status !== "scheduled") throw new PolicyError("Schedule template changed");
  const policy = await rules();
  if (ids.length && parent.rollout) return false;
  const next = s.type === "once" ? null : computeNextRun(s);
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(schedules).where(eq(schedules.id, s.id)).for("update");
    const [source] = await tx.select().from(jobs).where(eq(jobs.id, parent.id)).for("update");
    if (
      !current?.enabled ||
      JSON.stringify(current) !== JSON.stringify(s) ||
      JSON.stringify(source) !== JSON.stringify(parent)
    )
      return;
    const prior = await priorOccurrence(tx, s.id);
    const observedAt = new Date();
    if (prior) {
      await tx
        .update(schedules)
        .set({
          lastRunAt: observedAt,
          nextRunAt: next,
          enabled: !!next,
          lastOutcome: `Skipped: previous job #${prior} is unfinished`,
        })
        .where(eq(schedules.id, s.id));
      await recordOccurrence(tx, s, observedAt, next, "previous", prior);
      return;
    }
    // An empty group is a normal occurrence, not a revocation. Preserve
    // recurrence and don't leave a zero-task job or review in the inbox.
    if (!ids.length) {
      await tx
        .update(schedules)
        .set({
          lastRunAt: observedAt,
          nextRunAt: next,
          enabled: !!next,
          runCount: s.runCount + (parent.rollout ? 0 : 1),
          lastOutcome: "Skipped: no matching devices",
        })
        .where(eq(schedules.id, s.id));
      await recordOccurrence(tx, s, observedAt, next, "empty");
      return;
    }
    const devices = await tx.select().from(routers).where(inArray(routers.id, ids));
    if (devices.length !== ids.length) throw new PolicyError("Schedule targets changed");
    const {
      name,
      createdBy,
      autoConfirm,
      scriptCode,
      excelData,
      timeoutSeconds,
      retryCount,
      retryBackoffSeconds,
      targetRouterIds,
      targetGroupIds,
    } = parent;
    const launchKey = `schedule:${s.id}:${s.nextRunAt?.toISOString()}`;
    // Keep the original one-time job URL when no review clone is needed.
    const [job] =
      s.type === "once" && !policy.jobs
        ? await tx
            .update(jobs)
            .set({ status: "running", totalTasks: ids.length, launchKey })
            .where(eq(jobs.id, parent.id))
            .returning()
        : await tx
            .insert(jobs)
            .values({
              name,
              createdBy,
              autoConfirm,
              scriptCode,
              excelData,
              timeoutSeconds,
              retryCount,
              retryBackoffSeconds,
              targetRouterIds,
              targetGroupIds,
              totalTasks: ids.length,
              status: "running",
              launchKey,
            })
            .returning();
    const byId = new Map(devices.map((d) => [d.id, d]));
    await tx.insert(tasks).values(
      ids.map((routerId) => ({
        jobId: job.id,
        routerId,
        routerName: byId.get(routerId)!.name,
        routerIp: byId.get(routerId)!.ipAddress,
      })),
    );
    await tx
      .update(schedules)
      .set({
        lastRunAt: observedAt,
        nextRunAt: next,
        runCount: s.runCount + 1,
        enabled: !!next,
        lastOutcome: policy.jobs ? `Review required for job #${job.id}` : `Queued job #${job.id}`,
      })
      .where(eq(schedules.id, s.id));
    // Commit the slot and its review together. A transient failure rolls
    // both back so the next tick can safely retry the occurrence.
    const reviewId = policy.jobs
      ? await queueReview(tx, a.user, job.id, { ids, scheduleId: s.id }, policy.hours)
      : undefined;
    if (!policy.jobs) await enqueue(tx, "job", job.id);
    await recordOccurrence(tx, s, observedAt, next, policy.jobs ? "review" : "queued", job.id, reviewId);
  });
  wake();
  return true;
}
