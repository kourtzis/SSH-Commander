import type { Request, Response } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  db,
  routersTable as routers,
  deviceReachabilityTable as checks,
  batchJobsTable as jobs,
  jobTasksTable as tasks,
  configBackupsTable as backups,
  goldenConfigsTable as baselines,
  driftResultsTable as drift,
  upgradeRunsTable as runs,
  upgradeTasksTable as upgrades,
} from "@workspace/db";
import { GetRouterOverviewParams, GetRouterOverviewResponse } from "@workspace/api-zod";
import { getCurrentUser } from "../lib/auth.js";
import { childLogger } from "../lib/logger.js";

const log = childLogger("device-overview");

// Read stored observations only. Opening a device never initiates an SSH session.
export async function deviceOverview(req: Request, res: Response): Promise<void> {
  const user = await getCurrentUser(req);
  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const parsed = GetRouterOverviewParams.safeParse(req.params);
  if (!parsed.success || !Number.isInteger(parsed.data.id)) {
    res.status(400).json({ error: "Invalid device ID" });
    return;
  }
  const { id } = parsed.data;
  try {
    const [router] = await db
      .select({
        id: routers.id,
        name: routers.name,
        ipAddress: routers.ipAddress,
        sshPort: routers.sshPort,
        model: routers.model,
        vendor: routers.vendor,
        osVersion: routers.osVersion,
        description: routers.description,
        lastFingerprintAt: routers.lastFingerprintAt,
        createdAt: routers.createdAt,
      })
      .from(routers)
      .where(eq(routers.id, id));
    if (!router) {
      res.status(404).json({ error: "Device not found" });
      return;
    }

    // Bound each category separately so a busy job history cannot hide the last backup.
    const jobTime = sql`coalesce(${tasks.completedAt}, ${tasks.startedAt}, ${jobs.createdAt})`.mapWith(
      jobs.createdAt,
    );
    const backupTime = sql`coalesce(${backups.lastSeenAt}, ${backups.createdAt})`.mapWith(backups.createdAt);
    const upgradeTime =
      sql`coalesce(${upgrades.completedAt}, ${upgrades.startedAt}, ${runs.createdAt})`.mapWith(
        runs.createdAt,
      );
    const [[check], jobRows, backupRows, driftRows, upgradeRows] = await Promise.all([
      db
        .select({ at: checks.lastCheckedAt, up: checks.lastReachable })
        .from(checks)
        .where(eq(checks.routerId, id))
        .orderBy(desc(checks.day))
        .limit(1),
      db
        .select({ recordId: jobs.id, name: jobs.name, status: tasks.status, at: jobTime })
        .from(tasks)
        .innerJoin(jobs, eq(jobs.id, tasks.jobId))
        .where(and(eq(tasks.routerId, id), user.role === "admin" ? undefined : eq(jobs.createdBy, user.id)))
        .orderBy(desc(jobTime))
        .limit(15),
      db
        .select({ recordId: backups.id, name: backups.kind, status: backups.status, at: backupTime })
        .from(backups)
        .where(eq(backups.routerId, id))
        .orderBy(desc(backupTime))
        .limit(8),
      db
        .select({
          recordId: baselines.id,
          name: baselines.name,
          baselineRevision: drift.baselineRevision,
          inSync: drift.inSync,
          at: drift.checkedAt,
          driftedCount: sql<number>`(count(*) filter (where not ${drift.inSync}) over ())::integer`,
        })
        .from(drift)
        .innerJoin(baselines, eq(baselines.id, drift.goldenConfigId))
        .where(eq(drift.routerId, id))
        .orderBy(desc(drift.checkedAt))
        .limit(10),
      db
        .select({ recordId: runs.id, name: runs.name, status: upgrades.status, at: upgradeTime })
        .from(upgrades)
        .innerJoin(runs, eq(runs.id, upgrades.runId))
        .where(eq(upgrades.routerId, id))
        .orderBy(desc(upgradeTime))
        .limit(5),
    ]);
    const activity = [
      ...jobRows.map((row) => ({ ...row, kind: "job" })),
      ...backupRows.map((row) => ({
        ...row,
        kind: "backup",
        name: `${row.name.replace("_", " ")} backup #${row.recordId}`,
      })),
      ...driftRows.map(({ recordId, name, at, inSync, baselineRevision }) => ({
        recordId,
        name,
        at,
        kind: "drift",
        status: `${inSync ? "In sync" : "Drift detected"} · ${baselineRevision ? `Revision ${baselineRevision}` : "Revision unknown"}`,
      })),
      ...upgradeRows.map((row) => ({ ...row, kind: "upgrade" })),
    ]
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .map((row) => ({ ...row, at: row.at.toISOString() }));
    res.set("Cache-Control", "private, no-store");
    res.json(
      GetRouterOverviewResponse.parse({
        driftedCount: driftRows[0]?.driftedCount ?? null,
        ...router,
        createdAt: router.createdAt.toISOString(),
        lastFingerprintAt: router.lastFingerprintAt?.toISOString() ?? null,
        lastCheckAt: check?.at?.toISOString() ?? null,
        serverTime: new Date().toISOString(),
        reachable: check?.up ?? null,
        activity,
      }),
    );
  } catch {
    log.error({ routerId: id }, "Could not load device overview");
    res.status(500).json({ error: "Could not load device history. Try again." });
  }
}
