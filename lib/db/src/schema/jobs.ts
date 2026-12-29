import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
  json, jsonb, uniqueIndex,
  pgEnum,
  boolean,
  index,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

// Job lifecycle: pending → running → completed/failed/cancelled
// "scheduled" is a special status for template jobs used by the scheduler
export const jobStatusEnum = pgEnum("job_status", [
  "pending",
  "running",
  "completed",
  "failed",
  "cancelled",
  "scheduled",
]);

// Per-router task lifecycle: pending → running → success/failed/needs_attention
// "waiting_input"   — interactive mode, a prompt is detected
// "needs_attention" — SSH session itself succeeded (auth ok, prompt returned,
//                     no exec error) but the device output contains failure
//                     signals like "error", "invalid", "% Bad command",
//                     "permission denied", etc. Surfaced to the operator so
//                     a clean exit code doesn't hide a logical problem.
export const taskStatusEnum = pgEnum("task_status", [
  "pending",
  "running",
  "success",
  "failed",
  "waiting_input",
  "needs_attention",
  "skipped",
]);

// A batch job — runs a script across one or more routers.
// Stores the original targeting info (router IDs + group IDs) and Excel variable data.
// The job acts as both an execution record and, when status="scheduled", a reusable template.
export const batchJobsTable = pgTable("batch_jobs", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  scriptCode: text("script_code").notNull(),   // SSH commands to execute (may contain {{TAG}} variables)
  status: jobStatusEnum("status").notNull().default("pending"),
  rollout: jsonb("rollout"),
  launchKey: text("launch_key"),
  targetRouterIds: json("target_router_ids").$type<number[]>().notNull().default([]),  // Directly selected routers
  targetGroupIds: json("target_group_ids").$type<number[]>().notNull().default([]),    // Selected groups (resolved at runtime)
  excelData: json("excel_data").$type<Record<string, string>[]>(),  // Per-router variable rows from CSV/Excel upload
  autoConfirm: boolean("auto_confirm").notNull().default(true),     // If false, prompts pause for user input (interactive mode)
  timeoutSeconds: integer("timeout_seconds").notNull().default(30), // Per-device SSH timeout
  retryCount: integer("retry_count").notNull().default(0),          // Retries on connection failure
  retryBackoffSeconds: integer("retry_backoff_seconds").notNull().default(5),
  totalTasks: integer("total_tasks").notNull().default(0),
  completedTasks: integer("completed_tasks").notNull().default(0),  // Running counters updated as tasks finish
  failedTasks: integer("failed_tasks").notNull().default(0),
  // Audit field — owning user. Intentionally NOT a FK reference: keeping job
  // history when the original creator's user row is deleted is a legitimate
  // audit requirement, and ON DELETE SET NULL would lose attribution. We
  // preserve the historical user id as an opaque integer.
  createdBy: integer("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),       // Set when all tasks finish
}, (table) => [
  uniqueIndex("uq_batch_launch_key").on(table.launchKey),
  index("idx_batch_jobs_status").on(table.status),
  index("idx_batch_jobs_created_by").on(table.createdBy),
  index("idx_batch_jobs_created_at").on(table.createdAt),
]);

// One task per router within a batch job — tracks individual SSH execution results
export const jobTasksTable = pgTable("job_tasks", {
  id: serial("id").primaryKey(),
  // FK to batch_jobs.id with ON DELETE CASCADE. Without this, deleting a job
  // could leave behind orphaned job_tasks rows pointing at a missing parent
  // (every prior code path that deleted a job had to remember to delete
  // tasks first; the FK makes it impossible to forget).
  jobId: integer("job_id").notNull().references(() => batchJobsTable.id, { onDelete: "cascade" }),
  // Audit field — original target router id. Intentionally NOT a FK: deleting
  // a router must not retroactively erase its task history (operators rely
  // on past job output for incident review). routerName + routerIp below
  // are snapshotted at task creation time so the row remains meaningful
  // even after the routers row is gone.
  routerId: integer("router_id").notNull(),
  routerName: text("router_name").notNull(),    // Snapshot at job creation time (so logs remain valid if router is renamed)
  routerIp: text("router_ip").notNull(),        // Snapshot of IP at creation time
  status: taskStatusEnum("status").notNull().default("pending"),
  output: text("output"),                       // Raw SSH session output
  errorMessage: text("error_message"),          // Error description if task failed
  connectionLog: text("connection_log"),        // Timestamped SSH handshake/connection log
  resolvedScript: text("resolved_script"),      // Script after {{TAG}} substitution
  promptText: text("prompt_text"),              // Current interactive prompt text (cleared on resume)
  failureReason: text("failure_reason"),        // For status="needs_attention": which signal word(s) matched + the line containing them
  unreachable: boolean("unreachable"), // null = historical or unclassified; never infer this from CLI output
  attemptCount: integer("attempt_count").notNull().default(0), // How many SSH attempts were made
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
}, (table) => [
  index("idx_job_tasks_job_id").on(table.jobId),
  index("idx_job_tasks_router_id").on(table.routerId),
  index("idx_job_tasks_status").on(table.status),
  index("idx_job_tasks_job_router").on(table.jobId, table.routerId), // Composite for fast task lookup by job+router
]);

export const insertJobSchema = createInsertSchema(batchJobsTable).omit({
  id: true,
  createdAt: true,
  completedAt: true,
  totalTasks: true,
  completedTasks: true,
  failedTasks: true,
  status: true,
});

export type InsertJob = z.infer<typeof insertJobSchema>;
export type BatchJob = typeof batchJobsTable.$inferSelect;
export type JobTask = typeof jobTasksTable.$inferSelect;
