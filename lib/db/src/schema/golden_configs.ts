import { pgTable, serial, text, integer, timestamp, boolean, index, uniqueIndex } from "drizzle-orm/pg-core";
import { routerGroupsTable } from "./groups";

// The intended configuration baseline for every router in a group.
// One golden config per group (unique index) — drift is a group-level
// compliance concept, not a per-device one. These are the live projections.
// Archive before changing the projection or removing a group, in the same tx.
export const goldenConfigsTable = pgTable("golden_configs", {
  id: serial("id").primaryKey(),
  revision: integer("revision").notNull().default(1),
  groupId: integer("group_id").notNull().references(() => routerGroupsTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  content: text("content").notNull(), // the baseline RouterOS export
  // Regex strings; matching lines are excluded from comparison on BOTH
  // sides. For volatile lines (clocks, auto-generated comments, serials)
  // that would otherwise flag every device as drifted.
  ignorePatterns: text("ignore_patterns").array().notNull().default([]),
  updatedBy: integer("updated_by"), // audit field, not a FK
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("uq_golden_configs_group_id").on(table.groupId),
]);

// Latest drift verdict per (golden config, router) — upserted on every
// check, so the table stays small: current state, not history. The full
// unified diff is stored only when drifted (NULL when in sync).
export const driftResultsTable = pgTable("drift_results", {
  id: serial("id").primaryKey(),
  goldenConfigId: integer("golden_config_id").notNull().references(() => goldenConfigsTable.id, { onDelete: "cascade" }),
  routerId: integer("router_id").notNull(),  // audit field, not a FK; name/IP snapshotted
  routerName: text("router_name").notNull(),
  routerIp: text("router_ip").notNull(),
  backupId: integer("backup_id"),            // which config_backups row was compared (informational)
  inSync: boolean("in_sync").notNull(),
  addedLines: integer("added_lines").notNull().default(0),   // on device, missing from golden
  removedLines: integer("removed_lines").notNull().default(0), // in golden, missing on device
  diff: text("diff"),
  // Together with the stable result row ID, distinguishes an incident
  // from a recheck of the same diff. Legacy results start at revision 0.
  incidentRevision: integer("incident_revision"),
  // The check that first found this incident. NULL when in sync, or when the
  // incident predates this column. No default and no backfill: never use
  // checked_at as a start.
  incidentStartedAt: timestamp("incident_started_at", { withTimezone: true }),
  // NULL means that the comparison predates provenance tracking. Never
  // infer a version from the baseline's current revision or timestamps.
  baselineRevision: integer("baseline_revision"),
  // Old/new section at the start of each displayed hunk. The patch alone
  // only has three context lines and cannot recover a distant header.
  sectionHints: text("section_hints").array(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("uq_drift_results_golden_router").on(table.goldenConfigId, table.routerId),
  index("idx_drift_results_router_id").on(table.routerId),
]);

export type GoldenConfigRow = typeof goldenConfigsTable.$inferSelect;
export type DriftResultRow = typeof driftResultsTable.$inferSelect;

// Deliberately no FK to live groups/configs. The final revision also records
// retirement metadata, without changing the immutable definition it describes.
export const goldenRevisionsTable = pgTable("golden_revisions", {
  id: serial("id").primaryKey(),
  baselineId: integer("baseline_id").notNull(),
  revision: integer("revision").notNull(),
  name: text("name").notNull(),
  groupId: integer("group_id").notNull(),
  groupName: text("group_name").notNull(),
  authorId: integer("author_id"),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull(),
  reason: text("reason"),
  changes: text("changes").array().notNull(),
  ruleCount: integer("rule_count").notNull(),
  snapshot: text("snapshot"), // encrypted, never serialized
  retiredAt: timestamp("retired_at", { withTimezone: true }),
  retiredBy: integer("retired_by"),
  retirementReason: text("retirement_reason"),
}, t => [uniqueIndex("uq_golden_revision").on(t.baselineId, t.revision)]);

// Same last-verdict-per-device semantics as drift_results, frozen when a
// revision ends. A separate bucket (0) retains unversioned legacy findings.
export const driftEvidenceTable = pgTable("drift_evidence", {
  id: serial("id").primaryKey(),
  baselineId: integer("baseline_id").notNull(),
  bucket: integer("bucket").notNull(),
  routerId: integer("router_id").notNull(),
  result: text("result").notNull(), // encrypted snapshot of the recorded result
}, t => [uniqueIndex("uq_drift_evidence").on(t.baselineId, t.bucket, t.routerId)]);
