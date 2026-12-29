import { pgTable, serial, text, integer, timestamp, index, uniqueIndex, boolean } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
// No FK cascades: deleting a device or a completed run must never unlock an
// uncertain operation or silently erase its history.
export const workQueue = pgTable(
  "work_queue",
  {
    id: serial("id").primaryKey(),
    kind: text("kind").notNull(),
    runKey: text("run_key").notNull(),
    taskId: integer("task_id"),
    routerId: integer("router_id").notNull(),
    actorId: integer("actor_id"),
    tokenId: integer("token_id"),
    endpoint: text("endpoint").notNull(),
    batch: integer("batch").notNull().default(1),
    prepared: boolean("prepared").notNull().default(false),
    state: text("state").notNull().default("queued"),
    note: text("note").notNull().default(""),
    worker: text("worker"),
    heartbeat: timestamp("heartbeat", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (q) => [
    uniqueIndex("work_once").on(q.kind, q.runKey, q.routerId),
    uniqueIndex("work_exclusive")
      .on(q.routerId)
      .where(sql`${q.state}='active'`),
    index("work_pending").on(q.state, q.id),
    index("work_task").on(q.kind, q.taskId),
    index("work_device").on(q.routerId, q.state),
  ],
);
export const outputArchive = pgTable(
  "output_archive",
  {
    taskId: integer("task_id").primaryKey(),
    jobId: integer("job_id").notNull(),
    output: text("output"),
    connectionLog: text("connection_log"),
    archivedAt: timestamp("archived_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (a) => [index("archive_age").on(a.archivedAt)],
);
