import { pgTable, serial, integer, jsonb, timestamp, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

// Each launch copies the reviewed revision into a new immutable job snapshot.
// Retirement only removes the definition from future launches.
export const jobTemplatesTable = pgTable(
  "job_templates",
  {
    id: serial("id").primaryKey(),
    createdBy: integer("created_by").notNull(),
    definition: jsonb("definition").notNull(),
    revision: integer("revision").notNull().default(1),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
  },
  (table) => [index("idx_job_templates_owner").on(table.createdBy)],
);
export const insertJobTemplateSchema = createInsertSchema(jobTemplatesTable);
export type JobTemplateRow = typeof jobTemplatesTable.$inferSelect;
