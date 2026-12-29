import express from "express";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { shiftWindow } from "../src/lib/operations/shift-window.js";

vi.mock("../src/lib/operations/worker.js", () => ({ health: { lastSweep: 0, lastError: 0 }, pump: vi.fn() }));
const period = { from: "2025-10-26T02:00", to: "2025-10-26T05:00", zone: "Europe/Athens" };
it("uses elapsed time across clock changes, rejects gaps, overlaps and unbounded ranges", () => {
  const shift = shiftWindow(period)!;
  expect(+shift.to - +shift.from).toBe(4 * 3600000);
  const spring = { from: "2025-03-30T02:00", to: "2025-03-30T05:00", zone: period.zone };
  const short = shiftWindow(spring)!;
  expect(+short.to - +short.from).toBe(2 * 3600000);
  expect(shiftWindow({ ...spring, from: "2025-03-30T03:30" })).toBeUndefined();
  expect(shiftWindow({ ...period, from: "2025-10-26T03:30" })).toBeUndefined();
  expect(shiftWindow({ ...period, to: "2025-10-28T02:00" })).toBeUndefined();
  expect(shiftWindow({ ...period, zone: "UTC", to: "2025-10-28T02:00" })).toBeTruthy();
  for (const patch of [
    { zone: "no/such/zone" },
    { from: "2025-02-30T10:00" },
    { from: period.to },
    { to: "2099-01-01T00:00" },
    { zone: ["UTC"] },
    { q: "anything" },
  ])
    expect(shiftWindow({ ...period, ...patch })).toBeUndefined();
});

