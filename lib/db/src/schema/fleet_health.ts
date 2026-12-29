import {
  pgTable,
  integer,
  serial,
  text,
  jsonb,
  timestamp,
  boolean,
  primaryKey,
  index,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { routersTable } from "./routers";

// A missing row is the safe default: no new monitoring connections.
const device = () =>
  integer("router_id")
    .notNull()
    .references(() => routersTable.id, { onDelete: "cascade" });
const owner = () =>
  integer("user_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" });
const instant = (name: string) => timestamp(name, { withTimezone: true });
export const fleetPreferences = pgTable("fleet_preferences", {
  userId: owner().primaryKey(),
  days: integer("days").notNull(),
  widgets: text("widgets").array().notNull(),
});
export const inboxMarks = pgTable(
  "inbox_marks",
  {
    userId: owner(),
    eventKey: text("event_key").notNull(),
    seen: boolean("seen").notNull(),
    acknowledged: boolean("acknowledged").notNull(),
    // Existing marks remain valid. A snooze always requires an exact event
    // match, even for deliveries grouped under one logical inbox key.
    occurrence: text("occurrence"),
    snoozedUntil: instant("snoozed_until"),
    changedAt: instant("changed_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.eventKey] })],
);
export const healthMonitors = pgTable(
  "health_monitors",
  {
    routerId: device().primaryKey(),
    enabled: boolean("enabled").notNull().default(false),
    intervalMinutes: integer("interval_minutes").notNull(),
    nextAt: instant("next_at").notNull().defaultNow(),
    failures: integer("failures").notNull().default(0),
    version: integer("version").notNull().default(1),
  },
  (t) => [index("idx_monitor_due").on(t.enabled, t.nextAt)],
);
export const healthSamples = pgTable(
  "health_samples",
  {
    id: serial("id").primaryKey(),
    routerId: device(),
    at: instant("at").notNull().defaultNow(),
    status: text("status").notNull(),
    snapshot: jsonb("snapshot"),
  },
  (t) => [index("idx_health_device").on(t.routerId, t.at), index("idx_health_at").on(t.at)],
);
// Store changes, not every five-minute probe. First recorded down time is a lower bound.
export const deviceOutages = pgTable(
  "device_outages",
  {
    id: serial("id").primaryKey(),
    routerId: device(),
    startedAt: instant("started_at").notNull(),
    endedAt: instant("ended_at"),
  },
  (t) => [index("idx_outage_device").on(t.routerId, t.endedAt)],
);
