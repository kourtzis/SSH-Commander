import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
  index,
  uniqueIndex,
  jsonb,
  boolean,
} from "drizzle-orm/pg-core";
import { routersTable } from "./routers";
const stamp = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();
// Revisions and evidence outlive the corresponding inventory/template rows.
export const runbooks = pgTable(
  "runbook_versions",
  {
    id: serial("id").primaryKey(),
    series: text("series").notNull(),
    revision: integer("revision").notNull(),
    owner: integer("owner").notNull(),
    definition: jsonb("definition").notNull(),
    createdAt: stamp("created_at"),
  },
  (t) => [uniqueIndex("book_revision").on(t.series, t.revision), index("book_owner").on(t.owner, t.id)],
);
export const changes = pgTable(
  "fleet_changes",
  {
    id: serial("id").primaryKey(),
    owner: integer("owner").notNull(),
    bookId: integer("book_id").notNull(),
    sourceId: integer("source_id"),
    state: text("state").notNull(),
    paused: boolean("paused").notNull().default(false),
    due: stamp("due"),
    createdAt: stamp("created_at"),
    updatedAt: stamp("updated_at"),
    jobId: integer("job_id"),
    reviewId: integer("review_id"),
    plan: jsonb("plan").notNull(),
    history: jsonb("history").notNull(),
    snapshots: jsonb("snapshots").notNull(),
    requestKey: text("request_key").notNull(),
  },
  (t) => [
    uniqueIndex("change_request").on(t.owner, t.requestKey),
    uniqueIndex("change_job").on(t.jobId),
    index("change_due").on(t.state, t.due),
  ],
);
// These are explicitly documented links, not inferred physical connectivity.
export const sites = pgTable("device_sites", {
  routerId: integer("router_id")
    .primaryKey()
    .references(() => routersTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
});
export const links = pgTable(
  "device_links",
  {
    id: serial("id").primaryKey(),
    a: integer("a")
      .notNull()
      .references(() => routersTable.id, { onDelete: "cascade" }),
    b: integer("b")
      .notNull()
      .references(() => routersTable.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
  },
  (t) => [uniqueIndex("documented_link").on(t.a, t.b)],
);
