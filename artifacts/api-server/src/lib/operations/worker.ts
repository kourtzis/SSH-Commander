import { setTimeout as sleep } from "node:timers/promises";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  workQueue as q,
  routersTable as routers,
  batchJobsTable as jobs,
  jobTasksTable as tasks,
  upgradeRunsTable as runs,
  upgradeTasksTable as steps,
} from "@workspace/db";
import type { RolloutStatus } from "@workspace/api-zod";
import { actor, grantList, tokenValid } from "../governance/access.js";
import { canDispatch } from "../governance/reviews.js";
import { interactiveSessions } from "../interactive-session.js";
import { stuckPrompts } from "../stuck-prompts.js";
import { owner, waiting, log, fingerprint, wake, type Work } from "./queue.js";
import { capacity, claim, owns, admitDeviceIo } from "./claims.js";
import { settle, recover } from "./settle.js";
const pending = new Set<number>();
let busy = false,
  again = false,
  stopped = false,
  cursor = 0;
export const health = { lastSweep: 0, lastError: 0 };
async function execute(w: Work, prep: boolean) {
  const fail = (message: string) => settle(w.id, "failed", message);
  const [router] = await db.select().from(routers).where(eq(routers.id, w.routerId));
  if (!router || fingerprint(router) !== w.endpoint) return fail("Device changed before dispatch");
  if (w.tokenId && (!w.actorId || !(await tokenValid(w.tokenId, w.actorId))))
    return fail("API token no longer valid");
  if (w.kind === "backup") {
    if (
      w.runKey.startsWith("change:") &&
      !(await (await import("../orchestration/engine.js")).allowCapture(w))
    )
      return fail("Capture no longer permitted");
    if (w.actorId && (await grantList(await actor(w.actorId)))) return fail("Backup permission changed");
    if (!(await admitDeviceIo(w))) return;
    const out = await (
      await import("../backups.js")
    ).runBackupForRouter(router, w.actorId ? "manual" : "scheduled", w.actorId);
    return settle(
      w.id,
      out.ok ? "done" : "failed",
      out.ok ? (out.unchanged ? "Unchanged" : "Saved") : "Backup failed",
      w.runKey.startsWith("change:") ? out.backupId : undefined,
    );
  }
  const id = Number(w.runKey);
  if (!(await canDispatch(id, w.routerId, w.kind === "upgrade")))
    return fail("Permission, approval or window expired");
  if (w.kind === "upgrade") {
    const [run] = await db.select().from(runs).where(eq(runs.id, id));
    const [task] = await db.select().from(steps).where(eq(steps.id, w.taskId!));
    if (!run || task?.status !== "pending" || task.startedAt)
      return settle(w.id, "interrupted", "Unexpected upgrade state");
    if (!(await owns(w))) return;
    await (await import("../upgrade-runner.js")).runTask(run, task);
    return settle(w.id, "done", "Finished");
  }
  const [job] = await db.select().from(jobs).where(eq(jobs.id, id));
  const [task] = await db.select().from(tasks).where(eq(tasks.id, w.taskId!));
  if (!job || task?.status !== "pending" || task.startedAt)
    return settle(w.id, "interrupted", "Unexpected task state");
  const state = job.rollout as RolloutStatus | null;
  // Check the entire batch before its first write, including after a pause.
  if (state) {
    const members = await db
      .select({ id: q.routerId, endpoint: q.endpoint })
      .from(q)
      .where(and(eq(q.kind, "job"), eq(q.runKey, w.runKey), eq(q.batch, w.batch)));
    const devices = await db
      .select()
      .from(routers)
      .where(
        inArray(
          routers.id,
          members.map((x) => x.id),
        ),
      );
    const expected = new Map(members.map((x) => [x.id, x.endpoint]));
    if (devices.length !== members.length || devices.some((d) => fingerprint(d) !== expected.get(d.id)))
      return fail("Batch targets changed");
  }
  if (!(await admitDeviceIo(w))) return;
  if (prep) {
    const out = await (await import("../backups.js")).runBackupForRouter(router, "manual", job.createdBy);
    return settle(w.id, out.ok ? "prepared" : "failed", out.ok ? "Backup ready" : "Pre-change backup failed");
  }
  const saved = new Map([[router.id, task.resolvedScript ?? job.scriptCode]]);
  if (job.autoConfirm) {
    await (
      await import("../../routes/jobs.js")
    ).runJobInBackground(id, [router], job.scriptCode, undefined, true, [task.id], job, saved, true);
  } else {
    await interactiveSessions.startInteractiveJob(
      id,
      [router],
      job.scriptCode,
      undefined,
      false,
      [task],
      job.timeoutSeconds,
      saved,
      true,
    );
    // The interactive engine resolves on open, not on close. Keep this slot
    // throughout a prompt, just like an auto-confirm parked session.
    let waitingSince = 0;
    while (!stopped) {
      const [row] = await db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, task.id));
      if (!row || !["running", "waiting_input"].includes(row.status)) break;
      if (!(await owns(w))) return;
      if (
        (job.launchKey?.startsWith("schedule:") || job.launchKey?.startsWith("change:")) &&
        row.status === "waiting_input"
      ) {
        waitingSince ||= Date.now();
        if (Date.now() - waitingSince >= 30 * 60_000)
          await interactiveSessions.expireScheduledPrompt(id, task.id);
      } else waitingSince = 0;
      await sleep(400);
    }
    if (stopped) return;
  }
  return settle(w.id, "done", "Finished");
}
async function drive(w: Work, prep: boolean) {
  pending.add(w.id);
  try {
    await execute(w, prep);
  } catch {
    log.warn({ workId: w.id }, "Worker lost a definitive outcome");
    await settle(w.id, "interrupted", "Outcome uncertain; verify device").catch(() =>
      log.warn({ workId: w.id }, "Recovery pending"),
    );
  } finally {
    pending.delete(w.id);
    wake();
  }
}
// Bounded rotating scan prevents a paused run at the front of the queue
// from starving unrelated work. Do not hold connections while waiting.
export async function pump() {
  if (stopped) return;
  if (busy) {
    again = true;
    return;
  }
  busy = true;
  try {
    await recover();
    const candidates = await db
      .select({ id: q.id })
      .from(q)
      .where(and(inArray(q.state, waiting), sql`${q.id}>${cursor}`))
      .orderBy(q.id)
      .limit(64);
    if (candidates.length) {
      const c = await capacity();
      for (const row of candidates) {
        if (stopped) break;
        cursor = row.id;
        const selected = await claim(row.id, c);
        if (!selected) continue;
        if (stopped) {
          // No I/O has started for a claim that raced shutdown.
          if (!selected.stop)
            await db
              .update(q)
              .set({ state: "queued", worker: null })
              .where(and(eq(q.id, row.id), eq(q.worker, owner), eq(q.state, "active")));
          break;
        }
        if (selected.stop)
          await settle(
            row.id,
            selected.skip ? "skipped" : selected.stop === "Cancelled" ? "cancelled" : "failed",
            selected.stop,
          );
        else void drive(selected.item, selected.prep);
      }
    }
    if (candidates.length < 64) cursor = 0;
    health.lastSweep = Date.now();
  } catch (err) {
    health.lastError = Date.now();
    log.warn({ name: (err as Error).name, code: (err as any).cause?.code }, "Queue sweep failed; will retry");
  } finally {
    busy = false;
    if (again) {
      again = false;
      setImmediate(wake);
    }
  }
}
let timer: ReturnType<typeof setInterval> | undefined, beat: ReturnType<typeof setInterval> | undefined;
const terminals = new Map<number, () => void>();
export function trackTerminal(id: number, close: () => void) {
  terminals.set(id, close);
  return () => terminals.delete(id);
}
async function heartbeat() {
  const ids = [...pending, ...terminals.keys()];
  if (!ids.length) return;
  const alive = await db
    .update(q)
    .set({ heartbeat: sql`now()` })
    .where(
      and(
        eq(q.state, "active"),
        eq(q.worker, owner),
        inArray(q.id, ids),
        sql`heartbeat>now()-interval '60 seconds'`,
      ),
    )
    .returning({ id: q.id });
  const live = new Set(alive.map((x) => x.id));
  for (const [id, close] of terminals) if (!live.has(id)) close();
  const cancelled = await db.execute<{ id: number; job_id: number; task_id: number }>(
    sql`select w.id,j.id as job_id,w.task_id from work_queue w join batch_jobs j on j.id::text=w.run_key where w.kind='job' and w.worker=${owner} and (j.status='cancelled' or j.rollout->>'cancelled'='true')`,
  );
  for (const r of cancelled.rows) {
    stuckPrompts.abort(r.task_id, "Cancelled");
    await interactiveSessions.cleanupJob(r.job_id);
  }
}
export function startWorker() {
  if (timer) return;
  stopped = false;
  timer = setInterval(wake, 1500);
  beat = setInterval(() => void heartbeat().catch(() => log.warn("Queue heartbeat failed")), 10000);
  wake();
}
export function stopWorker() {
  stopped = true;
  clearInterval(timer);
  clearInterval(beat);
  timer = undefined;
}
