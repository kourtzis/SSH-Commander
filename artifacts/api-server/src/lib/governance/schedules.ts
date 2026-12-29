import {
  db,
  batchJobsTable as jobs,
  jobTasksTable as tasks,
  schedulesTable as schedules,
  routersTable as routers,
  type Schedule,
  type BatchJob,
} from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { resolveRouterIds } from "../resolve-routers.js";
import { computeNextRun } from "../schedule-math.js";
import { actor, access, denied, rules } from "./access.js";
import { queueReview } from "./reviews.js";
import { PolicyError } from "../rollout-policy.js";
// Every protected occurrence gets a new job; no approval is inherited from
// its template, the previous occurrence or the operator who set it up.
export async function scheduleGate(s: Schedule, parent: BatchJob) {
  const ids = await resolveRouterIds(parent.targetRouterIds, parent.targetGroupIds);
  const a = await access(await actor(parent.createdBy));
  if ((ids.length && !a.permits("run", ids)) || s.createdBy !== parent.createdBy) throw denied();
  if (parent.status !== "scheduled") throw new PolicyError("Schedule template changed");
  const policy = await rules();
  if (ids.length && (parent.rollout || !policy.jobs)) return false;
  const next = s.type === "once" ? null : computeNextRun(s);
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(schedules).where(eq(schedules.id, s.id)).for("update");
    const [source] = await tx.select().from(jobs).where(eq(jobs.id, parent.id)).for("share");
    if (
      !current?.enabled ||
      JSON.stringify(current) !== JSON.stringify(s) ||
      JSON.stringify(source) !== JSON.stringify(parent)
    )
      return;
    // An empty group is a normal occurrence, not a revocation. Preserve
    // recurrence and don't leave a zero-task job or review in the inbox.
    if (!ids.length) {
      await tx
        .update(schedules)
        .set({
          lastRunAt: new Date(),
          nextRunAt: next,
          enabled: !!next,
          runCount: s.runCount + (parent.rollout ? 0 : 1),
          lastOutcome: "Skipped: no matching devices",
        })
        .where(eq(schedules.id, s.id));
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
    const [job] = await tx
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
        launchKey: `schedule:${s.id}:${s.nextRunAt?.toISOString()}`,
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
        lastRunAt: new Date(),
        nextRunAt: next,
        runCount: s.runCount + 1,
        enabled: !!next,
        lastOutcome: `Review required for job #${job.id}`,
      })
      .where(eq(schedules.id, s.id));
    // Commit the slot and its review together. A transient failure rolls
    // both back so the next tick can safely retry the occurrence.
    await queueReview(tx, a.user, job.id, { ids, scheduleId: s.id }, policy.hours);
  });
  return true;
}
