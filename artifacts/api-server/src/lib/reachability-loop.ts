// ─── Background reachability poller ─────────────────────────────────
// Every REACHABILITY_INTERVAL_MS, opens a TCP probe to each router's SSH
// port and increments today's row in device_reachability. Used by the
// uptime endpoints + sparklines on the devices page.
//
// Design notes:
//  - We aggregate per (routerId, day) to keep the table small (one row per
//    device per day).
//  - We use Postgres' ON CONFLICT … DO UPDATE so concurrent inserts and the
//    initial seed both work without a separate "create row" step.
//  - The loop runs in-process — fine for single-instance deployments. For
//    horizontal scaling, this should move to a dedicated worker.
//  - Up/down TRANSITIONS feed the alert engine: we keep the previous probe
//    result in memory and emit device_down / device_up only on state change
//    (never on the first observation after a restart — a server reboot must
//    not page the on-call for every device that was already down).

import * as net from "net";
import { db, routersTable, deviceReachabilityTable } from "@workspace/db";
import { sql } from "drizzle-orm";
import { emitAlert } from "./alerts.js";

const INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const PROBE_TIMEOUT_MS = 3000;
const MAX_CONCURRENCY = 25;

let intervalHandle: ReturnType<typeof setInterval> | null = null;
let inFlight = false;

// routerId → was it reachable on the previous tick?
const lastKnownUp = new Map<number, boolean>();

function probe(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(PROBE_TIMEOUT_MS);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

// First failed probe opens an incident. Repeated failures keep that start
// across process restarts; a confirmed recovery closes it exactly once.
export async function recordOutages(results:{id:number;ok:boolean;checkedAt:Date}[]){
      const points=JSON.stringify(results);
      await db.execute(sql`with checks as (select id,ok,"checkedAt" as checked from jsonb_to_recordset(${points}::jsonb) as x(id int,ok bool,"checkedAt" timestamptz)),
        resolved as (update device_outages d set ended_at=c.checked from checks c where c.ok and c.id=d.router_id and d.ended_at is null and c.checked>=d.started_at)
        insert into device_outages(router_id,started_at) select c.id,c.checked from checks c where not c.ok and not exists(select 1 from device_outages d where d.router_id=c.id and d.ended_at is null)`);
}

async function tick(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  try {
    const routers = await db
      .select({ id: routersTable.id, name: routersTable.name, ipAddress: routersTable.ipAddress, sshPort: routersTable.sshPort })
      .from(routersTable);
    if (routers.length === 0) return;



    // Bounded concurrency probe
    let cursor = 0;
    const workers: Promise<void>[] = [];
    const results: Array<{ id: number; ok: boolean; checkedAt: Date }> = [];
    const worker = async () => {
      while (cursor < routers.length) {
        const idx = cursor++;
        const r = routers[idx];
        const ok = await probe(r.ipAddress, r.sshPort ?? 22);
        results.push({ id: r.id, ok, checkedAt: new Date() });
      }
    };
    for (let i = 0; i < Math.min(MAX_CONCURRENCY, routers.length); i++) workers.push(worker());
    await Promise.all(workers);

    // Single bulk upsert for every router probed this tick. The EXCLUDED
    // values come from the VALUES list, so we add them to the existing row
    // (or use them directly when the row didn't yet exist).
    // Bounded writes even on large fleets. Keep the probe's UTC day and
    // persist outage boundaries independently of the in-memory alert gate.
    for (let i=0;i<results.length;i+=500) {
      const slice=results.slice(i,i+500);
      await db
        .insert(deviceReachabilityTable)
        .values(
          slice.map(({ id, ok, checkedAt }) => ({
            lastCheckedAt: checkedAt,
            lastReachable: ok,
            routerId: id,
            day: checkedAt.toISOString().slice(0,10),
            totalChecks: 1,
            successCount: ok ? 1 : 0,
          })),
        )
        .onConflictDoUpdate({
          target: [deviceReachabilityTable.routerId, deviceReachabilityTable.day],
          set: {
            lastCheckedAt: sql`EXCLUDED.last_checked_at`,
            lastReachable: sql`EXCLUDED.last_reachable`,
            totalChecks: sql`${deviceReachabilityTable.totalChecks} + EXCLUDED.${sql.identifier("total_checks")}`,
            successCount: sql`${deviceReachabilityTable.successCount} + EXCLUDED.${sql.identifier("success_count")}`,
          },
        });
      await recordOutages(slice);
    }

    // ── Up/down transition alerts ──
    const routerById = new Map(routers.map((r) => [r.id, r]));
    for (const { id, ok } of results) {
      const prev = lastKnownUp.get(id);
      if (prev !== undefined && prev !== ok) {
        const r = routerById.get(id);
        if (r) {
          void emitAlert(ok ? "device_up" : "device_down", {
            subject: ok ? `Device back up: ${r.name}` : `Device DOWN: ${r.name}`,
            message: ok
              ? `${r.name} (${r.ipAddress}) is reachable again on port ${r.sshPort ?? 22}.`
              : `${r.name} (${r.ipAddress}) stopped answering on port ${r.sshPort ?? 22}.`,
            routerId: id,
            entityKey: `router:${id}`,
          });
        }
      }
      lastKnownUp.set(id, ok);
    }
    // Drop state for routers that no longer exist so the map can't grow forever.
    const liveIds = new Set(routers.map((r) => r.id));
    for (const key of lastKnownUp.keys()) {
      if (!liveIds.has(key)) lastKnownUp.delete(key);
    }
  } catch (err) {
    console.error("[Reachability] tick failed:", err);
  } finally {
    inFlight = false;
  }
}

export function startReachabilityLoop(): void {
  if (intervalHandle) return;
  console.log(`[Reachability] Started (every ${INTERVAL_MS / 1000}s)`);
  intervalHandle = setInterval(tick, INTERVAL_MS);
  // Initial tick after a small delay so server fully boots before probing
  setTimeout(() => { tick().catch(() => {}); }, 5000);
}

export function stopReachabilityLoop(): void {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}
