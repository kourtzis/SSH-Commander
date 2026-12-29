import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
  boolean,
  json,
  pgEnum,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";
import { batchJobsTable } from "./jobs";

export const scheduleTypeEnum = pgEnum("schedule_type", [
  "once",
  "interval",
  "weekly",
  "daily",
  "monthly",
]);

export const schedulesTable = pgTable("schedules", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  // FK to batch_jobs.id with ON DELETE CASCADE — when a template job is
  // deleted, every schedule that referenced it is removed automatically.
  // Previously we did this manually inside DELETE /jobs/:id and the
  // scheduler tick had to defensively disable schedules whose template was
  // missing. The FK makes both unnecessary and removes the race window.
  jobId: integer("job_id").notNull().references(() => batchJobsTable.id, { onDelete: "cascade" }),
  type: scheduleTypeEnum("type").notNull(),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  intervalMinutes: integer("interval_minutes"),
  daysOfWeek: json("days_of_week").$type<number[]>(),
  timeOfDay: text("time_of_day"),
  dayOfMonth: integer("day_of_month"),
  monthlyMode: text("monthly_mode"),
  nthWeek: integer("nth_week"),
  nthWeekday: integer("nth_weekday"),
  nextRunAt: timestamp("next_run_at", { withTimezone: true }),
  lastOutcome: text("last_outcome"),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  // Floor for the current uninterrupted recording period, not a dispatch rule.
  recordingSince: timestamp("recording_since", { withTimezone: true }).defaultNow(),
  enabled: boolean("enabled").notNull().default(true),
  runCount: integer("run_count").notNull().default(0),
  // Audit field — owning user. Same rationale as batch_jobs.created_by:
  // intentionally NOT a FK so user deletion preserves schedule attribution
  // history.
  createdBy: integer("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("idx_schedules_job_id").on(table.jobId),
  index("idx_schedules_next_run_at").on(table.nextRunAt),
  index("idx_schedules_enabled").on(table.enabled),
  index("idx_schedules_created_by").on(table.createdBy),
]);

export type Schedule = typeof schedulesTable.$inferSelect;

// Same identity as the schedule's launch key. Keep the decision even if
// the referenced run is removed; links are authorized again when read.
export const scheduleOccurrences = pgTable("schedule_occurrences", {
  scheduleId: integer("schedule_id").notNull().references(() => schedulesTable.id, { onDelete: "cascade" }),
  plannedAt: timestamp("planned_at", { withTimezone: true }).notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  decision: text("decision").notNull(),
  jobId: integer("job_id"),
  reviewId: integer("review_id"),
  retried: boolean("retried").notNull().default(false),
}, (t) => [primaryKey({ columns: [t.scheduleId, t.plannedAt] })]);
