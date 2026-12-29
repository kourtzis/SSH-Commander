import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { inventoryMembership } from "./inventory-membership.js";
import {
  GetBackupCoverageResponse,
  type BackupCoverageCounts,
  type BackupCoverageDevice,
  type BackupCoveragePage,
} from "@workspace/api-zod";
import { coverageEvidence } from "./backup-freshness.js";
import type { Tx } from "./operations/queue.js";

type Filters = Pick<BackupCoveragePage, "group" | "status" | "page">;
const blank = (): BackupCoverageCounts => ({ total: 0, current: 0, overdue: 0, never: 0, failed: 0 });
function add(counts: BackupCoverageCounts, row: BackupCoverageDevice) {
  counts.total++;
  counts[row.freshness]++;
  if (row.latestFailed) counts.failed++;
}
function requireComplete(ok: boolean) {
  if (!ok) throw Error("Incomplete coverage snapshot");
}

async function readCoverage(tx: Tx, { group, status, page }: Filters) {
  await tx.execute(sql`set local statement_timeout='6s'`);
  // Raw Drizzle execute() leaves timestamptz as text. Normalize the three
  // instants before validating them, even when the database zone isn't UTC.
  const clock = await tx.execute<{ stamp: string }>(sql`select now() stamp`);
  const asOf = new Date(clock.rows[0].stamp);
  requireComplete(Number.isFinite(+asOf));
  type Evidence = Omit<BackupCoverageDevice, "lastSuccessAt" | "attemptAt"> & {
    lastSuccessAt: string | null;
    attemptAt: string | null;
  };
  const { rows } = await tx.execute<Evidence>(sql`${coverageEvidence} limit 50001`);
  requireComplete(rows.length <= 50000);
  const { groupsByDevice, definitions } = await inventoryMembership(tx, rows.length, asOf);
  const counters = new Map(
    definitions.map((g) => [String(g.id), { key: String(g.id), name: g.name, counts: blank() }]),
  );
  counters.set("ungrouped", { key: "ungrouped", name: "Ungrouped", counts: blank() });
  if (group !== "all" && !counters.has(group)) return null;
  const overall = blank();
  const filtered: BackupCoverageDevice[] = [];
  // Each inventory device is visited once; the extra failed count is
  // intentionally independent of the three mutually exclusive age buckets.
  for (const row of rows) {
    const device = {
      ...row,
      lastSuccessAt: row.lastSuccessAt === null ? null : new Date(row.lastSuccessAt),
      attemptAt: row.attemptAt === null ? null : new Date(row.attemptAt),
    };
    for (const at of [device.lastSuccessAt, device.attemptAt]) {
      requireComplete(at === null || (at instanceof Date && Number.isFinite(+at) && at <= asOf));
    }
    add(overall, device);
    const groupIds = groupsByDevice.get(device.id);
    if (groupIds) for (const id of groupIds) add(counters.get(String(id))!.counts, device);
    else add(counters.get("ungrouped")!.counts, device);
    if (group !== "all" && !(group === "ungrouped" ? !groupIds : groupIds?.has(Number(group)))) continue;
    if (status === "all" || (status === "failed" ? device.latestFailed : status === device.freshness))
      filtered.push(device);
  }
  const pages = Math.max(1, Math.ceil(filtered.length / 25));
  page = Math.min(page, pages);
  return GetBackupCoverageResponse.parse({
    complete: true,
    asOf,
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
export function backupCoverage(filters: Filters) {
  // One read-only snapshot includes group links, live Smart Group facts,
  // backup history and inventory. An error aborts the entire result.
  return db.transaction((tx) => readCoverage(tx, filters), {
    isolationLevel: "repeatable read",
    accessMode: "read only",
  });
}
