import {
  db,
  routersTable as devices,
  healthMonitors as monitors,
  healthSamples as samples,
  deviceReachabilityTable as reach,
  deviceOutages as outages,
} from "@workspace/db";
import { and, eq, desc, gte, sql } from "drizzle-orm";
import type { DeviceHealth, HealthSample, MonitorSettings } from "@workspace/api-zod";
import { childLogger } from "./logger.js";
import { connectSSH } from "./ssh.js";
import { resolveEffectiveCreds } from "./effective-creds.js";
import { supported, parseMetrics, metricRequest, delayMinutes } from "./health-metrics.js";
import { runConcurrent } from "./resolve-routers.js";
const log = childLogger("device-health");
const minutes = 60000;
// No interactive shell, prompt response, raw output persistence or automatic
// credential retries. Only the managed device's existing trust policy is used.
async function collect(device: typeof devices.$inferSelect) {
  const creds = await resolveEffectiveCreds(device);
  if (!creds.password) throw Error("unavailable");
  const client = await connectSSH({
    host: device.ipAddress,
    port: device.sshPort,
    username: creds.username,
    password: creds.password,
    jumpHost: creds.jumpHost ?? null,
    useLegacyAlgorithms: creds.useLegacyAlgorithms,
    hostKeyTrust: { routerId: device.id, expectedFingerprint: device.sshHostKeyFingerprint },
    readyTimeoutMs: 8000,
  });
  try {
    return await new Promise<string>((resolve, reject) => {
      let output = "",
        done = false;
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timeout);
        if (ok) resolve(output);
        else reject(Error("reading unavailable"));
      };
      const timeout = setTimeout(() => finish(false), 12000);
      client.on("error", () => finish(false));
      client.once("close", () => finish(false));
      client.exec(metricRequest, (err, stream) => {
        if (err || done) {
          finish(false);
          return;
        }
        stream.on("data", (chunk: Buffer) => {
          if (done) return;
          output += chunk.toString();
          if (output.length > 65536) finish(false);
        });
        stream.stderr.resume();
        stream.once("error", () => finish(false));
        stream.once("close", () => finish(true));
      });
    });
  } finally {
    client.end();
  }
}
async function sample({ router_id: id, version }: { router_id: number; version: number }) {
  const [row] = await db
    .select({ device: devices, config: monitors })
    .from(monitors)
    .innerJoin(devices, eq(devices.id, monitors.routerId))
    .where(and(eq(monitors.routerId, id), eq(monitors.enabled, true), eq(monitors.version, version)));
  if (!row) return;
  let status = "unsupported",
    snapshot: ReturnType<typeof parseMetrics> | null = null;
  if (supported(row.device)) {
    const [last] = await db
      .select()
      .from(reach)
      .where(eq(reach.routerId, id))
      .orderBy(desc(reach.day))
      .limit(1);
    if (
      last?.lastReachable === false &&
      last.lastCheckedAt &&
      Date.now() - +last.lastCheckedAt < 15 * minutes
    )
      status = "offline";
    else
      try {
        const data = parseMetrics(await collect(row.device));
        if (data.metrics.length || data.interfaces.length) {
          snapshot = data;
          status = data.metrics.length >= 10 && data.interfaces.length ? "collected" : "partial";
        }
      } catch {
        status = "collection failed";
      }
  }
  const failures = snapshot ? 0 : Math.min(row.config.failures + 1, 6);
  await db.transaction(async (tx) => {
    // Match inventory removal's parent-before-child lock order. The sample
    // FK would otherwise take this lock only after updating the monitor.
    const [present] = await tx.select({ id: devices.id }).from(devices)
      .where(eq(devices.id, id)).for("key share");
    if (!present) return;
    const [valid] = await tx
      .update(monitors)
      .set({
        failures,
        nextAt: new Date(Date.now() + delayMinutes(row.config.intervalMinutes, failures) * minutes),
      })
      .where(and(eq(monitors.routerId, id), eq(monitors.enabled, true), eq(monitors.version, version)))
      .returning();
    if (valid) await tx.insert(samples).values({ routerId: id, status, snapshot });
  });
}
let running = false,
  timer: ReturnType<typeof setInterval> | undefined;
