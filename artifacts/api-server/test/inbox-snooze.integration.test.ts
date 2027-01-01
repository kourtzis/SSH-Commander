import { expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";

// No external sends, monitor runs, background workers or network devices.
it.skipIf(!process.env.SNOOZE_TEST_DB)(
  "isolates personal reminders, expires at the server deadline, and never mutes new incidents",
  async () => {
    const url = new URL(process.env.SNOOZE_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/snooze_test" ||
      !/^\/tmp\/snooze\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Expected a disposable snooze_test database");
    url.searchParams.set("options", "-c timezone=Europe/Athens");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable,
      accessRules,
      routersTable,
      deviceReachabilityTable: reach,
      deviceOutages,
      alertEventsTable: alerts,
      batchJobsTable: jobs,
      jobTasksTable: tasks,
      inboxMarks,
      configBackupsTable: backups,
      goldenConfigsTable: goldens,
      driftResultsTable: verdicts,
      driftEvidenceTable: evidence,
      groupRoutersTable: memberships,
      routerGroupsTable: groups,
    } = await import("@workspace/db");
    const { fleetPage } = await import("../src/lib/fleet-insights.js");
    const [a, b, admin] = await db
      .insert(usersTable)
      .values([
        { username: "one", passwordHash: "unused", role: "operator" },
        { username: "two", passwordHash: "unused", role: "operator" },
        { username: "admin", passwordHash: "unused", role: "admin" },
      ])
      .returning();
    let viewer = a.id;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.session = { userId: viewer } as typeof req.session;
      next();
    });
    app.use((await import("../src/routes/index.js")).default);
    app.use(((err, _req, res, _next) =>
      res.status(err.status ?? 500).json({ error: "Not available" })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    async function api(path: string, body?: unknown, status = 200) {
      const res = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/fleet/${path}`,
        body
          ? { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
          : {},
      );
      expect(res.status).toBe(status);
      const data = await res.json();
      if (status !== 200) expect(Object.keys(data)).toEqual(["error"]);
      expect(JSON.stringify(data)).not.toContain("private-message");
      return data;
    }
    const reminder = (row: { key: string; occurrence: string }, minutes = 15) => ({
      viewerId: viewer,
      key: row.key,
      occurrence: row.occurrence,
      minutes,
    });
    try {
      const [device] = await db
        .insert(routersTable)
        .values({ name: "Example", ipAddress: "192.0.2.1", sshUsername: "fixture" })
        .returning();
      const event = {
        subject: "First notice",
        message: "private-message",
        entityKey: `router:${device.id}`,
        eventType: "backup_failed",
        ruleName: "fixture",
        status: "sent" as const,
        createdAt: new Date(),
      };
      await db.insert(alerts).values(event);
      const start = await api("inbox");
      expect(start).toMatchObject({ viewerId: a.id, total: 2, unread: 2, snoozed: 0, nextReturnAt: null });
      const item = (await api("inbox?kind=alerts")).items[0];
      const action = reminder(item);
      for (const minutes of [-1, 1, 0.5, 1500, "60", null]) await api("snooze", { ...action, minutes }, 400);
      await api("snooze", { ...action, until: "2099-01-01" }, 400);
      await api("snooze", { ...action, viewerId: b.id }, 403);
      await api("snooze", { ...action, occurrence: "wrong" }, 404);
      const saved = await api("snooze", action);
      expect(await api("snooze", action)).toEqual(saved);
      const hidden = await api("inbox");
      expect(hidden).toMatchObject({ total: 1, unread: 1, snoozed: 1, nextReturnAt: saved.snoozedUntil });
      expect(Date.parse(saved.snoozedUntil) - Date.parse(start.serverTime)).toBeGreaterThanOrEqual(
        15 * 60000 - 1,
      );
      expect(Date.parse(saved.snoozedUntil) - Date.parse(hidden.serverTime)).toBeLessThanOrEqual(
        15 * 60000 + 1,
      );
      for (const filter of ["all", "open", "unread", "acknowledged"])
        expect((await api(`inbox?filter=${filter}&kind=alerts`)).total).toBe(0);
      const list = await api("inbox?filter=snoozed&kind=alerts");
      expect(list.items[0]).toMatchObject({
        key: item.key,
        seen: false,
        acknowledged: false,
        snoozedUntil: saved.snoozedUntil,
      });
      const deadline = new Date(saved.snoozedUntil);
      // Database timestamps include microseconds; test on both sides of the boundary.
      expect((await fleetPage(a, true, { filter: "snoozed" }, new Date(+deadline - 1))).total).toBe(1);
      expect(await fleetPage(a, true, { filter: "unread" }, new Date(+deadline + 1))).toMatchObject({
        total: 2,
        unread: 2,
        snoozed: 0,
        nextReturnAt: null,
      });
      viewer = b.id;
      expect(await api("inbox")).toMatchObject({ unread: 2, snoozed: 0 });
      await api("snooze", reminder(item, 0), 404);
      viewer = a.id;
      expect(await api("snooze", reminder(item, 0))).toEqual({ snoozedUntil: null });
      expect((await api("inbox?filter=unread")).total).toBe(2);
      const mark = (action: string) =>
        api("receipts", { key: item.key, occurrence: item.occurrence, action });
      await mark("read");
      await api("snooze", reminder(item, 240));
      await api("snooze", reminder(item, 0));
      expect((await api("inbox?kind=alerts")).items[0]).toMatchObject({ seen: true, acknowledged: false });
      await mark("acknowledge");
      await api("snooze", action, 404);
      await mark("reopen");
      await api("snooze", action);
      // Delivery identity controls only snoozing. A new delivery in the
      // same group is active immediately, but retains the group's read state.
      await db.insert(alerts).values({ ...event, subject: "New notice" });
      const replacement = await api("inbox?kind=alerts");
      expect(replacement).toMatchObject({ total: 1, snoozed: 0, unread: 1 });
      expect(replacement.items[0]).toMatchObject({ key: item.key, title: "New notice", seen: true });
      expect(replacement.items[0].occurrence).not.toBe(item.occurrence);
      await api("snooze", action, 404);
      await api("receipts", { key: item.key, occurrence: item.occurrence, action: "acknowledge" }, 404);
      await api("receipts", {
        key: item.key,
        occurrence: replacement.items[0].occurrence,
        action: "acknowledge",
      });
      await db.insert(alerts).values({ ...event, subject: "Repeat notice" });
      const repeated = await api("inbox?kind=alerts&filter=acknowledged");
      expect(repeated).toMatchObject({ total: 1, unread: 1, snoozed: 0 });
      expect(repeated.items[0]).toMatchObject({
        key: item.key,
        title: "Repeat notice",
        seen: true,
        acknowledged: true,
      });
      await api("receipts", { key: item.key, occurrence: repeated.items[0].occurrence, action: "read" });
      expect((await api("inbox?kind=alerts&filter=acknowledged")).total).toBe(1);
      await api("snooze", reminder(repeated.items[0]), 404);
      // An unread group also stays unread after a new occurrence.
      await api("receipts", { key: item.key, action: "unread" });
      await api("snooze", reminder(repeated.items[0]));
      await db.insert(alerts).values(event);
      expect(await api("inbox?kind=alerts&filter=unread")).toMatchObject({ total: 1, unread: 2, snoozed: 0 });

      await db.insert(reach).values({
        routerId: device.id,
        day: event.createdAt.toISOString().slice(0, 10),
        lastCheckedAt: event.createdAt,
        lastReachable: false,
      });
      await db.insert(deviceOutages).values({ routerId: device.id, startedAt: event.createdAt });
      const outage = (await api("inbox?kind=outages")).items[0];
      await api("snooze", reminder(outage, 1440));
      await db.update(reach).set({ lastCheckedAt: new Date() });
      expect((await api("inbox?filter=snoozed&kind=outages")).total).toBe(1);
      expect((await api("issues?kind=outages&days=7")).total).toBe(1);
      await db.update(reach).set({ lastReachable: true });
      await db.update(deviceOutages).set({ endedAt: new Date() });
      expect((await api("inbox?filter=snoozed")).total).toBe(0);
      expect((await fleetPage(a, true, { kind: "outages" }, new Date(+deadline + 86400000))).total).toBe(0);
      await db.update(reach).set({ lastReachable: false });
      await db.insert(deviceOutages).values({ routerId: device.id, startedAt: new Date() });
      expect((await api("inbox?kind=outages")).items[0].key).not.toBe(outage.key);

      const [waiting, failed] = await db
        .insert(jobs)
        .values([
          { createdBy: a.id, name: "Waiting", scriptCode: "fixture", status: "running", totalTasks: 1 },
          {
            createdBy: a.id,
            name: "Failure",
            scriptCode: "fixture",
            status: "failed",
            totalTasks: 1,
            failedTasks: 1,
          },
        ])
        .returning();
      await db.insert(tasks).values({
        jobId: waiting.id,
        routerId: device.id,
        routerName: device.name,
        routerIp: device.ipAddress,
        status: "waiting_input",
      });
      const prompt = (await api("inbox?kind=prompts")).items[0];
      expect(prompt.occurrence).toBeNull();
      await api("snooze", { ...reminder(prompt), occurrence: "forged" }, 404);
      const failure = (await api("inbox?kind=failures")).items[0];
      await api("snooze", reminder(failure, 60));
      viewer = b.id;
      await api("snooze", reminder(failure), 404);
      expect((await api("inbox?filter=snoozed")).total).toBe(0);
      viewer = admin.id;
      await db
        .insert(alerts)
        .values({ ...event, subject: "Change deadline", eventType: "fleet_change", entityKey: "change:9" });
      const deadlineRow = (await api("inbox?kind=alerts")).items.find(
        (row: any) => row.title === "Change deadline",
      );
      expect(deadlineRow.occurrence).toBeNull();
      await api("snooze", { ...reminder(deadlineRow), occurrence: "forged" }, 404);
      viewer = a.id;
      await db.update(jobs).set({ createdBy: b.id }).where(eq(jobs.id, failed.id));
      expect((await api("inbox?filter=snoozed")).total).toBe(0);

      // Exercise the real drift upsert without emitting notifications. A
      // newer capture changes the patch header but not necessarily the diff.
      const alertModule = await import("../src/lib/alerts.js");
      vi.spyOn(alertModule, "emitAlert").mockResolvedValue(undefined);
      const { runDriftCheckForGolden } = await import("../src/lib/drift-check.js");
      const [group] = await db.insert(groups).values({ name: "Branch" }).returning();
      await db.insert(memberships).values({ groupId: group.id, routerId: device.id });
      const [baseline] = await db
        .insert(goldens)
        .values({
          groupId: group.id,
          name: "Standard",
          content: "set name=standard",
        })
        .returning();
      let captureAt = Date.now() - 60000;
      const check = async (content?: string) => {
        if (content)
          await db.insert(backups).values({
            routerId: device.id,
            routerName: device.name,
            routerIp: device.ipAddress,
            content,
            createdAt: new Date((captureAt += 1000)),
          });
        await runDriftCheckForGolden(baseline);
      };
      // The start of the incident, and the latest check that confirmed it.
      const verdict = async () => {
        const [row] = await db.select().from(verdicts).where(eq(verdicts.goldenConfigId, baseline.id));
        return { start: row.incidentStartedAt && +row.incidentStartedAt, checked: +row.checkedAt };
      };
      const firstCheck = Date.now();
      await check("set name=branch");
      const found = await verdict();
      expect(found.start).toBeGreaterThanOrEqual(firstCheck);
      expect(found.start).toBeLessThanOrEqual(found.checked);
      // Simulate an existing installation with a live, unversioned result.
      // Archiving it must not mint a new incident for an unchanged patch.
      await db.update(verdicts).set({baselineRevision:null,sectionHints:null}).where(eq(verdicts.goldenConfigId,baseline.id));
      const drift = (await api("inbox?kind=drift")).items[0];
      await api("receipts", { key: drift.key, occurrence: drift.occurrence, action: "acknowledge" });
      await check();
      expect((await db.select().from(verdicts).where(eq(verdicts.goldenConfigId,baseline.id)))[0].baselineRevision).toBe(1);
      expect((await api("inbox?kind=drift&filter=acknowledged")).items[0]).toMatchObject({
        key: drift.key,
        seen: true,
        acknowledged: true,
        occurrence: drift.occurrence,
      });
      await api("receipts", { key: drift.key, action: "reopen" });
      const driftReminder = await api("snooze", reminder(drift, 240));
      // Neither a recheck nor a newer capture of the same difference moves the start.
      await check("set name=branch");
      const again = await verdict();
      expect(again.start).toBe(found.start);
      expect(again.checked).toBeGreaterThan(found.checked);
      // A difference from before starts were saved stays without one.
      await db.update(verdicts).set({baselineRevision:null,incidentStartedAt:null}).where(eq(verdicts.goldenConfigId,baseline.id));
      await check();
      expect(await db.select().from(evidence).where(eq(evidence.baselineId,baseline.id))).toHaveLength(1);
      await check("set name=branch");
      expect((await api("inbox?kind=drift&filter=snoozed")).items[0]).toMatchObject({
        key: drift.key,
        occurrence: drift.occurrence,
        seen: true,
        ...driftReminder,
      });
      expect((await verdict()).start).toBeNull();
      await check("set name=changed");
      const other = await verdict();
      expect(other.start).toBeGreaterThan(again.checked);
      const changed = (await api("inbox?kind=drift")).items[0];
      expect(changed.occurrence).not.toBe(drift.occurrence);
      expect(changed.seen).toBe(true);
      await api("snooze", reminder(drift), 404);
      await api("snooze", reminder(changed));
      await check(baseline.content);
      expect((await verdict()).start).toBeNull();
      expect((await api("inbox?kind=drift&filter=snoozed")).total).toBe(0);
      expect((await api("inbox?kind=drift")).total).toBe(0);
      await check("set name=changed");
      const recurrence = (await api("inbox?kind=drift")).items[0];
      expect(recurrence.occurrence).not.toBe(changed.occurrence);
      expect(recurrence.snoozedUntil).toBeNull();
      const returned = await verdict();
      expect(returned.start).toBeGreaterThan(other.checked);
      // A new baseline revision is a new incident, so it also has a new start.
      const { propose } = await import("../src/lib/baseline-history.js");
      const edit = { expectedRevision: 1, name: "Renamed", reason: "New name" };
      const { row: revised } = await propose(baseline.id, edit, admin, true);
      await runDriftCheckForGolden(revised!);
      expect((await verdict()).start).toBeGreaterThan(returned.checked);
      expect((await api("inbox?kind=drift")).items[0].occurrence).not.toBe(recurrence.occurrence);
      await db.insert(accessRules).values({ userId: a.id, grants: [] });
      await api("inbox?filter=snoozed", undefined, 403);
      await api("snooze", reminder(replacement.items[0]), 403);
      expect((await db.select().from(inboxMarks)).every((row) => row.userId === a.id)).toBe(true);
    } finally {
      vi.restoreAllMocks();
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  45000,
);
