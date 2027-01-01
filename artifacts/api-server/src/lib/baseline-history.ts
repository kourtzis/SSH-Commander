import {
  db,
  encryptSecret,
  decryptSecret,
  isEncrypted,
  type User,
  type GoldenConfigRow,
  type DriftResultRow,
  goldenConfigsTable as live,
  goldenRevisionsTable as versions,
  routerGroupsTable as groups,
  driftResultsTable as results,
  driftEvidenceTable as archive,
  auditLogTable as audit,
} from "@workspace/db";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod/v4";
import { compare, type createInput, type editInput } from "./baseline-comparison.js";
import { safePatch } from "./drift-display.js";
import { PolicyError } from "./rollout-policy.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Actor = Pick<User, "id" | "username">;
type Version = typeof versions.$inferSelect;
type Draft = z.infer<typeof createInput> | z.infer<typeof editInput>;
const conflict = () => new PolicyError("Baseline changed or retired. Reload before making a new proposal.");
const unavailable = () =>
  new PolicyError("Recorded content unavailable. No current settings were substituted.");

// Only the projection of a recorded result can reach a viewer, never the raw
// patch, internal incident identifier, encrypted data or a backup's contents.
export function publicResult(r: DriftResultRow) {
  return {
    id: r.id,
    goldenConfigId: r.goldenConfigId,
    baselineRevision: r.baselineRevision,
    routerId: r.routerId,
    routerName: r.routerName,
    routerIp: r.routerIp,
    backupId: r.backupId,
    inSync: r.inSync,
    addedLines: r.addedLines,
    removedLines: r.removedLines,
    // Null when no start was saved, which includes history entries from before
    // the column existed. Never use checkedAt instead.
    driftStartedAt: !r.inSync && r.incidentStartedAt ? new Date(r.incidentStartedAt) : null,
    checkedAt: new Date(r.checkedAt),
    diff: safePatch(r.diff, r.sectionHints),
  };
}

function decode(value: string | null) {
  try {
    if (isEncrypted(value)) return JSON.parse(decryptSecret(value)!);
  } catch {
    /* Missing keys and damaged snapshots both mean unavailable. */
  }
  throw unavailable();
}

function definition(row: Version) {
  const data = decode(row.snapshot);
  if (
    data?.id !== row.baselineId ||
    data.revision !== row.revision ||
    typeof data.content !== "string" ||
    !Array.isArray(data.ignorePatterns) ||
    !data.ignorePatterns.every((r: unknown) => typeof r === "string")
  )
    throw unavailable();
  return { name: row.name, groupId: row.groupId, content: data.content, ignorePatterns: data.ignorePatterns };
}

async function record(
  tx: Tx,
  row: GoldenConfigRow,
  groupName: string,
  reason: string | null,
  changes: string[],
) {
  const { id, revision, content, ignorePatterns } = row;
  await tx.insert(versions).values({
    baselineId: id,
    revision,
    groupId: row.groupId,
    groupName,
    name: row.name,
    authorId: row.updatedBy,
    changedAt: row.updatedAt,
    reason,
    changes,
    ruleCount: ignorePatterns.length,
    snapshot: encryptSecret(JSON.stringify({ id, revision, content, ignorePatterns })),
  });
}

// On upgrade only the current definition is known. Materialize it before
// replacing it, not by attributing old results to the first saved revision.
async function preserve(tx: Tx, row: GoldenConfigRow) {
  if (row.revision === 1) {
    const [saved] = await tx
      .select({ id: versions.id })
      .from(versions)
      .where(and(eq(versions.baselineId, row.id), eq(versions.revision, 1)));
    if (!saved) {
      const [group] = await tx.select({ name: groups.name }).from(groups).where(eq(groups.id, row.groupId));
      await record(tx, row, group?.name ?? "Removed group", null, ["Existing definition"]);
    }
  }
  await archiveVerdicts(tx, row.id);
}

