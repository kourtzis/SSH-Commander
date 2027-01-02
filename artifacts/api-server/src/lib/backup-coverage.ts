import { and, eq, inArray, sql } from "drizzle-orm";
import { db, routersTable as routers, workQueue as q } from "@workspace/db";
import { inventoryMembership } from "./inventory-membership.js";
import {
  GetBackupCoverageResponse,
  GetOpenBackupsResponse,
  type BackupCoverageCounts,
  type BackupCoverageDevice,
  type BackupCoveragePage,
} from "@workspace/api-zod";
import { coverageEvidence, recentFailures } from "./backup-freshness.js";
import { recentDays } from "./recent-days.js";
import { waiting, type Tx } from "./operations/queue.js";

type Filters = Pick<BackupCoveragePage, "group" | "status" | "page"> & { zone: string };
const blank = (): BackupCoverageCounts => ({
  total: 0,
  current: 0,
  overdue: 0,
  never: 0,
  failed: 0,
  repeated: 0,
});
// Several failed tries in one night are one bad day, not a repeated failure.
const repeated = (row: BackupCoverageDevice) => row.failedDays >= 2;
function add(counts: BackupCoverageCounts, row: BackupCoverageDevice) {
  counts.total++;
  counts[row.freshness]++;
  if (row.latestFailed) counts.failed++;
  if (repeated(row)) counts.repeated++;
}
function requireComplete(ok: boolean) {
  if (!ok) throw Error("Incomplete coverage snapshot");
}

// Raw Drizzle execute() leaves timestamptz as text. Normalize every instant
// before validating it, even when the database zone isn't UTC.
async function begin(tx: Tx) {
  await tx.execute(sql`set local statement_timeout='6s'`);
  const clock = await tx.execute<{ stamp: string }>(sql`select now() stamp`);
  const asOf = new Date(clock.rows[0].stamp);
  requireComplete(Number.isFinite(+asOf));
  return asOf;
}

// Saved queue records only: nothing here claims, wakes or recovers work. An
// interrupted backup has stopped, so it is neither waiting nor running. Only
// this state leaves the query, never a run, an account, a worker or a note.
async function openBackups(tx: Tx) {
  const open = await tx
    .select({ id: q.routerId, running: sql<boolean>`bool_or(${q.state}='active')` })
    .from(q)
    .where(and(eq(q.kind, "backup"), inArray(q.state, [...waiting, "active"])))
    .groupBy(q.routerId);
  return new Map(open.map((row) => [row.id, row.running ? "running" : "waiting"] as const));
}

async function readCoverage(tx: Tx, { group, status, page, zone }: Filters) {
  const asOf = await begin(tx);
  type Evidence = Omit<
    BackupCoverageDevice,
    "lastSuccessAt" | "attemptAt" | "failedAttempts" | "failedDays" | "openBackup"
  > & {
    lastSuccessAt: string | null;
    attemptAt: string | null;
  };
  const { rows } = await tx.execute<Evidence>(sql`${coverageEvidence} limit 50001`);
  requireComplete(rows.length <= 50000);
  const { starts, ...days } = recentDays(asOf, zone);
  const recent = await tx.execute<{ id: number; attempts: number; days: number }>(recentFailures(starts));
  const failures = new Map(recent.rows.map((row) => [row.id, row]));
  const open = await openBackups(tx);
  const { groupsByDevice, definitions } = await inventoryMembership(tx, rows.length, asOf);
  const counters = new Map(
    definitions.map((g) => [String(g.id), { key: String(g.id), name: g.name, counts: blank() }]),
  );
  counters.set("ungrouped", { key: "ungrouped", name: "Ungrouped", counts: blank() });
  if (group !== "all" && !counters.has(group)) return null;
  const overall = blank();
  const filtered: BackupCoverageDevice[] = [];
  // Each inventory device is visited once; the failed and repeated counts are
  // intentionally independent of the three mutually exclusive age buckets.
  for (const row of rows) {
    const device = {
      ...row,
      lastSuccessAt: row.lastSuccessAt === null ? null : new Date(row.lastSuccessAt),
      attemptAt: row.attemptAt === null ? null : new Date(row.attemptAt),
      failedAttempts: failures.get(row.id)?.attempts ?? 0,
      failedDays: failures.get(row.id)?.days ?? 0,
      openBackup: open.get(row.id) ?? ("none" as const),
    };
    // A failure cannot be saved for a device without any saved attempt.
    requireComplete(!device.failedAttempts || device.attemptAt !== null);
    for (const at of [device.lastSuccessAt, device.attemptAt]) {
      requireComplete(at === null || (at instanceof Date && Number.isFinite(+at) && at <= asOf));
    }
    add(overall, device);
    const groupIds = groupsByDevice.get(device.id);
    if (groupIds) for (const id of groupIds) add(counters.get(String(id))!.counts, device);
    else add(counters.get("ungrouped")!.counts, device);
    if (group !== "all" && !(group === "ungrouped" ? !groupIds : groupIds?.has(Number(group)))) continue;
    if (
      status === "all" ||
      status === device.freshness ||
      (status === "failed" && device.latestFailed) ||
      (status === "repeated" && repeated(device))
    )
      filtered.push(device);
  }
  // The query lists devices by name, then ID. These sorts are stable, so devices
  // with equal counts or times stay in that order on every read and across pages.
  if (status === "repeated")
    filtered.sort((a, b) => b.failedDays - a.failedDays || b.failedAttempts - a.failedAttempts);
  // An overdue device always has a last success. Times are compared in whole
  // milliseconds, as they are returned, so equal ones in the reply are ties.
  if (status === "overdue") filtered.sort((a, b) => +a.lastSuccessAt! - +b.lastSuccessAt!);
  const pages = Math.max(1, Math.ceil(filtered.length / 25));
  page = Math.min(page, pages);
  return GetBackupCoverageResponse.parse({
    complete: true,
    asOf,
    days,
    overall,
    groups: [...counters.values()],
    group,
    status,
    page,
    pages,
    total: filtered.length,
    items: filtered.slice((page - 1) * 25, page * 25),
  });
}

// Every device that Coverage would label as waiting or running, in name order,
// with each group it is in. A group here contains the same devices as a run of it.
async function readOpenBackups(tx: Tx) {
  const asOf = await begin(tx);
  const devices = await tx
    .select({ id: routers.id, name: routers.name })
    .from(routers)
    .orderBy(sql`lower(${routers.name})`, routers.id)
    .limit(50001);
  requireComplete(devices.length <= 50000);
  const open = await openBackups(tx);
  const { groupsByDevice } = await inventoryMembership(tx, devices.length, asOf);
  return GetOpenBackupsResponse.parse({
    complete: true,
    items: devices.flatMap((device) => {
      const openBackup = open.get(device.id);
      return openBackup ? [{ ...device, openBackup, groupIds: [...(groupsByDevice.get(device.id) ?? [])] }] : [];
    }),
  });
}

// One read-only snapshot includes group links, live Smart Group facts,
// backup history, the queue and inventory. An error aborts the entire result.
const snapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
export const backupCoverage = (filters: Filters) => db.transaction((tx) => readCoverage(tx, filters), snapshot);
export const openBackupList = () => db.transaction(readOpenBackups, snapshot);
