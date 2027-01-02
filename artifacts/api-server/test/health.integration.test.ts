import { it, expect, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { EventEmitter } from "node:events";
import express from "express";
import type { AddressInfo } from "node:net";
const connect = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/ssh.js", () => ({ connectSSH: connect }));
vi.mock("../src/lib/effective-creds.js", () => ({
  resolveEffectiveCreds: async () => ({ username: "fixture", password: "unused" }),
}));
// Disposable database with synthetic devices only. No SSH, delivery or probes.
it.skipIf(!process.env.HEALTH_TEST_DB)(
  "uses authorized counts, bounded drill-downs, inbox receipts and an opt-in collector",
  async () => {
    const url = new URL(process.env.HEALTH_TEST_DB!);
    if (
      url.pathname !== "/health_test" ||
      url.hostname !== "localhost" ||
      !url.searchParams.get("host")?.startsWith("/tmp/")
    )
      throw Error("Expected temporary health_test database");
    // Session time must not move the first UTC day in a dashboard window.
    url.searchParams.set("options", "-c timezone=Europe/Athens");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      routersTable: routers,
      usersTable,
      healthMonitors: monitors,
      healthSamples: samples,
      batchJobsTable: jobs,
      jobTasksTable: tasks,
      deviceReachabilityTable: reach,
      alertEventsTable: alerts,
      configBackupsTable: backups,
      upgradeRunsTable: runs,
      upgradeTasksTable: updates,
      goldenConfigsTable: gold,
      driftResultsTable: drift,
      routerGroupsTable: groups,
      groupRoutersTable: links,
      groupSubgroupsTable: subgroups,
    } = await import("@workspace/db");
    const { summary, receipt, savePreferences, fleetPage, kinds } =
      await import("../src/lib/fleet-insights.js");
    const { monitorTick, deviceHealth } = await import("../src/lib/health-monitor.js");
    await db.execute(
      sql`update health_monitors set enabled=false where router_id in (select id from routers where name like 'health-fixture-%')`,
    );
    const prefix = `health-fixture-${Date.now()}`;
    const [a, b, admin] = await db
      .insert(usersTable)
      .values(
        ["a", "b", "admin"].map((name) => ({
          username: prefix + name,
          role: name === "admin" ? ("admin" as const) : ("operator" as const),
          passwordHash: "unused",
        })),
      )
      .returning();
    const app = express();
    app.use(express.json());
    let actor = a.id;
    app.use((req, _res, next) => {
      req.session = { userId: actor } as typeof req.session;
      next();
    });
    app.use((await import("../src/routes/fleet.js")).default);
    app.use(((err, _req, res, _next) =>
      res.status(err.status ?? 500).json({ error: err.message })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const api = (path: string, body?: unknown) =>
      fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/fleet/${path}`,
        body
          ? { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
          : {},
      );
    try {
      const [offline, other, live] = await db
        .insert(routers)
        .values(
          ["MikroTik", "other", "MikroTik"].map((vendor, i) => ({
            name: prefix + i,
            vendor,
            ipAddress: `192.0.2.${i + 1}`,
            sshUsername: "fixture",
            osVersion: i === 2 ? "RouterOS 7" : null,
          })),
        )
        .returning();
      const now = new Date(),
        older = new Date(+now - 10 * 86400000);
      const job = (createdBy: number, name: string) => ({
        createdBy,
        name,
        scriptCode: "fixture",
        status: "failed" as const,
        failedTasks: 1,
        totalTasks: 1,
        completedAt: now,
      });
      const [mine, theirs, waiting] = await db
        .insert(jobs)
        .values([
          job(a.id, "visible"),
          job(b.id, "private"),
          { ...job(a.id, "waiting"), status: "running", completedAt: null },
          { ...job(a.id, "old"), completedAt: older },
        ])
        .returning();
      const target = { routerId: offline.id, routerName: offline.name, routerIp: offline.ipAddress };
      await db.insert(tasks).values([
        { jobId: waiting.id, ...target, status: "waiting_input", promptText: "hidden" },
        { jobId: mine.id, ...target, status: "failed", completedAt: now },
      ]);
      await db.insert(reach).values({
        ...{
          routerId: offline.id,
          day: now.toISOString().slice(0, 10),
          lastCheckedAt: now,
          lastReachable: false,
          totalChecks: 2,
          successCount: 1,
        },
      });
      await db.insert(backups).values({ ...target, kind: "manual", createdAt: older, lastSeenAt: now });
      const [group] = await db.insert(groups).values({ name: prefix }).returning();
      const [baseline] = await db
        .insert(gold)
        .values({ name: prefix, groupId: group.id, content: "" })
        .returning();
      await db.insert(links).values({ groupId: group.id, routerId: offline.id });
      await db.insert(drift).values({ ...target, goldenConfigId: baseline.id, inSync: false });
      const [run] = await db.insert(runs).values({ name: prefix }).returning();
      await db.insert(updates).values({ ...target, runId: run.id });
      const alert = {
        ruleName: "fixture",
        eventType: "job_failed",
        subject: "visible",
        message: "not in feed",
        entityKey: `job:${mine.id}`,
        status: "sent" as const,
      };
      await db
        .insert(alerts)
        .values([
          alert,
          alert,
          { ...alert, entityKey: `job:${theirs.id}`, subject: "private" },
          ...Array(2).fill({ ...alert, eventType: "job_completed", subject: "duplicate" }),
        ]);
      const { recordOutages } = await import("../src/lib/reachability-loop.js");
      await recordOutages([{ id: offline.id, ok: false, checkedAt: older }]);
      await recordOutages([{ id: offline.id, ok: false, checkedAt: now }]);
      expect((await deviceHealth(offline.id))?.outages).toEqual([{ startedAt: older.toISOString() }]);
      await recordOutages([{ id: offline.id, ok: true, checkedAt: now }]);
      expect((await deviceHealth(offline.id))?.outages[0].endedAt).toBe(now.toISOString());
      const firstUtcDay = new Date(now);
      firstUtcDay.setUTCHours(0, 0, 0, 0);
      firstUtcDay.setUTCDate(firstUtcDay.getUTCDate() - 6);
      await db.insert(jobs).values([
        { ...job(b.id, "before UTC cutoff"), completedAt: new Date(+firstUtcDay - 1) },
        { ...job(b.id, "at UTC cutoff"), completedAt: firstUtcDay },
      ]);
      const boundary = await summary(b);
      expect(boundary.trend[0].finished).toBe(1);
      expect(boundary.counts.failures).toBe(2);
      const s = await summary(a);
      expect(s.trend).toHaveLength(7);
      expect(s.trend.at(-1)?.finished).toBe(1);
      expect(s.protectedDevices).toBeGreaterThan(0);
      for (const kind of kinds) {
        const page = await fleetPage(a, false, { kind, days: 7 });
        expect(page.total).toBe(s.counts[kind]);
        expect(page.total).toBeGreaterThan(0);
        expect(page.items.every((i) => i.href.startsWith("/"))).toBe(true);
      }
      expect(s.counts.failures).toBe(1);
      expect((await summary(admin)).counts.failures).toBeGreaterThan(1);
      await savePreferences(a, { days: 14, widgets: ["trends"] });
      expect((await summary(a)).counts.failures).toBe(2);
      expect((await summary(b)).preferences.days).toBe(7);
      const page = await fleetPage(a, true, { kind: "alerts" });
      expect(page.items.filter((x) => x.title === "duplicate")).toHaveLength(1);
      expect(JSON.stringify(page)).not.toContain("private");
      const key = `failed:${mine.id}`;
      expect(await receipt(b, { key, action: "read" })).toBe(false);
      expect(await receipt(a, { key, action: "acknowledge" })).toBe(true);
      expect(await receipt(a, { key, action: "acknowledge" })).toBe(true);
      expect((await fleetPage(a, true, { filter: "acknowledged" })).total).toBe(1);
      expect((await fleetPage(admin, true, { filter: "acknowledged" })).total).toBe(0);
      const firstPage = await api("issues?kind=failures&days=7");
      expect(firstPage.status).toBe(200);
      expect(firstPage.headers.get("ratelimit-remaining")).toBe("119");
      expect((await api("issues?kind=failures&days=90")).status).toBe(400);
      const settings = { enabled: true, intervalMinutes: 5 };
      expect((await api(`devices/${live.id}`, settings)).status).toBe(403);
      actor = admin.id;
      const asAdmin = await api(`devices/${other.id}`, settings);
      expect(asAdmin.status).toBe(400);
      expect(asAdmin.headers.get("ratelimit-remaining")).toBe("119");
      expect((await api(`devices/${offline.id}`, settings)).status).toBe(200);
      expect((await api(`devices/${live.id}`, settings)).status).toBe(200);
      let concurrent = 0,
        max = 0;
      connect.mockImplementation(async () => {
        max = Math.max(max, ++concurrent);
        await new Promise((r) => setTimeout(r, 4));
        concurrent--;
        const client = Object.assign(new EventEmitter(), {
          end() {},
          exec(_s: string, cb: Function) {
            const stream = Object.assign(new EventEmitter(), { stderr: { resume() {} } });
            cb(null, stream);
            stream.emit("data", Buffer.from("MM:cpu=0"));
            stream.emit("close");
          },
        });
        return client;
      });
      await monitorTick();
      expect((await deviceHealth(offline.id))?.status).toBe("offline");
      expect((await deviceHealth(live.id))?.status).toBe("partial");
      expect(connect).toHaveBeenCalledTimes(1);
      await db.update(samples).set({ at: older }).where(eq(samples.routerId, live.id));
      const asked = Date.now();
      const reading = await deviceHealth(live.id);
      expect(reading?.stale).toBe(true);
      expect(Date.parse(reading!.serverTime!)).toBeGreaterThanOrEqual(asked);
      expect(Date.parse(reading!.serverTime!)).toBeLessThanOrEqual(Date.now());
      await db.execute(
        sql`with fleet as (insert into routers(name,ip_address,ssh_username,vendor) select ${prefix}::text||'-device-'||i,'192.0.2.7','fixture','MikroTik' from generate_series(1,1500) i returning id) insert into health_monitors(router_id,enabled,interval_minutes) select id,true,5 from fleet`,
      );
      await Promise.all([monitorTick(), monitorTick()]);
      expect(max).toBeLessThanOrEqual(3);
      expect(connect).toHaveBeenCalledTimes(13);
      const large = await fleetPage(a, false, { kind: "backups" });
      expect(large.total).toBeGreaterThan(1500);
      expect(large.items).toHaveLength(25);
      // The newest saved check, on the dashboard and the Outages page alike. Undefined
      // means that the field is left out, null that no check was ever saved.
      const expectLastCheck = async (at: Date | null | undefined) => {
        for (const user of [a, admin]) {
          actor = user.id;
          for (const path of ["summary", "issues?kind=outages&days=7", "issues?kind=outages&days=7&offset=25"]) {
            const asked = Date.now();
            const { lastCheckAt, serverTime } = (await (await api(path)).json()) as {
              lastCheckAt?: string | null;
              serverTime: string;
            };
            // The time of this reply, so a browser with a wrong clock can tell the age.
            expect(serverTime, path).toMatch(/^\d{4}-\d\d-\d\dT.+Z$/);
            expect(Date.parse(serverTime), path).toBeGreaterThanOrEqual(asked);
            expect(Date.parse(serverTime), path).toBeLessThanOrEqual(Date.now());
            expect(lastCheckAt && new Date(lastCheckAt), path).toEqual(at);
            // Every browser can read this form. PostgreSQL's own text form is not ISO.
            if (at) expect(lastCheckAt).toMatch(/^\d{4}-\d\d-\d\dT/);
          }
        }
      };
      await expectLastCheck(now);
      // Overdue backups: the longest wait first, before paging. Names and IDs run
      // against the times, and every device is saved in the opposite order.
      await db.execute(sql`delete from routers`);
      await expectLastCheck(undefined);
      const day = 86400000;
      const add = async (names: string[], createdAt: Date) =>
        (
          await db
            .insert(routers)
            .values(names.map((name) => ({ name, ipAddress: "192.0.2.9", sshUsername: "fixture", createdAt })))
            .returning()
        ).reverse();
      const numbered = (word: string, n: number) =>
        Array.from({ length: n }, (_, i) => `${word} ${String(n - i).padStart(2, "0")}`);
      // Added before every capture, and after every capture. Neither is a backup.
      const early = await add(numbered("Never A", 15), new Date(+now - 900 * day));
      const recent = await add(numbered("Never B", 15), now);
      await expectLastCheck(null);
      // A daily row from before check times were saved does not say when it was.
      await db.insert(reach).values({ routerId: early[0].id, day: "2026-01-01", totalChecks: 3, successCount: 3 });
      await expectLastCheck(null);
      const [z, y] = await add(["y", "z"], now);
      const tied = await add(numbered("Tied", 26), now);
      // Only the ID separates two names that differ by letter case.
      const [lower, upper] = await add(["TIED 30", "tied 30"], now);
      const captured = new Date(+now - 3 * day);
      const save = (device: typeof z, at: Date) => ({
        routerId: device.id,
        routerName: device.name,
        routerIp: device.ipAddress,
        createdAt: at,
      });
      await db.insert(backups).values([
        ...[...tied, upper, lower].map((device) => save(device, captured)).reverse(),
        save(y, new Date(+captured - 1)),
        save(z, new Date(+now - 90 * day)),
        // A failed attempt is not a backup, however recent it is.
        { ...save(early[0], now), status: "failed" },
      ]);
      const late = [z, y, ...tied, upper, lower];
      const expected = [...late, ...early, ...recent];
      const read = async (offset: number) =>
        (await (await api(`issues?kind=backups&days=7&offset=${offset}`)).json()) as Awaited<
          ReturnType<typeof fleetPage>
        >;
      // The first page ends inside the tie, the second holds both parts and the
      // third only devices that were never backed up. Every account sees the same.
      for (const user of [a, admin]) {
        actor = user.id;
        const pages = [await read(0), await read(25), await read(50), await read(75)];
        expect(pages.map((p) => [p.items.length, p.total])).toEqual([25, 25, 10, 0].map((n) => [n, 60]));
        const rows = pages.flatMap((p) => p.items);
        expect(rows.map((i) => i.href)).toEqual(expected.map((r) => `/backups?device=${r.id}`));
        expect(rows.map((i) => i.neverBackedUp)).toEqual(expected.map((_, i) => i >= late.length));
        expect(rows[late.length]).toMatchObject({ title: "Never A 01", detail: "No successful backup · added" });
        expect(new Date(rows[late.length].at)).toEqual(early[0].createdAt);
        expect((await summary(user)).counts.backups).toBe(60);
      }
      // The inbox and every other kind are still newest first, without the mark.
      const inbox = await fleetPage(admin, true, { kind: "backups" });
      expect(inbox.total).toBe(60);
      expect(new Set(inbox.items.slice(0, 15).map((i) => i.title))).toEqual(new Set(recent.map((r) => r.name)));
      expect(new Set(inbox.items.slice(15).map((i) => +new Date(i.at)))).toEqual(new Set([+captured]));
      const failures = await fleetPage(admin, false, { kind: "failures", days: 30 });
      expect(failures.total).toBeGreaterThan(3);
      for (const { items } of [inbox, failures]) {
        const times = items.map((i) => +new Date(i.at));
        expect(times).toEqual([...times].sort((x, y) => y - x));
        expect(items.every((i) => !("neverBackedUp" in i || "outageStartedAt" in i || "driftStartedAt" in i))).toBe(
          true,
        );
      }
      // Outages: the longest one first, before paging. Names, IDs and the latest
      // checks all run against the saved starts.
      await db.execute(sql`delete from routers`);
      const noStart = await add(numbered("No start", 28), now);
      const [oldest, second] = await add(["y", "z"], now);
      const sameStart = await add(numbered("Same", 26), now);
      const [lowerCase, upperCase] = await add(["SAME 30", "same 30"], now);
      const [recovered] = await add(["Recovered"], now);
      const began = new Date(+now - 3 * day);
      const down = (device: typeof z, checkedAt: Date, ok = false) => ({ id: device.id, ok, checkedAt });
      // Closed outages, one of them on a device that has no open one. None is a start.
      const closed = [second, noStart[0], recovered];
      await recordOutages(closed.map((device) => down(device, new Date(+now - 200 * day))));
      await recordOutages(closed.map((device) => down(device, new Date(+now - 199 * day), true)));
      await recordOutages([
        ...[...sameStart, upperCase, lowerCase].map((device) => down(device, began)).reverse(),
        down(second, new Date(+began - 1)),
        down(oldest, new Date(+now - 90 * day)),
      ]);
      // A later failed check must not move the start.
      await recordOutages([down(oldest, now)]);
      const started = [oldest, second, ...sameStart, upperCase, lowerCase];
      const offlineNow = [...started, ...noStart];
      const starts = [new Date(+now - 90 * day), new Date(+began - 1), ...Array(28).fill(began)];
      const checked = offlineNow.map((_, i) => new Date(+now - (offlineNow.length - i) * 1000));
      await db.insert(reach).values(
        [...offlineNow, recovered].map((device, i) => ({
          routerId: device.id,
          day: now.toISOString().slice(0, 10),
          lastCheckedAt: checked[i] ?? now,
          lastReachable: device === recovered,
        })),
      );
      // The first page ends inside the tie, the second holds both parts and the
      // third only devices without a recorded start. Every account sees the same.
      for (const user of [a, admin]) {
        actor = user.id;
        const pages = [];
        for (const offset of [0, 25, 50, 75]) {
          const res = await api(`issues?kind=outages&days=7&offset=${offset}`);
          pages.push((await res.json()) as Awaited<ReturnType<typeof fleetPage>>);
        }
        expect(pages.map((p) => [p.items.length, p.total])).toEqual([25, 25, 8, 0].map((n) => [n, 58]));
        const rows = pages.flatMap((p) => p.items);
        expect(rows.map((i) => i.href)).toEqual(offlineNow.map((r) => `/routers/${r.id}`));
        expect(rows.map((i) => i.outageStartedAt && new Date(i.outageStartedAt))).toEqual(
          offlineNow.map((_, i) => starts[i] ?? null),
        );
        expect(rows.map((i) => new Date(i.at))).toEqual(checked);
        expect(rows.every((i) => i.detail === "Last check unreachable: 192.0.2.9")).toBe(true);
        expect((await summary(user)).counts.outages).toBe(58);
      }
      // The newest check counts although its device answered and is not in the list.
      await expectLastCheck(now);
      await db.delete(reach).where(eq(reach.routerId, recovered.id));
      await expectLastCheck(checked.at(-1)!);
      for (const other of [
        await fleetPage(a, true, { kind: "outages" }),
        await fleetPage(a, false, { kind: "backups" }),
      ])
        expect(other).not.toHaveProperty("lastCheckAt");
      // The inbox keeps the latest check first and is not told the start.
      const outageInbox = await fleetPage(admin, true, { kind: "outages" });
      expect(outageInbox.total).toBe(58);
      expect(outageInbox.items.map((i) => i.href)).toEqual(
        offlineNow.slice(-25).reverse().map((r) => `/routers/${r.id}`),
      );
      expect(outageInbox.items.every((i) => i.key.endsWith(":initial") && !("outageStartedAt" in i))).toBe(true);
      // Configuration drift: the difference that was found first, before paging.
      // Names, IDs and the latest checks all run against the saved starts.
      await db.delete(drift);
      const [group2] = await db.insert(groups).values({ name: `${prefix}-2` }).returning();
      const [baseline2] = await db
        .insert(gold)
        .values({ name: `${prefix}-2`, groupId: group2.id, content: "set name=standard" })
        .returning();
      // One device differs from both baselines. Only the baseline ID separates those.
      const longest = [new Date(+now - 90 * day), new Date(+began - 1)];
      const differs = [
        ...[oldest, second].map((device, i) => ({ device, start: longest[i] as Date | null })),
        ...[...sameStart, upperCase, lowerCase].map((device) => ({ device, start: began })),
        ...noStart.map((device) => ({ device, start: null })),
      ].flatMap(({ device, start }) =>
        (device === sameStart[0] ? [baseline, baseline2] : [baseline]).map((base) => ({
          goldenConfigId: base.id,
          routerId: device.id,
          routerName: device.name,
          routerIp: device.ipAddress,
          inSync: false,
          incidentStartedAt: start as Date | null,
        })),
      );
      await db
        .insert(links)
        .values([
          ...[...offlineNow, recovered].map((r) => ({ groupId: group.id, routerId: r.id })),
          { groupId: group2.id, routerId: sameStart[0].id },
        ]);
      const seenAt = differs.map((_, i) => new Date(+now - (differs.length - i) * 1000));
      await db.insert(drift).values([
        ...differs.map((row, i) => ({ ...row, checkedAt: seenAt[i] })).reverse(),
        { ...differs[0], routerId: recovered.id, routerName: recovered.name, inSync: true },
      ]);
      const issueKey = (row: { goldenConfigId: number; routerId: number }) =>
        `drift:${row.goldenConfigId}:${row.routerId}`;
      const readDrift = async (offset: number) =>
        (await (await api(`issues?kind=drift&days=7&offset=${offset}`)).json()) as Awaited<
          ReturnType<typeof fleetPage>
        >;
      for (const user of [a, admin]) {
        actor = user.id;
        const pages = [await readDrift(0), await readDrift(25), await readDrift(50), await readDrift(75)];
        expect(pages.map((p) => [p.items.length, p.total])).toEqual([25, 25, 9, 0].map((n) => [n, 59]));
        const rows = pages.flatMap((p) => p.items);
        expect(rows.map((i) => i.key)).toEqual(differs.map(issueKey));
        // A difference without a saved start says so and never borrows the check time.
        expect(rows.map((i) => i.driftStartedAt && new Date(i.driftStartedAt))).toEqual(
          differs.map((row) => row.incidentStartedAt),
        );
        expect(rows.map((i) => new Date(i.at))).toEqual(seenAt);
        expect((await summary(user)).counts.drift).toBe(59);
      }
      // The inbox keeps the latest check first and is not told the start.
      const driftInbox = await fleetPage(admin, true, { kind: "drift" });
      expect(driftInbox.total).toBe(59);
      expect(driftInbox.items.map((i) => i.key)).toEqual(differs.slice(-25).reverse().map(issueKey));
      expect(driftInbox.items.every((i) => !("driftStartedAt" in i))).toBe(true);
      // Devices that one check finds have the same start, so they sort by name,
      // although it handles them one by one in the opposite order.
      await db.delete(drift);
      await db.delete(links);
      const together = await add(numbered("Found", 9), now);
      await db.insert(links).values(together.map((r) => ({ groupId: group2.id, routerId: r.id })).reverse());
      await db
        .insert(backups)
        .values(together.map((device) => ({ ...save(device, now), content: "set name=branch" })));
      vi.spyOn(await import("../src/lib/alerts.js"), "emitAlert").mockResolvedValue(undefined);
      const { runDriftCheckForGolden } = await import("../src/lib/drift-check.js");
      const { results } = await runDriftCheckForGolden(baseline2);
      expect(new Set(results.map((r) => +r.incidentStartedAt!)).size).toBe(1);
      const found = await readDrift(0);
      expect(found.items.map((i) => i.title)).toEqual(together.map((r) => r.name));
      // The inbox order still follows the time at which each device was compared.
      expect(+results.at(-1)!.checkedAt).toBeGreaterThan(+results[0].checkedAt);
      const byCheck = [...results].sort((x, y) => +y.checkedAt - +x.checkedAt || (issueKey(x) < issueKey(y) ? -1 : 1));
      expect((await fleetPage(admin, true, { kind: "drift" })).items.map((i) => i.key)).toEqual(
        byCheck.map(issueKey),
      );
      // Results outlive the device and its membership. Only a current member can
      // be fixed, so only those are listed, whichever way they joined the group.
      await db.delete(drift);
      await db.delete(links);
      const [nested, deeper, smart] = await db
        .insert(groups)
        .values([
          { name: `${prefix}-nested` },
          { name: `${prefix}-deeper` },
          {
            name: `${prefix}-smart`,
            smartRules: { match: "all", rules: [{ field: "vendor", value: "branch" }] },
          },
        ])
        .returning();
      await db.insert(subgroups).values([
        { parentGroupId: group2.id, childGroupId: nested.id },
        { parentGroupId: nested.id, childGroupId: deeper.id },
        { parentGroupId: nested.id, childGroupId: smart.id },
      ]);
      // A second baseline, directly on the Smart Group.
      const [baseline3] = await db
        .insert(gold)
        .values({ name: `${prefix}-3`, groupId: smart.id, content: "set name=standard" })
        .returning();
      const [direct, child, matched, left, deleted] = together;
      const join = (groupId: number, ...devices: (typeof z)[]) =>
        db.insert(links).values(devices.map((device) => ({ groupId, routerId: device.id })));
      await join(group2.id, direct, left, deleted);
      await join(deeper.id, child);
      await db.update(routers).set({ vendor: "Branch" }).where(eq(routers.id, matched.id));
      app.use((await import("../src/routes/golden.js")).default);
      // Every place that shows current drift, compared with the Drift page.
      const expectDrift = async (...expectedRows: [typeof baseline2, typeof z][]) => {
        const keys = expectedRows.map(([base, device]) => `drift:${base.id}:${device.id}`).sort();
        for (const user of [a, admin]) {
          actor = user.id;
          const list = await readDrift(0);
          const unread = await fleetPage(user, true, { kind: "drift" });
          expect(list.items.map((i) => i.key).sort()).toEqual(keys);
          expect(unread.items.map((i) => i.key).sort()).toEqual(keys);
          expect([list.total, unread.total]).toEqual([keys.length, keys.length]);
          expect((await summary(user)).counts.drift).toBe(keys.length);
          const res = await fetch(
            `http://127.0.0.1:${(server.address() as AddressInfo).port}/golden-configs`,
          );
          const page = (await res.json()) as { id: number; driftedCount: number }[];
          expect(page.map((base) => [base.id, base.driftedCount]).sort()).toEqual(
            [baseline, baseline2, baseline3]
              .map(({ id }) => [id, expectedRows.filter(([base]) => base.id === id).length])
              .sort(),
          );
        }
      };
      await runDriftCheckForGolden(baseline3);
      const first = (await runDriftCheckForGolden(baseline2)).results;
      expect(first).toHaveLength(5);
      const current = [
        [baseline2, direct],
        [baseline2, child],
        [baseline2, matched],
        [baseline3, matched],
      ] as [typeof baseline2, typeof z][];
      await expectDrift(...current, [baseline2, left], [baseline2, deleted]);
      const leftKey = `drift:${baseline2.id}:${left.id}`;
      const [before] = (await fleetPage(a, true, { kind: "drift" })).items.filter((i) => i.key === leftKey);
      expect(await receipt(a, { key: leftKey, action: "acknowledge" })).toBe(true);

      await db.delete(links).where(eq(links.routerId, left.id));
      await db.delete(routers).where(eq(routers.id, deleted.id));
      await expectDrift(...current);
      // It can't be marked while it is hidden, and a check does not bring it back.
      expect(await receipt(a, { key: leftKey, action: "reopen" })).toBe(false);
      await runDriftCheckForGolden(baseline2);
      await expectDrift(...current);
      // The results are kept. History and the deletion preview still include them.
      expect(await db.select().from(drift).where(eq(drift.goldenConfigId, baseline2.id))).toHaveLength(5);
      const { evidence } = await import("../src/lib/baseline-history.js");
      expect((await evidence(baseline2.id, 1, 1)).items.map((r) => r.routerId)).toEqual(
        expect.arrayContaining([left.id, deleted.id]),
      );
      const { removalImpact } = await import("../src/lib/device-removal-impact.js");
      const preview = await db.transaction((tx) => removalImpact(tx, [left.id], admin.id));
      expect(preview.devices[0].effects).toContainEqual(
        expect.objectContaining({ effect: "retained", label: "Drift results", count: 1 }),
      );

      // A device that returns with the same difference is the same finding: it keeps
      // its start and the personal mark, both at once and after the next check.
      await join(deeper.id, left);
      const start = first.find((r) => r.routerId === left.id)!.incidentStartedAt!;
      for (const recheck of [false, true]) {
        if (recheck) await runDriftCheckForGolden(baseline2);
        await expectDrift(...current, [baseline2, left]);
        const row = (await readDrift(0)).items.find((i) => i.key === leftKey)!;
        expect(new Date(row.driftStartedAt!)).toEqual(start);
        expect((await fleetPage(a, true, { kind: "drift", filter: "acknowledged" })).items).toMatchObject([
          { key: leftKey, occurrence: before.occurrence },
        ]);
      }
      // Membership of a Smart Group follows the device, without any edit to a group.
      await db.update(routers).set({ vendor: "Head office" }).where(eq(routers.id, matched.id));
      await expectDrift([baseline2, direct], [baseline2, child], [baseline2, left]);
      // A group without members leaves no findings behind.
      await db.delete(subgroups);
      await db.delete(links);
      await expectDrift();
    } finally {
      vi.restoreAllMocks();
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  20000,
);
