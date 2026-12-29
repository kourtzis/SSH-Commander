// No row = existing role behaviour. An empty grant list explicitly denies all
// fleet operations, even if the last referenced group was removed.
import { pgTable, serial, integer, jsonb, text, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { usersTable } from "./users";
const stamp = (s: string) => timestamp(s, { withTimezone: true });
export const accessRules = pgTable("access_rules", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  grants: jsonb("grants").notNull(),
  changedAt: stamp("changed_at").defaultNow().notNull(),
});
// Commands stay in the existing job records. Only their immutable digest,
// target IDs, review window and decision metadata live in the inbox.
export const changeReviews = pgTable(
  "change_reviews",
  {
    id: serial("id").primaryKey(),
    requester: integer("requester").notNull(),
    kind: text("kind").notNull(),
    jobId: integer("job_id"),
    upgradeId: integer("upgrade_id"),
    scope: jsonb("scope").notNull(),
    digest: text("digest").notNull(),
    state: text("state").notNull(),
    reviewer: integer("reviewer"),
    reason: text("reason"),
    createdAt: stamp("created_at").notNull().defaultNow(),
    expiresAt: stamp("expires_at").notNull(),
    decidedAt: stamp("decided_at"),
    releasedAt: stamp("released_at"),
  },
  (t) => [uniqueIndex("review_job").on(t.jobId), index("review_state").on(t.state, t.expiresAt)],
);
// A policy stays available for audit after the baseline is retired.
export const compliancePolicies = pgTable("compliance_policies", {
  id: serial("id").primaryKey(),
  revision: integer("revision").notNull().default(1),
  definition: jsonb("definition").notNull(),
  author: integer("author").notNull(),
  retiredAt: stamp("retired_at"),
  updatedAt: stamp("updated_at").notNull().defaultNow(),
});
export const policyChecks = pgTable(
  "policy_checks",
  {
    id: serial("id").primaryKey(),
    policyId: integer("policy_id")
      .notNull()
      .references(() => compliancePolicies.id),
    revision: integer("revision").notNull(),
    routerId: integer("router_id").notNull(),
    backupId: integer("backup_id"),
    status: text("status").notNull(),
    evidence: text("evidence").notNull(),
    validUntil: stamp("valid_until"),
    checkedAt: stamp("checked_at").notNull().defaultNow(),
  },
  (t) => [index("policy_device_history").on(t.policyId, t.routerId, t.id)],
);
