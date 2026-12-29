import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  workQueue as q,
  batchJobsTable as jobs,
  upgradeRunsTable as runs,
  routersTable as routers,
} from "@workspace/db";
import { resolveRouterIds } from "../resolve-routers.js";
import { getSetting } from "../app-settings.js";
import { event, windowOpen } from "../rollout-policy.js";
import type { RolloutStatus } from "@workspace/api-zod";
import { defaults, limitsKey, owner, mutex, waiting, fingerprint, type Work, type Tx } from "./queue.js";
export async function capacity() {
  const limits = await getSetting(limitsKey, defaults);
  const groups = [];
  for (const g of limits.groups) groups.push({ ...g, ids: new Set(await resolveRouterIds([], [g.id])) });
  return { ...limits, groups };
}
type Capacity = Awaited<ReturnType<typeof capacity>>;
async function reason(tx: Tx, rid: number, kind: string, c: Capacity) {
  const [current] = (
    await tx.execute<{ value: typeof defaults }>(sql`select value from app_settings where key=${limitsKey}`)
  ).rows;
  if (
    current &&
    (current.value.global !== c.global ||
      current.value.paused !== c.paused ||
      JSON.stringify(current.value.groups.map((g) => [g.id, g.limit])) !==
        JSON.stringify(c.groups.map((g) => [g.id, g.limit])))
  )
    return "Limits changed";
  if (c.paused) return "Queue paused";
  const active = await tx.select({ id: q.routerId, kind: q.kind }).from(q).where(eq(q.state, "active"));
  const [uncertain] = await tx
    .select({ id: q.id })
    .from(q)
    .where(and(eq(q.routerId, rid), eq(q.state, "interrupted")))
    .limit(1);
  if (uncertain) return "Verify interrupted device first";
  if (active.some((a) => a.id === rid)) return "Device busy";
  if (active.length >= c.global) return "Global limit";
  if (kind === "upgrade" && active.filter((a) => a.kind === kind).length >= 3) return "Upgrade limit";
  if (kind === "backup" && active.filter((a) => a.kind === kind).length >= 8) return "Backup limit";
  for (const g of c.groups)
    if (g.ids.has(rid) && active.filter((a) => g.ids.has(a.id)).length >= g.limit)
      return `Group #${g.id} limit`;
  return "";
}
// Short transaction only. Claims across processes are serialized for global
// and overlapping group limits. The partial unique index also fences devices.
export async function claim(id: number, c: Capacity) {
  return db.transaction(async (tx) => {
    await mutex(tx);
    const [item] = await tx
      .select()
      .from(q)
      .where(and(eq(q.id, id), inArray(q.state, waiting)))
      .for("update");
    if (!item) return;
    const wait = async (note: string, state = "blocked") => {
      if (item.note !== note || item.state !== state)
        await tx.update(q).set({ state, note, updatedAt: new Date() }).where(eq(q.id, id));
      return undefined;
    };
    let prep = false,
      stop = "";
    let state: RolloutStatus | undefined;
    if (item.kind === "job") {
      const [job] = await tx
        .select({ status: jobs.status, rollout: jobs.rollout })
        .from(jobs)
        .where(eq(jobs.id, +item.runKey))
        .for("update");
      state = job?.rollout as RolloutStatus | undefined;
      if (state?.stopReason) return { item, stop: state.stopReason, skip: true, prep: false };
      if (job?.status !== "running" || state?.cancelled) stop = "Cancelled";
      else if (state) {
        if (state.paused || state.phase === "awaiting continue")
          return wait(state.paused ? "Paused" : "Awaiting continue");
        if (state.readyAt && +new Date(state.readyAt) > Date.now()) {
          if (state.phase !== "delay") {
            state.phase = "delay";
            await tx.update(jobs).set({ rollout: state }).where(eq(jobs.id, +item.runKey));
          }
          return wait("Between batches", "delayed");
        }
        const [first] = (
          await tx.execute<{ batch: number; preparing: boolean }>(
            sql`select batch,bool_or(not prepared) as preparing from work_queue where kind='job' and run_key=${item.runKey} and state in ('active','queued','blocked','delayed') group by batch order by batch limit 1`,
          )
        ).rows;
        if (first?.batch !== item.batch) return wait("Previous batch");
        if (!windowOpen(state.settings.window)) stop = "Maintenance window closed";
        prep = state.settings.preBackup && first.preparing;
        if (prep && item.prepared && !stop) return wait("Other pre-change backups");
      }
    } else if (item.kind === "upgrade") {
      const [run] = await tx
        .select({ status: runs.status })
        .from(runs)
        .where(eq(runs.id, +item.runKey))
        .for("update");
      if (run?.status !== "running") stop = "Cancelled";
    }
    if (item.kind === "backup" && item.runKey.startsWith("change:")) {
      const [, changeId, phase] = item.runKey.split(":");
      const [row] = (
        await tx.execute<{ state: string; paused: boolean }>(
          sql`select state,paused from fleet_changes where id=${+changeId} for share`,
        )
      ).rows;
      if (!row || row.state !== phase) stop = "Cancelled";
      else if (row.paused) return wait("Paused");
    }
    if (stop) return { item, stop, prep: false };
    const blocked = await reason(tx, item.routerId, item.kind, c);
    if (blocked) return wait(blocked);
    if (state) {
      if (state.batch !== item.batch) event(state, `Batch ${item.batch} started`);
      state.batch = item.batch;
      state.phase = prep ? "backing up" : "running";
      delete state.readyAt;
      await tx.update(jobs).set({ rollout: state }).where(eq(jobs.id, +item.runKey));
    }
    const [claimed] = await tx
      .update(q)
      .set({
        state: "active",
        worker: owner,
        heartbeat: sql`now()`,
        updatedAt: sql`now()`,
        note: prep ? "Pre-change backup" : "In progress",
      })
      .where(eq(q.id, id))
      .returning();
    return { item: claimed, stop, prep };
  });
}
// Standalone terminals are not replayable queue items. They must still
// reserve the same device as any automated writer for their entire lifetime.
export async function reserveTerminal(r: typeof routers.$inferSelect, actorId: number) {
  const limits = await capacity();
  return db.transaction(async (tx) => {
    await mutex(tx);
    // The device may have been removed while the terminal was waiting for
    // admission. Never reserve a stale copy fetched before the queue lock.
    const [current] = await tx.select().from(routers).where(eq(routers.id, r.id)).for("share");
    if (!current || fingerprint(current) !== fingerprint(r)) return null;
    if (await reason(tx, r.id, "terminal", limits)) return null;
    const [item] = await tx
      .insert(q)
      .values({
        kind: "terminal",
        runKey: randomUUID(),
        actorId,
        routerId: r.id,
        endpoint: fingerprint(r),
        worker: owner,
        state: "active",
        heartbeat: sql`now()`,
      })
      .returning();
    return item;
  });
}
export async function releaseTerminal(id: number) {
  await db
    .update(q)
    .set({ state: "completed", note: "Closed", worker: null, updatedAt: new Date() })
    .where(and(eq(q.id, id), eq(q.worker, owner), eq(q.state, "active")));
}
export async function owns(item: Work) {
  return !!(
    await db
      .select({ id: q.id })
      .from(q)
      .where(
        and(
          eq(q.id, item.id),
          eq(q.worker, owner),
          eq(q.state, "active"),
          sql`heartbeat>now()-interval '60 seconds'`,
        ),
      )
  )[0];
}

