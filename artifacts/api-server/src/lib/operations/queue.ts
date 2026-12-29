// The job/upgrade rows own the payload. The queue stores only a target
// fingerprint, dispatch phase and lease; it never copies credentials or output.
import { randomUUID, createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  workQueue as q,
  batchJobsTable as jobs,
  jobTasksTable as tasks,
  routersTable as routers,
  upgradeTasksTable as upgrades,
  upgradeRunsTable as runs,
} from "@workspace/db";
import type { RolloutStatus } from "@workspace/api-zod";
import { batchSizes, PolicyError } from "../rollout-policy.js";
import { buildExcelLookup, findExcelRow } from "../resolve-routers.js";
import { applyTagSubstitution } from "../ssh.js";
import { childLogger } from "../logger.js";
export const log = childLogger("work-queue");
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Work = typeof q.$inferSelect;
export const waiting = ["queued", "delayed", "blocked"];
export const owner = randomUUID();
export const mutex = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(51740025)`);
export const fingerprint = (r: typeof routers.$inferSelect) =>
  createHash("sha256")
    .update(JSON.stringify([r.id, r.name, r.ipAddress, r.sshPort, r.sshUsername, r.credentialProfileId]))
    .digest("hex");
export const runWhere = (item: Work) => and(eq(q.kind, item.kind), eq(q.runKey, item.runKey));
export function wake() {
  void import("./worker.js")
    .then((w) => w.pump())
    .catch(() => log.warn("Could not wake worker; scheduled sweep will retry"));
}
export async function enqueue(tx: Tx, kind: "job" | "upgrade", id: number, tokenId?: number) {
  const job =
    kind === "job" ? (await tx.select().from(jobs).where(eq(jobs.id, id)).for("update"))[0] : undefined;
  const run =
    job ??
    (kind === "upgrade" ? (await tx.select().from(runs).where(eq(runs.id, id)).for("update"))[0] : null);
  if (!run || run.status !== "running") throw new PolicyError("Run is no longer active");
  const list = job
    ? await tx.select().from(tasks).where(eq(tasks.jobId, id)).orderBy(tasks.id)
    : await tx.select().from(upgrades).where(eq(upgrades.runId, id)).orderBy(upgrades.id);
  if (!list.length || list.length !== run.totalTasks || list.some((t) => t.status !== "pending"))
    throw new PolicyError("Inconsistent task snapshot");
  const devices = await tx
    .select()
    .from(routers)
    .where(
      inArray(
        routers.id,
        list.map((t) => t.routerId),
      ),
    )
    .for("share");
  const byId = new Map(devices.map((d) => [d.id, d]));
  const state = job?.rollout as RolloutStatus | null;
  const batches = state
    ? batchSizes(list.length, state.settings).flatMap((n, i) => Array<number>(n).fill(i + 1))
    : [];
  const data = job?.excelData ?? undefined,
    lookup = buildExcelLookup(data);
  const resolved: Array<{ id: number; script: string }> = [];
  const rows = list.map((t, i) => {
    const d = byId.get(t.routerId);
    if (!d || d.name !== t.routerName || d.ipAddress !== t.routerIp)
      throw new PolicyError("Target changed before queueing");
    if (job && data?.length && !state && "resolvedScript" in t && t.resolvedScript == null)
      resolved.push({
        id: t.id,
        script: applyTagSubstitution(job.scriptCode, findExcelRow(d, lookup, i, data)),
      });
    return {
      kind,
      runKey: String(id),
      routerId: t.routerId,
      taskId: t.id,
      actorId: run.createdBy,
      tokenId,
      batch: batches[i] ?? 1,
      endpoint: fingerprint(d),
    };
  });
  for (let i = 0; i < rows.length; i += 300) {
    await tx.insert(q).values(rows.slice(i, i + 300));
    if (resolved.length > i)
      await tx.execute(
        sql`update job_tasks t set resolved_script=r.script from jsonb_to_recordset(${JSON.stringify(resolved.slice(i, i + 300))}::jsonb) as r(id int,script text) where r.id=t.id`,
      );
  }
}
export async function queueBackups(ids: number[], actorId: number | null, tokenId?: number, day?: string) {
  const runKey = day ? "daily:" + day : randomUUID();
  const count = await db.transaction(async (tx) => {
    if (day) {
      await mutex(tx);
      const [prev] = (
        await tx.execute(sql`select 1 from work_queue where kind='backup' and run_key=${runKey} limit 1`)
      ).rows;
      if (prev) return 0;
    }
    // Serialize the reservation with inventory removal, as for job dispatch.
    const devices = await tx.select().from(routers).where(inArray(routers.id, ids)).orderBy(routers.id).for("share");
    if (devices.length !== new Set(ids).size) throw new PolicyError("Backup targets changed");
    for (let i = 0; i < devices.length; i += 300)
      await tx.insert(q).values(
        devices.slice(i, i + 300).map((r) => ({
          kind: "backup",
          runKey,
          actorId,
          tokenId,
          routerId: r.id,
          endpoint: fingerprint(r),
        })),
      );
    return devices.length;
  });
  if (count) wake();
  return count;
}
export const limitsKey = "work_limits";
export const defaults = { global: 12, groups: [] as { id: number; limit: number }[], paused: false };

// Fence late callbacks after recovery. Reconciliation owns the durable
// outcome once this process no longer owns a live device reservation.
export function liveTask(kind: "job" | "upgrade", taskId: number) {
  return sql`exists (select 1 from work_queue w where w.kind=${kind} and w.task_id=${taskId} and w.state='active' and w.worker=${owner} and w.heartbeat>now()-interval '60 seconds')`;
}
