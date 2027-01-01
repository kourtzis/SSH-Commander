// ─── Drift check service ────────────────────────────────────────────
// Shared by the golden-config routes (operator-triggered check button) and
// the maintenance loop (daily pass + after each scheduled fleet backup), so
// drift verdicts and drift_detected alerts stay current without anyone
// opening the Drift page.
//
// Checks are DB-only: each member's LATEST successful backup is compared
// against the baseline (both sides normalized, ignore patterns applied).
// No SSH happens here — run backups first if you want fresh data.

import { db, goldenConfigsTable, driftResultsTable, configBackupsTable, routersTable } from "@workspace/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { resolveRouterIds } from "./resolve-routers.js";
import { normalizeForCompare, computeConfigDiff } from "./config-normalize.js";
import { emitAlert } from "./alerts.js";
import { childLogger, safeErrorClass } from "./logger.js";
import { sectionHints } from "./drift-display.js";
import { archiveVerdicts } from "./baseline-history.js";
import { PolicyError } from "./rollout-policy.js";

const log = childLogger("drift-check");

type GoldenRow = typeof goldenConfigsTable.$inferSelect;
type DriftResultRow = typeof driftResultsTable.$inferSelect;

// Compares the previous committed verdict with the new one within the upsert.
// Ignore the patch's display labels (notably backup #) before the first hunk.
// A recovery followed by the very same difference is a new incident.
const newIncident = sql`(drift_results.in_sync or
  substring(drift_results.diff from position(E'\\n@@ ' in drift_results.diff))
  is distinct from substring(excluded.diff from position(E'\\n@@ ' in excluded.diff)))`;

export interface DriftCheckSummary {
  results: DriftResultRow[];
  checked: number;
  drifted: number;
  skipped: number;
}

export async function runDriftCheckForGolden(requested: GoldenRow): Promise<DriftCheckSummary> {
  const memberIds = await resolveRouterIds([], [requested.groupId]);
  const members =
    memberIds.length > 0
      ? await db.select().from(routersTable).where(inArray(routersTable.id, memberIds))
      : [];

  // The scheduler and Check Now share this publication barrier. If a save
  // won the lock, never publish its predecessor's verdicts as current.
  const summary = await db.transaction(async (tx) => {
    const [golden] = await tx
      .select()
      .from(goldenConfigsTable)
      .where(eq(goldenConfigsTable.id, requested.id))
      .for("update");
    if (!golden || golden.revision !== requested.revision)
      throw new PolicyError("Baseline changed. Refresh and recheck.");
    if (golden.revision === 1) await archiveVerdicts(tx, golden.id, true);
    const goldenNorm = normalizeForCompare(golden.content, golden.ignorePatterns ?? []);
    const results: DriftResultRow[] = [];
    // One start for every incident that this check finds, so that the devices
    // tie and sort by name. checkedAt stays per device, as the inbox sorts on it.
    const foundAt = new Date();
    let drifted = 0;
    let skipped = 0;

    for (const member of members) {
      const [latest] = await tx
        .select()
        .from(configBackupsTable)
        .where(and(eq(configBackupsTable.routerId, member.id), eq(configBackupsTable.status, "success")))
        .orderBy(desc(configBackupsTable.createdAt))
        .limit(1);
      if (!latest) {
        skipped++;
        // No backup — remove any stale verdict so the UI doesn't show
        // an old result for a router we can no longer evaluate.
        await tx
          .delete(driftResultsTable)
          .where(
            and(eq(driftResultsTable.goldenConfigId, golden.id), eq(driftResultsTable.routerId, member.id)),
          );
        continue;
      }
      const deviceNorm = normalizeForCompare(latest.content, golden.ignorePatterns ?? []);
      const cmp = computeConfigDiff(goldenNorm, deviceNorm, {
        expected: `golden: ${golden.name}`,
        actual: `${member.name} (backup #${latest.id})`,
      });
      if (!cmp.inSync) drifted++;
      const hints=cmp.inSync?null:sectionHints(cmp.diff,goldenNorm,deviceNorm);
      const [row] = await tx
        .insert(driftResultsTable)
        .values({
          goldenConfigId: golden.id,
          baselineRevision: golden.revision,
          sectionHints:hints,
          routerId: member.id,
          routerName: member.name,
          routerIp: member.ipAddress,
          backupId: latest.id,
          inSync: cmp.inSync,
          addedLines: cmp.addedLines,
          removedLines: cmp.removedLines,
          diff: cmp.inSync ? null : cmp.diff,
          incidentStartedAt: cmp.inSync ? null : foundAt,
          checkedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [driftResultsTable.goldenConfigId, driftResultsTable.routerId],
          set: {
            baselineRevision: golden.revision,
            sectionHints:hints,
            routerName: member.name,
            routerIp: member.ipAddress,
            backupId: latest.id,
            inSync: cmp.inSync,
            addedLines: cmp.addedLines,
            removedLines: cmp.removedLines,
            diff: cmp.inSync ? null : cmp.diff,
            incidentRevision: sql`case
          when excluded.in_sync then drift_results.incident_revision
          when ${newIncident} then coalesce(drift_results.incident_revision, 0) + 1
          else drift_results.incident_revision end`,
            // A recheck keeps the saved start, also when none was recorded.
            incidentStartedAt: sql`case
          when excluded.in_sync then null
          when ${newIncident} then excluded.incident_started_at
          else drift_results.incident_started_at end`,
            checkedAt: new Date(),
          },
        })
        .returning();
      results.push(row);
    }

    return { results, checked: results.length, drifted, skipped };
  });
  const { results, drifted } = summary;
  if (drifted > 0) {
    const driftedNames = results
      .filter((r) => !r.inSync)
      .map((r) => r.routerName)
      .slice(0, 10);
    void emitAlert("drift_detected", {
      subject: `Config drift detected: ${requested.name} (revision ${requested.revision})`,
      message: `${drifted} of ${results.length} device(s) drifted from the baseline "${requested.name}" revision ${requested.revision}: ${driftedNames.join(", ")}${drifted > 10 ? ", ..." : ""}`,
      entityKey: `golden:${requested.id}`,
    });
  }

  return summary;
}

/** Run every golden config's check; failures on one baseline never block the rest. */
export async function runAllDriftChecks(): Promise<{
  goldens: number;
  checked: number;
  drifted: number;
  skipped: number;
}> {
  const goldens = await db.select().from(goldenConfigsTable);
  let checked = 0;
  let drifted = 0;
  let skipped = 0;
  for (const golden of goldens) {
    try {
      const summary = await runDriftCheckForGolden(golden);
      checked += summary.checked;
      drifted += summary.drifted;
      skipped += summary.skipped;
    } catch (err) {
      log.warn({ goldenId: golden.id, errorClass:safeErrorClass(err) }, "drift check failed for golden config");
    }
  }
  return { goldens: goldens.length, checked, drifted, skipped };
}
