// Observe a single database snapshot. Nothing here calls claim, wake,
// recovery, authorization side effects, or a device transport.
import { count, inArray, eq, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  batchJobsTable as jobs,
  upgradeRunsTable as upgrades,
  changes,
  workQueue as q,
  routersTable as devices,
} from "@workspace/db";
import type { QueueObservation, QueueReason, MaintenanceWindow } from "@workspace/api-zod";
import { inventoryMembership } from "../inventory-membership.js";
import { windowOpen } from "../rollout-policy.js";
import { batchHold, capacityReason, rolloutHold, usage } from "./gates.js";
import { waiting, type Tx, type Work, type defaults } from "./queue.js";

const otherReasons = {
  Paused: "run-paused",
  "Awaiting continue": "continue",
  "Between batches": "delay",
  "Previous batch": "previous",
  "Other pre-change backups": "preparing",
  "Maintenance window closed": "window",
  "Run stopping": "stopping",
  "Observation unavailable": "unknown",
  "No current blocker": "clear",
} as const;
export const reasonFilter = z
  .string()
  .max(32)
  .refine(
    (key) =>
      [...Object.values(otherReasons), "paused", "global", "upgrade", "backup", "interrupted"].some(
        (x) => x === key,
      ) ||
      (/^(busy|group):[1-9]\d{0,9}$/.test(key) && Number(key.split(":")[1]) <= 2147483647),
  );
const maxOpen = 25000;
const maxDevices = 25000;
type Ticket = Pick<
  Work,
  "id" | "runKey" | "routerId" | "batch" | "prepared" | "kind" | "state" | "createdAt"
>;
type First = { batch: number; preparing: boolean };
type Reason = Omit<QueueReason, "count" | "oldestSeconds">;
const named = (label: keyof typeof otherReasons): Reason => ({ label, key: otherReasons[label] });
const unknown = named("Observation unavailable");
const stop = named("Run stopping");
const clear = named("No current blocker");

// Load each parent once, projecting only decision inputs. In particular, do
// not load scripts, stop text, change plans, event logs or device secrets.
async function parentGates(tx: Tx, tickets: Ticket[], at: Date) {
  const jobIds = new Set<number>(),
    upgradeIds = new Set<number>(),
    changeIds = new Set<number>();
  const first = new Map<string, First>();
  for (const t of tickets) {
    if (t.state === "interrupted") continue;
    const id = Number(t.kind === "backup" ? t.runKey.split(":")[1] : t.runKey);
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) continue;
    if (t.kind === "job") {
      jobIds.add(id);
      const head = first.get(t.runKey);
      if (!head || head.batch > t.batch) first.set(t.runKey, { batch: t.batch, preparing: !t.prepared });
      else if (head.batch === t.batch && !t.prepared) head.preparing = true;
    } else if (t.kind === "upgrade") upgradeIds.add(id);
    else if (t.kind === "backup" && t.runKey.startsWith("change:")) changeIds.add(id);
  }
  const runs = jobIds.size
    ? await tx
        .select({
          id: jobs.id,
          status: jobs.status,
          rollout: sql<boolean>`${jobs.rollout} is not null`,
          stopping: sql<boolean>`coalesce(${jobs.rollout}->>'stopReason','')<>''`,
          cancelled: sql<boolean>`${jobs.rollout}->'cancelled'='true'::jsonb`,
          paused: sql<boolean>`${jobs.rollout}->'paused'='true'::jsonb`,
          phase: sql<string>`${jobs.rollout}->>'phase'`,
          readyAt: sql<string>`${jobs.rollout}->>'readyAt'`,
          preBackup: sql<boolean>`${jobs.rollout}->'settings'->'preBackup'='true'::jsonb`,
          window: sql<MaintenanceWindow | undefined>`${jobs.rollout}->'settings'->'window'`,
          configured: sql<boolean>`jsonb_typeof(${jobs.rollout}->'settings')='object'`,
        })
        .from(jobs)
        .where(inArray(jobs.id, [...jobIds]))
    : [];
  const runById = new Map(runs.map((j) => [j.id, j]));
  const firmware = upgradeIds.size
    ? await tx
        .select({ id: upgrades.id, status: upgrades.status })
        .from(upgrades)
        .where(inArray(upgrades.id, [...upgradeIds]))
    : [];
  const firmwareById = new Map(firmware.map((u) => [u.id, u.status]));
  const captures = changeIds.size
    ? await tx
        .select({ id: changes.id, paused: changes.paused, state: changes.state })
        .from(changes)
        .where(inArray(changes.id, [...changeIds]))
    : [];
  const changeById = new Map(captures.map((c) => [c.id, c]));
  const windows = new Map<string, boolean>();
  function open(window?: MaintenanceWindow) {
    if (!window) return true;
    const key = JSON.stringify(window);
    if (!windows.has(key)) {
      if (windows.size >= 1000) throw Error("Window observation limit");
      windows.set(key, windowOpen(window, at));
    }
    return windows.get(key)!;
  }
  return (t: Ticket): Reason | undefined => {
    if (t.kind === "job") {
      const job = runById.get(+t.runKey);
      if (!job) return unknown;
      if (job.stopping || job.cancelled || job.status !== "running") return stop;
      if (!job.rollout) return;
      const hold = rolloutHold(job, +at);
      if (hold) return named(hold);
      if (!job.configured || (job.readyAt && !Number.isFinite(Date.parse(job.readyAt)))) return unknown;
      try {
        const gate = batchHold(t, first.get(t.runKey), job.preBackup, () => open(job.window));
        if (gate) return named(gate);
      } catch {
        return unknown;
      }
      return;
    }
    if (t.kind === "upgrade") {
      const status = firmwareById.get(+t.runKey);
      return !status ? unknown : status === "running" ? undefined : stop;
    }
    if (t.kind !== "backup") return unknown;
    if (!t.runKey.startsWith("change:")) return;
    const [, id, phase] = t.runKey.split(":");
    const change = changeById.get(+id);
    if (!change || !phase) return unknown;
    if (change.state !== phase) return stop;
    if (change.paused) return named("Paused");
    return undefined;
  };
}