it.skipIf(!process.env.HANDOVER_TEST_DB)(
  "reads only redacted administrator data, with exact boundaries, caps and isolated failures",
  async () => {
    const url = new URL(process.env.HANDOVER_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/handover_test" ||
      !/^\/tmp\/handover\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Use a disposable socket-only handover_test database");
    url.searchParams.set("options", "-c timezone=America/New_York");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      workQueue,
      usersTable,
      changes,
      batchJobsTable,
      schedulesTable,
      scheduleOccurrences,
      alertEventsTable,
    } = await import("@workspace/db");
    const { pump } = await import("../src/lib/operations/worker.js");
    const [admin, operator] = await db
      .insert(usersTable)
      .values([
        { username: "lead", passwordHash: "unused", role: "admin" },
        { username: "author", passwordHash: "unused", role: "operator" },
      ])
      .returning();
    let viewer = admin.id,
      token = false;
    const app = express();
    app.use((req, _res, next) => {
      Object.assign(req, { session: { userId: viewer }, apiTokenAuth: token });
      next();
    });
    app.use((await import("../src/routes/operations.js")).default);
    app.use((await import("../src/routes/schedules.js")).default);
    app.use((await import("../src/routes/alerts.js")).default);
    app.use(((e, _req, res, _next) =>
      res.status(e.status ?? 500).json({ error: "unavailable" })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const path = "/operations/handover?" + new URLSearchParams(period);
    const read = async (expected = 200, where = path) => {
      const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${where}`, {
        signal: AbortSignal.timeout(12000),
      });
      expect(r.status).toBe(expected);
      if (expected === 200) expect(r.headers.get("cache-control")).toContain("no-store");
      const text = await r.text();
      expect(text).not.toMatch(/private-lead|192\.0\.2\.|secret-command|<script|sensitive-token/);
      return JSON.parse(text);
    };
    try {
      viewer = operator.id;
      await read(403);
      viewer = admin.id;
      token = true;
      await read(403);
      token = false;
      await read(400, path + "&zone=UTC");
      const empty = await read();
      for (const key of ["schedules", "changes", "deliveries", "queue"])
        expect(empty[key], key).toEqual({ entries: [], total: 0, incomplete: false });
      const privateText = "<script>private-lead 192.0.2.2 secret-command sensitive-token</script>";
      const { from, to } = shiftWindow(period)!;
      const [job] = await db
        .insert(batchJobsTable)
        .values({
          name: privateText,
          createdBy: operator.id,
          scriptCode: privateText,
          status: "completed",
          failedTasks: 1,
        })
        .returning();
      const [s] = await db
        .insert(schedulesTable)
        .values({
          name: privateText,
          type: "daily",
          createdBy: operator.id,
          jobId: job.id,
          createdAt: from,
          recordingSince: from,
        })
        .returning();
      const times = [new Date(+from - 1), from, new Date(+to - 1), to];
      await db.insert(scheduleOccurrences).values(
        times.map((t, i) => ({
          scheduleId: s.id,
          plannedAt: t,
          observedAt: to,
          decision: i === 2 ? "queued" : "window",
          jobId: job.id,
        })),
      );
      const event = {
        ruleName: privateText,
        subject: privateText,
        message: privateText,
        eventType: "job_failed",
        error: privateText,
        createdAt: from,
        status: "failed" as const,
        outcomes: [],
      };
      const events = await db
        .insert(alertEventsTable)
        .values([
          ...times.map((t) => ({ ...event, createdAt: t })),
          { ...event, status: "sent" },
          { ...event, status: "suppressed" },
          { ...event, eventType: "fleet_change" },
          { ...event, status: "partial" },
          { ...event, status: "no_destination" },
          { ...event, outcomes: null },
        ])
        .returning();
      await db.insert(changes).values(
        ["running", "held", "completed", privateText].map((state, i) => ({
          state,
          paused: i === 0,
          due: to,
          requestKey: `item${i}`,
          plan: { privateText },
          history: [privateText],
          snapshots: [],
          bookId: 5,
          owner: operator.id,
        })),
      );
      await db
        .insert(workQueue)
        .values({
          kind: "backup",
          state: "interrupted",
          note: privateText,
          runKey: privateText,
          endpoint: privateText,
          routerId: 1,
        });
      const report = await read();
      expect(report.from).toBe(from.toISOString());
      expect(report.to).toBe(to.toISOString());
      expect(report.schedules).toMatchObject({
        total: 2,
        incomplete: false,
        entries: [{ code: "partial", id: s.id }, { code: "skipped" }],
      });
      expect(report.deliveries).toMatchObject({ total: 5, incomplete: true });
      expect(report.deliveries.entries.map((e: any) => e.code)).toContain("legacy_failed");
      expect(report.changes).toMatchObject({
        total: 3,
        incomplete: true,
        entries: [{ code: "running", paused: true }, { code: "held" }, { code: "unknown" }],
      });
      expect(report.queue).toEqual({
        total: 1,
        incomplete: false,
        entries: [{ code: "verify-device", count: 1 }],
      });
      const alertLink = `/alert-events?event=${events[1].id}`;
      expect((await read(200, alertLink)).items.map((e: any) => e.id)).toEqual([events[1].id]);
      const occurrence = await read(
        200,
        `/schedules/${s.id}/history?planned=${encodeURIComponent(from.toISOString())}`,
      );
      expect(occurrence).toMatchObject({
        total: 1,
        items: [{ plannedAt: from.toISOString(), status: "skipped" }],
      });
      await db.insert(alertEventsTable).values(Array.from({ length: 200 }, () => event));
      await db.update(schedulesTable).set({ recordingSince: null });
      const large = await read();
      expect(large.deliveries).toMatchObject({ total: 205, incomplete: true });
      expect(large.deliveries.entries).toHaveLength(20);
      expect(large.schedules.incomplete).toBe(true);
      // A missing relation poisons the transaction unless isolated by a savepoint.
      await db.execute(sql`alter table alert_events rename to hidden_alert_events`);
      const partial = await read();
      expect(partial.deliveries).toEqual({ entries: [], total: null, incomplete: true });
      expect(partial.schedules.total).toBe(2);
      expect(partial.queue.total).toBe(1);
      expect((await db.select().from(workQueue))[0].state).toBe("interrupted");
      expect(pump).not.toHaveBeenCalled();
      await db.update(usersTable).set({ role: "operator" }).where(eq(usersTable.id, admin.id));
      await read(403);
      await read(403, alertLink);
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  25000,
);