// Last boundary before entering either transport. Claiming a ticket does not
// yet mean that device I/O has started. Serialize admission with Pause so a
// claimed but unstarted device can give its slot back without failing. Once
// admitted, the transport (including retries) owns the attempt: pause never
// turns into a loss of authorization or a replay of sent commands.
export async function admitDeviceIo(w: Work) {
  if (w.kind !== "job" && !w.runKey.startsWith("change:")) return owns(w);
  return db.transaction(async (tx) => {
    await mutex(tx);
    const [ticket] = await tx
      .select({ id: q.id })
      .from(q)
      .where(
        and(
          eq(q.id, w.id),
          eq(q.state, "active"),
          eq(q.worker, owner),
          sql`heartbeat>now()-interval '60 seconds'`,
        ),
      )
      .for("update");
    if (!ticket) return false;
    let hold = false;
    if (w.kind === "job") {
      const [job] = await tx
        .select({ state: jobs.rollout, status: jobs.status })
        .from(jobs)
        .where(eq(jobs.id, +w.runKey))
        .for("share");
      const state = job?.state as RolloutStatus | undefined;
      hold = !job || job.status !== "running" || !!(state?.paused || state?.cancelled || state?.stopReason);
    } else {
      const [, id, phase] = w.runKey.split(":");
      const [c] = (
        await tx.execute<{ paused: boolean; state: string }>(
          sql`select state,paused from fleet_changes where id=${+id} for share`,
        )
      ).rows;
      hold = !c || c.state !== phase || c.paused;
    }
    if (!hold) return true;
    await tx
      .update(q)
      .set({
        state: "blocked",
        note: "Paused before dispatch",
        worker: null,
        heartbeat: null,
        updatedAt: new Date(),
      })
      .where(eq(q.id, w.id));
    return false;
  });
}
