import { setTimeout as sleep } from "node:timers/promises";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  batchJobsTable as jobs,
  jobTasksTable as tasks,
  routersTable as routers,
  type User,
} from "@workspace/db";
import type { RolloutStatus, RolloutControl } from "@workspace/api-zod";
import { interactiveSessions } from "./interactive-session.js";
import { stuckPrompts } from "./stuck-prompts.js";
import { runJobInBackground } from "../routes/jobs.js";
import { runBackupForRouter } from "./backups.js";
import { detectFailureSignals } from "./ssh.js";
import { runConcurrent } from "./resolve-routers.js";
import { emitAlert } from "./alerts.js";
import { childLogger } from "./logger.js";
import { batchSizes, control, event, windowOpen, PolicyError } from "./rollout-policy.js";

const log = childLogger("rollouts");
const running = (id: number) => and(eq(jobs.id, id), eq(jobs.status, "running"));
// Serialize operator commands with dispatch decisions. Never hold a row
// lock over an SSH session, an input prompt, a delay or a backup.
async function transition(id: number, change: (s: RolloutStatus, owner: number) => void) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ state: jobs.rollout, owner: jobs.createdBy })
      .from(jobs)
      .where(running(id))
      .for("update");
    if (!row?.state) throw new PolicyError("Rollout not running.");
    const state = row.state as RolloutStatus;
    const before = JSON.stringify(state);
    change(state, row.owner);
    if (before !== JSON.stringify(state)) await tx.update(jobs).set({ rollout: state }).where(running(id));
    return state;
  });
}
export async function command(id: number, actor: User, input: RolloutControl) {
  const state = await transition(id, (s, owner) => {
    if (actor.role !== "admin" && actor.id !== owner) throw new PolicyError("Not your rollout.", 403);
    control(s, input.action, input.batch);
  });
  if (state.cancelled) await abortWaiting(id);
}
async function abortWaiting(id: number) {
  const active = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.jobId, id), eq(tasks.status, "waiting_input")));
  for (const t of active) stuckPrompts.abort(t.id, "Rollout cancelled");
  if (interactiveSessions.hasJob(id)) await interactiveSessions.cleanupJob(id);
}
async function gate(id: number, batch: number, phase: string) {
  while (true) {
    const s = await transition(id, (state) => {
      if (state.paused || state.cancelled || state.phase === "awaiting continue") return;
      if (state.readyAt && Date.parse(state.readyAt) > Date.now()) {
        state.phase = "delay";
        return;
      }
      if (!windowOpen(state.settings.window)) throw new PolicyError("Stopped: maintenance window closed");
      if (state.batch !== batch) event(state, `Batch ${batch} started`);
      state.batch = batch;
      state.phase = phase;
      delete state.readyAt;
    });
    if (s.cancelled) throw new PolicyError("Cancelled by operator");
    if (!s.paused && s.phase === phase) return;
    await sleep(600);
  }
}
async function counts(id: number) {
  const [row] = await db
    .select({
      completedTasks: sql<number>`count(*) filter(where ${tasks.status}='success')::int`,
      failedTasks: sql<number>`count(*) filter(where ${tasks.status} in ('failed','needs_attention'))::int`,
    })
    .from(tasks)
    .where(eq(tasks.jobId, id));
  return row;
}
async function finish(id: number, reason?: string) {
  const completedAt = new Date();
  const [job] = await db.select().from(jobs).where(running(id));
  if (!job?.rollout) return;
  const state = job.rollout as RolloutStatus;
  if (reason || state.cancelled) {
    await abortWaiting(id);
    await db
      .update(tasks)
      .set({ status: "skipped", completedAt, errorMessage: reason ?? "Cancelled before dispatch" })
      .where(and(eq(tasks.jobId, id), eq(tasks.status, "pending")));
    await db
      .update(tasks)
      .set({
        status: "failed",
        completedAt,
        errorMessage: "Interrupted; verify device before retrying",
        promptText: null,
      })
      .where(and(eq(tasks.jobId, id), inArray(tasks.status, ["running", "waiting_input"])));
  }
  const totals = await counts(id);
  const status = state.cancelled ? "cancelled" : reason || totals.failedTasks ? "failed" : "completed";
  state.phase = status;
  state.paused = false;
  delete state.readyAt;
  event(state, reason ?? `Rollout ${status}`);
  await db
    .update(jobs)
    .set({ ...totals, status, completedAt, rollout: state })
    .where(running(id));
  if (!job.autoConfirm) interactiveSessions.finishRollout(id, status);
  if (state.settings.notify === "all" || (state.settings.notify === "failures" && status === "failed"))
    void emitAlert(status === "completed" ? "job_completed" : "job_failed", {
      subject: `Rollout ${status}: ${job.name}`,
      message: `Job #${id}: ${totals.completedTasks} succeeded, ${totals.failedTasks} failed. ${reason ?? ""}`,
      entityKey: `job:${id}`,
    });
}
// Only a newly committed launch invokes this worker. Never replay a running
// snapshot at startup; the reaper records interrupted and unstarted targets.
type Endpoint = { id: number; sshPort: number; profile: number | null };
async function run(id: number, approved: Endpoint[]) {
  const endpoints = new Map(approved.map((r) => [r.id, r]));
  const [job] = await db.select().from(jobs).where(running(id));
  if (!job?.rollout) return;
  const snapshot = job.rollout as RolloutStatus,
    settings = snapshot.settings;
  const pending = await db
    .select({
      id: tasks.id,
      routerId: tasks.routerId,
      ip: tasks.routerIp,
      name: tasks.routerName,
      status: tasks.status,
    })
    .from(tasks)
    .where(eq(tasks.jobId, id))
    .orderBy(tasks.id);
  if (!pending.length || pending.length !== job.totalTasks || pending.some((t) => t.status !== "pending"))
    throw new PolicyError("Unexpected task state; verify before proceeding");
  const sizes = batchSizes(pending.length, settings);
  let offset = 0;
  for (const [index, size] of sizes.entries()) {
    const batch = index + 1;
    // Even all-at-once has a hard ceiling on simultaneous sessions.
    for (let i = offset; i < offset + size; i += 20) {
      const slice = pending.slice(i, Math.min(i + 20, offset + size));
      await gate(id, batch, settings.preBackup ? "backing up" : "dispatching");
      const inventory = await db
        .select()
        .from(routers)
        .where(
          inArray(
            routers.id,
            slice.map((t) => t.routerId),
          ),
        );
      const selected = slice.map((t) => {
        const device = inventory.find((r) => r.id === t.routerId);
        const endpoint = endpoints.get(t.routerId);
        if (
          !device ||
          device.ipAddress !== t.ip ||
          device.name !== t.name ||
          device.sshPort !== endpoint?.sshPort ||
          device.credentialProfileId !== endpoint?.profile
        )
          throw new PolicyError("Device changed after review; stopped before dispatch");
        return device;
      });
      const {canDispatch}=await import('./governance/reviews.js');
      for(const device of selected)if(!await canDispatch(id,device.id))throw new PolicyError('Permission or approval expired before this batch');
      if (settings.preBackup) {
        const backups = await runConcurrent(
          selected,
          async (r, k) => {
            const ok = (await runBackupForRouter(r, "manual", job.createdBy)).ok;
            if (!ok)
              await db
                .update(tasks)
                .set({
                  status: "failed",
                  errorMessage: "Pre-change backup failed. No change sent.",
                  completedAt: new Date(),
                })
                .where(eq(tasks.id, slice[k].id));
            return ok;
          },
          4,
        );
        if (backups.some((ok) => !ok))
          throw new PolicyError("Pre-change backup failed; remaining work skipped");
        await transition(id, (s) => event(s, `Backed up ${slice.length} devices`));
      }
      await gate(id, batch, "running");
      const scripts = new Map(slice.map((t) => [t.routerId, job.scriptCode]));
      // Wait for a complete slice before evaluating the cumulative stop limit.
      if (job.autoConfirm)
        await runJobInBackground(
          id,
          selected,
          job.scriptCode,
          undefined,
          true,
          slice.map((t) => t.id),
          job,
          scripts,
          true,
        );
      else
        await interactiveSessions.startInteractiveJob(
          id,
          selected,
          job.scriptCode,
          undefined,
          false,
          slice,
          job.timeoutSeconds,
          scripts,
          true,
        );
      const taskIds = slice.map((t) => t.id);
      // Interactive start resolves when sessions open, not when they finish.
      while (true) {
        const results = await db
          .select({ status: tasks.status, id: tasks.id, output: tasks.output })
          .from(tasks)
          .where(inArray(tasks.id, taskIds));
        if (results.length !== taskIds.length) throw new PolicyError("Missing task result");
        if (results.every((t) => ["success", "failed", "needs_attention"].includes(t.status))) {
          for (const t of results) {
            if (t.status !== "success") continue;
            const output = t.output ?? "";
            if (detectFailureSignals(output) || !output.includes(settings.validateContains))
              await db
                .update(tasks)
                .set({ status: "failed", errorMessage: "Post-run output validation failed" })
                .where(eq(tasks.id, t.id));
          }
          break;
        }
        const current = await transition(id, () => {});
        if (current.cancelled) throw new PolicyError("Cancelled by operator");
        await sleep(400);
      }
      const totals = await counts(id);
      await db.update(jobs).set(totals).where(running(id));
      if (totals.failedTasks >= settings.stopAt)
        throw new PolicyError(`Failure threshold reached (${totals.failedTasks} of ${settings.stopAt})`);
    }
    offset += size;
    await transition(id, (s) => {
      event(s, `Batch ${batch} finished: ${size} devices`);
      if (batch < s.batches) {
        s.phase = settings.requireContinue ? "awaiting continue" : "ready";
        if (settings.delaySeconds)
          s.readyAt = new Date(Date.now() + settings.delaySeconds * 1000).toISOString();
      }
    });
  }
  await finish(id);
}
export function startRollout(id: number, approved: Endpoint[]) {
  void run(id, approved)
    .catch(async (e) => {
      if (!(e instanceof PolicyError)) log.error({ jobId: id }, "Rollout worker stopped unexpectedly");
      await finish(
        id,
        e instanceof PolicyError ? e.message : "Interrupted; verify devices before starting another run",
      );
    })
    .catch(() => log.error({ jobId: id }, "Could not finalize rollout"));
}