async function groupLoad(tx: Tx, limits: typeof defaults, at: Date, existing: Set<number>) {
  // A removed group has no members in the worker's resolver. It remains
  // visible in Limits until an administrator removes its saved cap.
  const caps = limits.groups.filter((g) => existing.has(g.id)).map((g) => ({ ...g, ids: new Set<number>() }));
  if (!caps.length || limits.paused) return [];
  const [{ n }] = await tx.select({ n: count() }).from(devices);
  if (n > maxDevices) return null;
  try {
    const { groupsByDevice } = await inventoryMembership(tx, n, at);
    for (const [rid, groups] of groupsByDevice)
      for (const cap of caps) if (groups.has(cap.id)) cap.ids.add(rid);
    return caps;
  } catch (error) {
    if (error instanceof Error && error.message === "Incomplete group membership") return null;
    throw error;
  }
}

export async function observe(
  tx: Tx,
  counts: Record<string, number>,
  limits: typeof defaults,
  groups: { id: number; name: string }[],
  at: Date,
  databaseTime: number,
  filter?: string,
) {
  const observation: QueueObservation = {
    observedAt: at.toISOString(),
    used: counts.active,
    reasons: [],
    waiting: waiting.reduce((n, key) => n + counts[key], 0),
  };
  const byId = new Map<number, Reason>(),
    matches: number[] = [];
  const result = { observation, byId, matches };
  // Never present a sample as a fleet total. Active slots can exceed a
  // lowered limit, but cannot exceed the worker's hard maximum of 32.
  if (observation.waiting + counts.active + counts.interrupted > maxOpen || counts.active > 32) {
    observation.unavailable = "Queue exceeds the observation limit. Use the state filters instead.";
    return result;
  }
  if (!observation.waiting && !observation.used) return result;
  const tickets = await tx
    .select({
      id: q.id,
      runKey: q.runKey,
      routerId: q.routerId,
      kind: q.kind,
      state: q.state,
      createdAt: q.createdAt,
      batch: q.batch,
      prepared: q.prepared,
      device: sql<string | null>`left(${devices.name},120)`,
      stale: sql<boolean>`${q.heartbeat} is null or ${q.heartbeat} <= now()-interval '60 seconds'`,
    })
    .from(q)
    .leftJoin(devices, eq(devices.id, q.routerId))
    .where(inArray(q.state, [...waiting, "active", "interrupted"]))
    .orderBy(q.id)
    .limit(maxOpen);
  const active = tickets.filter((t) => t.state === "active");
  observation.staleReservations = active.filter((t) => t.stale).length;
  if (!observation.waiting) return result;
  const interrupted = new Set(tickets.filter((t) => t.state === "interrupted").map((t) => t.routerId));
  const parent = await parentGates(tx, tickets, at);
  const caps = await groupLoad(tx, limits, at, new Set(groups.map((g) => g.id)));
  observation.membershipUnknown = caps === null;
  const load = usage(
    { ...limits, groups: caps ?? [] },
    active.map((t) => ({ id: t.routerId, kind: t.kind })),
  );
  const summary = new Map<string, QueueReason>();
  const interruptedDevices = new Set<number>();
  for (const row of tickets) {
    if (!waiting.includes(row.state)) continue;
    let reason = parent(row);
    if (!reason) {
      const gate = capacityReason(row.routerId, row.kind, load, interrupted.has(row.routerId), caps !== null);
      if (gate) {
        const { group, ...detail } = gate;
        reason = { ...detail };
        if (group) {
          reason.key += `:${group}`;
          reason.resource = groups.find((g) => g.id === group)?.name.slice(0, 120);
        } else if (gate.key === "busy" || gate.key === "interrupted") {
          reason.resource = row.device || `Device #${row.routerId} unavailable`;
          if (gate.key === "busy") reason.key += `:${row.routerId}`;
          else interruptedDevices.add(row.routerId);
        }
      } else reason = row.device ? clear : unknown;
    }
    byId.set(row.id, reason);
    if (reason.key === filter) matches.push(row.id);
    const age = Math.floor((databaseTime - +row.createdAt) / 1000);
    const bucket = summary.get(reason.key) ?? { ...reason, count: 0, oldestSeconds: 0 };
    bucket.count++;
    bucket.oldestSeconds =
      bucket.oldestSeconds === null || !Number.isFinite(age) || age < 0
        ? null
        : Math.max(bucket.oldestSeconds, age);
    summary.set(reason.key, bucket);
  }
  if (interruptedDevices.size > 1)
    summary.get("interrupted")!.resource = `${interruptedDevices.size} devices`;
  observation.reasons = [...summary.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return result;
}
