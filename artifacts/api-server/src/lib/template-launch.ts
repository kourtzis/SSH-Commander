import {priorOccurrence} from "./governance/schedules.js";
import { recordOccurrence, type Decision } from "./schedule-occurrences.js";
import {stageJob} from "./governance/reviews.js";
import { createHash } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db,
  jobTemplatesTable as templates,
  batchJobsTable as jobs,
  routersTable as routers,
  jobTasksTable as tasks,
  schedulesTable as schedules,
  usersTable,
  routerGroupsTable,
  type BatchJob,
  type Schedule,
} from "@workspace/db";
import type {
  JobBlueprint,
  RolloutStatus,
  LaunchTemplate,
  TemplateInput,
  TargetDevice,
} from "@workspace/api-zod";
import { resolveRouterIds } from "./resolve-routers.js";
import { batchSizes, compile, event, PolicyError, windowOpen } from "./rollout-policy.js";
import {enqueue,wake} from "./operations/queue.js";
import {rules,actor} from "./governance/access.js";
import {queueReview} from "./governance/reviews.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export async function targets(
  d: Pick<JobBlueprint, "targetRouterIds" | "targetGroupIds">,
  script: string,
  revision: number,
  templateId: number,
) {
  const groups = await db
    .select({ id: routerGroupsTable.id })
    .from(routerGroupsTable)
    .where(inArray(routerGroupsTable.id, d.targetGroupIds));
  if (groups.length !== new Set(d.targetGroupIds).size)
    throw new PolicyError("A selected group was removed. Edit targets and preview again.");
  const ids = await resolveRouterIds(d.targetRouterIds, d.targetGroupIds);
  if (!ids.length || ids.length > 5000) throw new PolicyError("Select between 1 and 5,000 matching devices.");
  const rows = await db
    .select({
      id: routers.id,
      name: routers.name,
      ipAddress: routers.ipAddress,
      sshPort: routers.sshPort,
      profile: routers.credentialProfileId,
    })
    .from(routers)
    .where(inArray(routers.id, ids));
  if (rows.length !== ids.length) throw new PolicyError("One or more targets are unavailable.");
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered = ids.map((id) => byId.get(id)!);
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ templateId, revision, script, ordered }))
    .digest("hex");
  return { fingerprint, devices: ordered };
}
export async function preview(templateId: number, owner: number, input: TemplateInput) {
  const [row] = await db
    .select()
    .from(templates)
    .where(and(eq(templates.id, templateId), eq(templates.createdBy, owner), isNull(templates.retiredAt)));
  if (!row) throw new PolicyError("Template unavailable.", 404);
  if (input.revision !== row.revision) throw new PolicyError("Template changed. Reload before starting.");
  const definition = row.definition as JobBlueprint;
  const script = compile(definition, input.values);
  const selection = await targets(definition, script, row.revision, row.id);
  return {
    definition,
    devices: selection.devices,
    review: {
      fingerprint: selection.fingerprint,
      devices: selection.devices.map(({ id, name, ipAddress }) => ({ id, name, ipAddress })),
      script,
      windowOpen: windowOpen(definition.settings.window),
    },
  };
}
async function insertRun(tx: Tx, data: typeof jobs.$inferInsert, devices: TargetDevice[]) {
  const [job] = await tx.insert(jobs).values(data).onConflictDoNothing().returning();
  if (!job) throw new PolicyError("This run has already been submitted. Check Batch Jobs.");
  if (data.status === "running")
    await tx
      .insert(tasks)
      .values(
        devices.map((d) => ({ jobId: job.id, routerId: d.id, routerName: d.name, routerIp: d.ipAddress })),
      );
  return job.id;
}
export async function launch(templateId: number, owner: number, input: LaunchTemplate, tokenId?:number) {
  const { definition: d, devices, review } = await preview(templateId, owner, input);
  if (input.fingerprint !== review.fingerprint)
    throw new PolicyError("Targets or inputs changed. Preview again.");
  const when = input.scheduledAt ? new Date(input.scheduledAt) : null;
  if (
    (when && (!Number.isFinite(+when) || +when <= Date.now() || !input.scheduledAt?.endsWith("Z"))) ||
    (input.intervalMinutes && (!when || !Number.isInteger(input.intervalMinutes)))
  )
    throw new PolicyError("Choose a future date and valid interval.", 400);
  if (!windowOpen(d.settings.window, when ?? new Date()))
    throw new PolicyError("Outside the maintenance window. Choose an allowed start.");
  const { revision, fingerprint, intervalMinutes } = input;
  const state: RolloutStatus = {
    templateId,
    revision,
    settings: d.settings,
    fingerprint,
    phase: when ? "scheduled" : "ready",
    batch: 0,
    batches: batchSizes(review.devices.length, d.settings).length,
    events: [],
    paused: false,
    cancelled: false,
  };
  event(state, `${when ? "Scheduled" : "Confirmed"} ${review.devices.length} devices, revision ${revision}`);
  const {
    name,
    autoConfirm,
    timeoutSeconds,
    retryCount,
    retryBackoffSeconds,
    targetRouterIds,
    targetGroupIds,
  } = d;
  const receipt = await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(templates)
      .where(and(eq(templates.id, templateId), eq(templates.revision, revision), isNull(templates.retiredAt)))
      .for("update");
    if (!current) throw new PolicyError("Template was changed or retired.");
    const id = await insertRun(
      tx,
      {
        name,
        autoConfirm,
        timeoutSeconds,
        retryCount,
        retryBackoffSeconds,
        targetRouterIds,
        targetGroupIds,
        createdBy: owner,
        scriptCode: review.script,
        status: when ? "scheduled" : "running",
        totalTasks: review.devices.length,
        launchKey: `request:${owner}:${input.requestId}`,
        rollout: state,
      },
      review.devices,
    );
    if (!when) return { id,reviewId:await stageJob(tx,id,{tokenId}) };
    const [scheduled] = await tx
      .insert(schedules)
      .values({
        jobId: id,
        name,
        createdBy: owner,
        type: intervalMinutes ? "interval" : "once",
        intervalMinutes,
        scheduledAt: when,
        nextRunAt: when,
      })
      .returning();
    return { id, scheduleId: scheduled.id };
  });
  if(!when&&!receipt.reviewId)wake();
  return receipt;
}
// Every scheduled occurrence consumes its slot and creates its tasks in the
// same commit. A stale preview or missed window cannot turn into a retry loop.
export async function dispatchScheduled(s: Schedule, job: BatchJob, now: Date, next: Date | null) {
  const state = structuredClone(job.rollout) as RolloutStatus;
  let blocked: Decision = "template";
  let reason = "",
    devices: Awaited<ReturnType<typeof targets>>["devices"] = [];
  try {
    if (job.status !== "scheduled" || job.createdBy !== s.createdBy)
      throw new PolicyError("Schedule snapshot unavailable");
    const [owner] = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, s.createdBy));
    if (!owner) throw new PolicyError("Owner unavailable");
    blocked = "window";
    if (!windowOpen(state.settings.window, now)) throw new PolicyError("Outside maintenance window");
    blocked = "targets";
    const selection = await targets(job, job.scriptCode, state.revision, state.templateId);
    if (selection.fingerprint !== state.fingerprint)
      throw new PolicyError("Targets changed; preview and schedule again");
    devices = selection.devices;
  } catch (e) {
    if (!(e instanceof PolicyError)) throw e;
    reason = e.message;
  }
  const policy=await rules();
  const id = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(schedules).where(eq(schedules.id, s.id)).for("update");
    if (
      !current?.enabled ||
      current.jobId !== job.id ||
      current.nextRunAt?.getTime() !== s.nextRunAt?.getTime()
    )
      return;
    const prior=await priorOccurrence(tx,s.id);
    if(prior)reason=`Previous job #${prior} is unfinished`;
    let runId: number | undefined;
    if (!reason) {
      state.phase = "ready";
      event(state, `Schedule #${s.id} dispatched`);
      const {
        name,
        createdBy,
        scriptCode,
        targetRouterIds,
        targetGroupIds,
        autoConfirm,
        timeoutSeconds,
        retryCount,
        retryBackoffSeconds,
        totalTasks,
      } = job;
      runId = await insertRun(
        tx,
        {
          name,
          createdBy,
          scriptCode,
          targetRouterIds,
          targetGroupIds,
          autoConfirm,
          timeoutSeconds,
          retryCount,
          retryBackoffSeconds,
          totalTasks,
          status: "running",
          rollout: state,
          launchKey: `schedule:${s.id}:${s.nextRunAt?.toISOString()}`,
        },
        devices,
      );
    }
    await tx
      .update(schedules)
      .set({
        lastRunAt: now,
        lastOutcome: reason ? `Skipped: ${reason}` : policy.jobs?`Review required for job #${runId}`:`Queued job #${runId}`,
        nextRunAt: next,
        enabled: !!next,
        runCount: sql`${schedules.runCount} + ${runId ? 1 : 0}`,
      })
      .where(eq(schedules.id, s.id));
    let reviewId: number | undefined;
    if(runId){
      if(policy.jobs)reviewId=await queueReview(tx,await actor(s.createdBy),runId,{scheduleId:s.id,ids:devices.map(d=>d.id)},policy.hours);
      else await enqueue(tx,'job',runId);
    }
    await recordOccurrence(tx, current, now, next,
      prior ? "previous" : reason ? blocked : policy.jobs ? "review" : "queued", runId ?? prior, reviewId);
    return runId;
  });
  if(id)wake();
  return id;
}
