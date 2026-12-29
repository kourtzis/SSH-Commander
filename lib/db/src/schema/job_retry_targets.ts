import { index, integer, pgTable } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { jobTasksTable } from "./jobs";

// A source task may be retried once. A subsequent failure has a new task ID.
// Deleting the child run must not make its original targets eligible again.
export const jobRetryTargetsTable = pgTable(
  "job_retry_targets",
  {
    sourceTaskId: integer("source_task_id")
      .primaryKey()
      .references(() => jobTasksTable.id, { onDelete: "cascade" }),
    sourceJobId: integer("source_job_id").notNull(),
    retryJobId: integer("retry_job_id").notNull(),
  },
  (table) => [index("idx_retry_source").on(table.sourceJobId), index("idx_retry_child").on(table.retryJobId)],
);
export const insertRetryTargetSchema = createInsertSchema(jobRetryTargetsTable);
export type RetryTarget = typeof jobRetryTargetsTable.$inferSelect;