// Caller holds the live baseline lock. Use small batches because old patch
// bodies may be large. Retain the latest verdict, not a copy on every poll.
export async function archiveVerdicts(tx: Tx, id: number, legacyOnly = false) {
  let cursor = 0;
  while (true) {
    const batch = await tx
      .select()
      .from(results)
      .where(
        and(
          eq(results.goldenConfigId, id),
          gt(results.id, cursor),
          legacyOnly ? isNull(results.baselineRevision) : undefined,
        ),
      )
      .orderBy(asc(results.id))
      .limit(25);
    if (!batch.length) break;
    const entries = batch.map((r) => ({
      baselineId: id,
      bucket: r.baselineRevision ?? 0,
      routerId: r.routerId,
      result: encryptSecret(JSON.stringify(r))!,
    }));
    // Legacy rows not in the current group may survive multiple checks.
    // Preserve the original unknown snapshot exactly once.
    const unknown = entries.filter((e) => !e.bucket),
      versioned = entries.filter((e) => e.bucket);
    if (unknown.length)
      await tx
        .insert(archive)
        .values(unknown)
        .onConflictDoNothing({
          target: [archive.baselineId, archive.bucket, archive.routerId],
        });
    if (versioned.length) await tx.insert(archive).values(versioned);
    cursor = batch[batch.length - 1].id;
  }
  // A normal check upserts in place so a repeated difference keeps its
  // original incident ID, acknowledgement and snooze after an upgrade.
  if (!legacyOnly) await tx.delete(results).where(eq(results.goldenConfigId, id));
}

async function event(tx: Tx, user: Actor, row: GoldenConfigRow, action: string, changes: string[]) {
  await tx.insert(audit).values({
    action,
    resourceType: "golden_config",
    resourceId: String(row.id),
    userId: user.id,
    username: user.username,
    details: { revision: row.revision, groupId: row.groupId, changes },
  });
}