export async function monitorTick() {
  if (running) return;
  running = true;
  try {
    // Short claim prevents duplicate work across processes. Disabled/missing rows
    // are never selected. A stale claim expires even if a worker shuts down.
    const due = await db.execute<{ router_id: number; version: number }>(
      sql`with due as (select router_id from health_monitors where enabled and next_at<=now() order by next_at,router_id limit 12 for update skip locked) update health_monitors m set next_at=now()+interval '5 minutes' from due where m.router_id=due.router_id returning m.router_id,m.version`,
    );
    await runConcurrent(
      due.rows,
      async (item) => {
        try {
          await sample(item);
        } catch {
          log.warn({ routerId: item.router_id }, "Sample unavailable");
        }
      },
      3,
    );
    await db.execute(
      sql`delete from health_samples where id in (select id from health_samples where at<now()-interval '30 days' order by at limit 2000)`,
    );
    await db.execute(
      sql`delete from device_outages where id in (select id from device_outages where ended_at<now()-interval '90 days' limit 1000)`,
    );
    await db.execute(
      sql`delete from inbox_marks where ctid in (select ctid from inbox_marks where changed_at<now()-interval '90 days' and event_key like 'event:%' limit 1000)`,
    );
  } catch {
    log.error("Monitoring tick failed");
  } finally {
    running = false;
  }
}
export function startMonitor() {
  timer ??= setInterval(monitorTick, 30000);
  timer.unref();
}
export function stopMonitor() {
  clearInterval(timer);
  timer = undefined;
}
export async function setMonitor(id: number, settings: MonitorSettings) {
  await db
    .insert(monitors)
    .values({ ...settings, routerId: id })
    .onConflictDoUpdate({
      target: monitors.routerId,
      set: { ...settings, failures: 0, version: sql`${monitors.version}+1`, nextAt: new Date() },
    });
}
export async function deviceHealth(id: number): Promise<DeviceHealth | null> {
  const [device] = await db
    .select({ vendor: devices.vendor, osVersion: devices.osVersion })
    .from(devices)
    .where(eq(devices.id, id));
  if (!device) return null;
  const [[config], rows, incidents, checks] = await Promise.all([
    db.select().from(monitors).where(eq(monitors.routerId, id)),
    db
      .select()
      .from(samples)
      .where(and(eq(samples.routerId, id), gte(samples.at, new Date(Date.now() - 30 * 86400000))))
      .orderBy(desc(samples.at))
      .limit(24),
    db.select().from(outages).where(eq(outages.routerId, id)).orderBy(desc(outages.startedAt)).limit(30),
    db.select().from(reach).where(eq(reach.routerId, id)).orderBy(desc(reach.day)).limit(30),
  ]);
  const settings = { enabled: config?.enabled ?? false, intervalMinutes: config?.intervalMinutes ?? 15 };
  const last = checks.find((c) => c.lastCheckedAt != null);
  const history: HealthSample[] = rows.map(({ at, status, snapshot }) => ({
    at: at.toISOString(),
    status,
    ...((snapshot as ReturnType<typeof parseMetrics> | null) ?? { metrics: [], interfaces: [] }),
  }));
  const good = rows.find((r) => r.snapshot);
  return {
    settings,
    supported: supported(device),
    nextAt: config?.enabled ? config.nextAt.toISOString() : undefined,
    status: !settings.enabled
      ? "disabled"
      : !supported(device)
        ? "unsupported"
        : (rows[0]?.status ?? "waiting for first reading"),
    stale:
      !!good &&
      (!settings.enabled ||
        +good.at < Date.now() - 2 * settings.intervalMinutes * minutes ||
        good !== rows[0]),
    lastCheckAt: last?.lastCheckedAt?.toISOString(),
    serverTime: new Date().toISOString(),
    reachable: last?.lastReachable ?? undefined,
    history,
    outages: incidents.map((x) => ({
      startedAt: x.startedAt.toISOString(),
      endedAt: x.endedAt?.toISOString(),
    })),
    uptime: checks.map((c) => ({
      day: c.day,
      checks: c.totalChecks,
      reachable: c.successCount,
      finished: 0,
      successful: 0,
    })),
  };
}