// Both preview and save resolve the same defaults. Preview never locks,
// archives or persists. Save serializes with retirement and drift publication.
export async function propose(id: number | undefined, draft: Draft, actor: Actor, save: boolean) {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local lock_timeout='5s'`);
      let old: GoldenConfigRow | null = null;
      if (id) {
        const q = tx.select().from(live).where(eq(live.id, id));
        [old] = await (save ? q.for("update") : q);
        if (!old || !("expectedRevision" in draft) || old.revision !== draft.expectedRevision)
          throw conflict();
      }
      const groupId = draft.groupId ?? old?.groupId;
      if (!groupId) throw new PolicyError("Select a group.", 400);
      const groupQuery = tx.select({ name: groups.name }).from(groups).where(eq(groups.id, groupId));
      const [group] = await (save ? groupQuery.for("key share") : groupQuery);
      if (!group) throw new PolicyError("Target group no longer exists.", 404);
      const [existing] = await tx.select({ id: live.id }).from(live).where(eq(live.groupId, groupId));
      if (existing && existing.id !== id) throw new PolicyError("That group already has a baseline.");
      const next = {
        name: draft.name ?? old!.name,
        groupId,
        content: draft.content ?? old!.content,
        ignorePatterns: draft.ignorePatterns ?? old?.ignorePatterns ?? [],
        updatedBy: actor.id,
        revision: (old?.revision ?? 0) + 1,
      };
      const preview = compare(old, next, old?.revision ?? 0, next.revision);
      if (!preview.changes.length) throw new PolicyError("Make a change before previewing.", 400);
      if (!save) return { preview };
      if (old) await preserve(tx, old);
      const [row] = old
        ? await tx
            .update(live)
            .set({ ...next, updatedAt: sql`clock_timestamp()` })
            .where(and(eq(live.id, old.id), eq(live.revision, old.revision)))
            .returning()
        : await tx.insert(live).values(next).returning();
      if (!row) throw conflict();
      await record(tx, row, group.name, draft.reason, preview.changes);
      await event(tx, actor, row, old ? "golden.update" : "golden.create", preview.changes);
      return { preview, row, groupName: group.name };
    },
    save ? undefined : { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

async function retireLocked(tx: Tx, row: GoldenConfigRow, actor: Actor, reason: string) {
  await preserve(tx, row);
  const [saved] = await tx
    .update(versions)
    .set({ retiredAt: sql`clock_timestamp()`, retiredBy: actor.id, retirementReason: reason })
    .where(
      and(eq(versions.baselineId, row.id), eq(versions.revision, row.revision), isNull(versions.retiredAt)),
    )
    .returning({ id: versions.id });
  if (!saved) throw conflict();
  await tx.delete(live).where(eq(live.id, row.id));
  await event(tx, actor, row, "golden.retire", ["Retired"]);
}

export async function retire(id: number, revision: number, actor: Actor, reason: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(live).where(eq(live.id, id)).for("update");
    if (!row || row.revision !== revision) throw conflict();
    await retireLocked(tx, row, actor, reason);
  });
}

// Lock the group before checking ownership. A concurrent create/move to this
// group must not slip into the gap before the group's ON DELETE CASCADE.
export async function retireForGroup(tx: Tx, groupId: number, actor: Actor) {
  await tx.select({ id: groups.id }).from(groups).where(eq(groups.id, groupId)).for("update");
  const [row] = await tx.select().from(live).where(eq(live.groupId, groupId)).for("update");
  if (row) await retireLocked(tx, row, actor, "Target group removed");
}

export async function history(id: number | undefined, page: number) {
  // Include untouched upgraded baselines without a write-on-read. The first
  // edit archives this exact definition, with no fabricated change reason.
  const { rows } = await db.execute(sql`
    with history as (
      select baseline_id,revision,name,group_id,group_name,author_id,changed_at,reason,changes,rule_count,
        retired_at,retired_by,retirement_reason from golden_revisions ${id ? sql`where baseline_id=${id}` : sql``}
      union all
      select g.id,1,g.name,g.group_id,t.name,g.updated_by,g.updated_at,null,array['Existing definition'],
        cardinality(g.ignore_patterns),null,null,null from golden_configs g join router_groups t on t.id=g.group_id
      where g.revision=1 ${id ? sql`and g.id=${id}` : sql``}
        and not exists(select 1 from golden_revisions v where v.baseline_id=g.id and v.revision=1)
    )
    select baseline_id as "baselineId",revision,name,group_id as "groupId",group_name as "groupName",
      author_id as "authorId",changed_at as "changedAt",reason,changes,rule_count as "ruleCount",
      retired_at as "retiredAt",retired_by as "retiredBy",retirement_reason as "retirementReason",
      revision=1 and (exists(select 1 from drift_evidence e where e.baseline_id=h.baseline_id and e.bucket=0)
        or exists(select 1 from drift_results d where d.golden_config_id=h.baseline_id and d.baseline_revision is null)) as "hasUnknown"
    from history h order by coalesce(retired_at,changed_at) desc, baseline_id desc, revision desc
    limit 21 offset ${(page - 1) * 20}`);
  return {
    items: rows.slice(0, 20).map((r) => ({
      ...r,
      changedAt: new Date(String(r.changedAt)),
      retiredAt: r.retiredAt ? new Date(String(r.retiredAt)) : null,
    })),
    hasMore: rows.length > 20,
  };
}

export async function compareRevisions(id: number, from: number, to: number) {
  if (from === to) throw new PolicyError("Choose two different revisions.", 400);
  const rows = await db
    .select()
    .from(versions)
    .where(and(eq(versions.baselineId, id), inArray(versions.revision, [from, to])));
  const a = rows.find((v) => v.revision === from),
    b = rows.find((v) => v.revision === to);
  if (!a || !b) throw new PolicyError("Revision unavailable.", 404);
  return compare(definition(a), definition(b), from, to);
}

export async function evidence(id: number, revision: number, page: number) {
  return db.transaction(
    async (tx) => {
      const offset = (page - 1) * 25;
      const [frozen] = await tx
        .select({ id: archive.id })
        .from(archive)
        .where(and(eq(archive.baselineId, id), eq(archive.bucket, revision)))
        .limit(1);
      const records: DriftResultRow[] = frozen
        ? (
            await tx
              .select()
              .from(archive)
              .where(and(eq(archive.baselineId, id), eq(archive.bucket, revision)))
              .orderBy(archive.routerId)
              .limit(26)
              .offset(offset)
          ).map((item) => {
            const r = decode(item.result);
            if (
              r?.goldenConfigId !== id ||
              (r.baselineRevision ?? 0) !== revision ||
              r.routerId !== item.routerId
            )
              throw unavailable();
            return r;
          })
        : await tx
            .select()
            .from(results)
            .where(
              and(
                eq(results.goldenConfigId, id),
                revision ? eq(results.baselineRevision, revision) : isNull(results.baselineRevision),
              ),
            )
            .orderBy(results.routerId)
            .limit(26)
            .offset(offset);
      return { items: records.slice(0, 25).map(publicResult), hasMore: records.length > 25 };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
