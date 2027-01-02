import { expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { sql } from "drizzle-orm";
import type { BackupCoveragePage, OpenBackupDevice } from "@workspace/api-zod";

const run = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/operations/queue.js", async (original) => ({
  ...(await original<typeof import("../src/lib/operations/queue.js")>()),
  queueBackups: run,
}));
vi.mock("../src/lib/logger.js", () => ({ childLogger: () => ({ warn: vi.fn() }) }));
// Real guard, metadata queries, smart membership and history handlers.
// Only synthetic evidence in a fresh, local socket-only database.
it.skipIf(!process.env.COVERAGE_TEST_DB)(
  "counts usable captures independently of attempts and filters authorized group coverage",
  async () => {
    const url = new URL(process.env.COVERAGE_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/coverage_test" ||
      !/^\/tmp\/coverage\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Requires disposable socket-only coverage_test database");
    url.searchParams.set("options", "-c timezone=Europe/Athens");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable,
      accessRules,
      routersTable: devices,
      routerGroupsTable: groups,
      groupRoutersTable: links,
      groupSubgroupsTable: edges,
      configBackupsTable: backups,
      workQueue: queue,
    } = await import("@workspace/db");
    const { scopedGuard } = await import("../src/routes/scoped.js");
    const { default: routes } = await import("../src/routes/backups.js");
    const { summary, fleetPage } = await import("../src/lib/fleet-insights.js");
    const { coverageEvidence } = await import("../src/lib/backup-freshness.js");
    const { backupCoverage } = await import("../src/lib/backup-coverage.js");
    const { resolveRouterIds } = await import("../src/lib/resolve-routers.js");
    const app = express();
    let who: number | undefined;
    app.use((req, _res, next) => {
      (req as any).session = { userId: who };
      next();
    });
    app.use(express.json(), scopedGuard, routes);
    app.use(((err, _req, res, _next) =>
      res.status(err.status ?? 500).json({ error: "denied" })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const get = async (path: string, status = 200, method = "GET", body?: object) => {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/backups${path}`, {
        method,
        ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      });
      expect(res.status).toBe(status);
      const data = await res.json();
      if (/^\/(coverage|open)/.test(path)) {
        expect(JSON.stringify(data)).not.toMatch(
          /private-fixture|removed device|routerIp|content|errorMessage|sshUsername|smartRules|config_backups|work_queue|runKey|endpoint|worker|heartbeat|"note"/i,
        );
        if (status !== 200) expect(data.overall).toBeUndefined();
      }
      return data;
    };
    const coverage = (query = ""): Promise<BackupCoveragePage> => get("/coverage" + query);
    try {
      const [admin, legacy, scoped] = await db
        .insert(usersTable)
        .values(
          ["admin", "legacy", "limited"].map((username) => ({
            username,
            passwordHash: "unused",
            role: username === "admin" ? ("admin" as const) : ("operator" as const),
          })),
        )
        .returning();
      await get("/coverage", 401);
      await get("/open", 401);
      who = admin.id;
      expect((await backupCoverage({ group: "all", status: "all", page: 1, zone: "UTC" }))?.items).toEqual([]);
      expect((await coverage()).overall.total).toBe(0);
      expect(await get("/open")).toEqual({ complete: true, items: [] });
      const fleet = await db
        .insert(devices)
        .values(
          Array.from({ length: 28 }, (_, i) => ({
            name: `Site ${String(i).padStart(2, "0")}`,
            ipAddress: `192.0.2.${i + 1}`,
            sshUsername: "private-fixture",
            vendor: i < 2 ? "TestOS" : "Other",
          })),
        )
        .returning();
      const [a, b, c, d] = fleet;
      const [parent, child, smart] = await db
        .insert(groups)
        .values([
          { name: "Parent" },
          { name: "Child" },
          { name: "Live", smartRules: { match: "all", rules: [{ field: "vendor", value: "TestOS" }] } },
        ])
        .returning();
      await db.insert(links).values([
        { groupId: child.id, routerId: a.id },
        { groupId: child.id, routerId: c.id },
        { groupId: parent.id, routerId: a.id },
      ]);
      await db.insert(edges).values([
        { parentGroupId: parent.id, childGroupId: child.id },
        { parentGroupId: parent.id, childGroupId: smart.id },
      ]);
      const hoursAgo = (h: number) => new Date(Date.now() - h * 3600000);
      const evidence = (device: typeof a, h: number, failed = false) => ({
        routerId: device.id,
        routerName: device.name,
        routerIp: device.ipAddress,
        status: failed ? ("failed" as const) : ("success" as const),
        createdAt: hoursAgo(h),
        content: "private-fixture",
        contentHash: "private-fixture",
        sizeBytes: 15,
        errorMessage: failed ? "private-fixture" : null,
      });
      const [saved, failed] = await db
        .insert(backups)
        .values([
          { ...evidence(a, 100), lastSeenAt: hoursAgo(2) },
          evidence(a, 1, true),
          evidence(b, 49),
          evidence(b, 3, true),
          evidence(c, 5, true),
          { ...evidence(d, 95), lastSeenAt: hoursAgo(2) },
          evidence(d, 3, true),
          { ...evidence(d, 1), routerId: 99999, routerName: "removed device" },
        ])
        .returning();
      await db
        .insert(accessRules)
        .values({
          userId: scoped.id,
          grants: [{ type: "device", id: a.id, operations: ["view", "health"] }],
        });
      who = scoped.id;
      for (const path of ["/coverage", "/open", "/coverage?group=ungrouped", `?routerId=${a.id}`, `/${saved.id}`])
        await get(path, 403);
      who = legacy.id;
      const first = await coverage();
      expect(first.complete).toBe(true);
      expect(first.overall).toEqual({ total: 28, current: 2, overdue: 1, never: 25, failed: 3, repeated: 0 });
      expect(first.days.zone).toBe("UTC");
      expect(first.items).toHaveLength(25);
      expect(first.items[0]).toMatchObject({
        id: a.id,
        latestFailed: true,
        freshness: "current",
        attemptId: failed.id,
        lastSuccessId: saved.id,
        lastSuccessAt: saved.lastSeenAt!.toISOString(),
      });
      expect(first.items[1]).toMatchObject({ id: b.id, latestFailed: true, freshness: "overdue" });
      expect(first.items[2]).toMatchObject({
        id: c.id,
        latestFailed: true,
        freshness: "never",
        lastSuccessId: null,
      });
      expect(first.items[3]).toMatchObject({ id: d.id, latestFailed: false, freshness: "current" });
      expect(first.items[4]).toMatchObject({ attemptId: null, latestFailed: false, freshness: "never" });
      expect((await get(`/${saved.id}`)).id).toBe(saved.id);
      const byName = Object.fromEntries(first.groups.map((g) => [g.name, g.counts]));
      expect(byName.Parent).toEqual({ total: 3, current: 1, overdue: 1, never: 1, failed: 3, repeated: 0 });
      expect(byName.Live.total).toBe(2);
      expect(byName.Child.total).toBe(2);
      expect(byName.Ungrouped.total).toBe(25);
      const second = await coverage("?page=2");
      expect(new Set([...first.items, ...second.items].map((i) => i.id)).size).toBe(28);
      expect((await coverage(`?group=${smart.id}&status=overdue`)).items.map((i) => i.id)).toEqual([b.id]);
      expect((await coverage(`?group=${parent.id}&status=failed`)).total).toBe(3);
      expect((await coverage("?group=ungrouped&status=current")).items.map((i) => i.id)).toEqual([d.id]);
      expect((await coverage("?status=never")).total).toBe(25);
      expect((await summary(legacy)).protectedDevices).toBe(2);
      expect((await fleetPage(legacy, false, { kind: "backups" })).total).toBe(26);
      for (const q of ["page=0", "page=1.5", "group=1a", "status=unknown", "page=1&page=2", "zone=Mars/Base", "zone=%2B03:00", "zone=", "zone=UTC&zone=CET"])
        await get(`/coverage?${q}`, 400);
      await get("/coverage?group=9999", 404);
      // The queue. Another whole-fleet reader, with a request limit of their own.
      const [watcher] = await db
        .insert(usersTable)
        .values({ username: "watcher", passwordHash: "unused", role: "operator" })
        .returning();
      who = watcher.id;
      let serial = 0;
      const ticket = (device: { id: number }, state: string, kind = "backup", runKey = `private-fixture-${serial++}`) => ({
        kind,
        runKey,
        state,
        routerId: device.id,
        actorId: admin.id,
        endpoint: "private-fixture",
        note: "private-fixture",
        worker: state === "active" ? "private-fixture" : null,
        heartbeat: state === "active" ? new Date() : null,
      });
      const open = async (query = "") =>
        Object.fromEntries(
          (await coverage(query)).items.filter((i) => i.openBackup !== "none").map((i) => [i.id, i.openBackup]),
        );
      expect(await open()).toEqual({});
      const tickets = await db
        .insert(queue)
        .values([
          ticket(fleet[0], "queued"),
          // From the daily schedule and from a runbook.
          ticket(fleet[1], "blocked", "backup", "daily:2026-12-29"),
          ticket(fleet[2], "delayed", "backup", "change:7:backup"),
          ticket(fleet[3], "active"),
          // One is running and the next one is waiting: running wins.
          ticket(fleet[4], "queued"),
          ticket(fleet[4], "active"),
          ticket(fleet[4], "blocked"),
          // Ended, whatever the outcome was.
          ...["Saved", "Unchanged", "Backup failed", "Cancelled"].map((note, i) => ({
            ...ticket(fleet[5 + i], "completed"),
            note,
          })),
          ticket(fleet[9], "interrupted"),
          // An interrupted one holds back the next, which is still waiting.
          ticket(fleet[10], "interrupted"),
          ticket(fleet[10], "blocked"),
          // A finished one says nothing about the one after it.
          ticket(fleet[11], "completed"),
          ticket(fleet[11], "queued"),
          // Other work on the device is not a backup.
          ...["job", "upgrade", "terminal"].map((kind, i) => ticket(fleet[12 + i], "active", kind)),
          ticket(fleet[15], "queued", "job"),
          ticket({ id: 99999 }, "queued"),
          ticket(fleet[27], "active"),
        ])
        .returning();
      const records = () => db.select().from(queue).orderBy(queue.id);
      const before = await records();
      const states = {
        ...Object.fromEntries([0, 1, 2, 10, 11].map((i) => [fleet[i].id, "waiting"])),
        ...Object.fromEntries([3, 4].map((i) => [fleet[i].id, "running"])),
      };
      expect(await open()).toEqual(states);
      expect(await open("?page=2")).toEqual({ [fleet[27].id]: "running" });
      expect(await open(`?group=${child.id}`)).toEqual({ [a.id]: "waiting", [c.id]: "waiting" });
      expect(await open("?status=overdue")).toEqual({ [b.id]: "waiting" });
      // Run Backup reads the same states for the whole fleet, in the same order,
      // with every group that would include the device in a run.
      const list = async (): Promise<OpenBackupDevice[]> => {
        const { complete, items } = await get("/open");
        expect(complete).toBe(true);
        return items.map((i: OpenBackupDevice) => ({ ...i, groupIds: i.groupIds.sort((x, y) => x - y) }));
      };
      const openNow = await list();
      const memberOf: Record<number, number[]> = {
        [a.id]: [parent.id, child.id, smart.id],
        [b.id]: [parent.id, smart.id],
        [c.id]: [parent.id, child.id],
      };
      expect(openNow).toEqual(
        [0, 1, 2, 3, 4, 10, 11, 27].map((i) => ({
          id: fleet[i].id,
          name: fleet[i].name,
          openBackup: states[fleet[i].id] ?? "running",
          groupIds: memberOf[fleet[i].id] ?? [],
        })),
      );
      for (const group of [parent, child, smart]) {
        const targets = await resolveRouterIds([], [group.id]);
        expect(openNow.filter((i) => i.groupIds.includes(group.id)).map((i) => i.id), group.name).toEqual(
          targets.filter((id) => openNow.some((i) => i.id === id)).sort((x, y) => x - y),
        );
      }
      // Only the state is returned, and it changes no count, order or filter.
      const queued = await coverage();
      expect(queued).toEqual({
        ...first,
        asOf: queued.asOf,
        items: first.items.map((i) => ({ ...i, openBackup: states[i.id] ?? "none" })),
      });
      // Reading claims, wakes and recovers nothing, even if a worker is gone.
      await db.update(queue).set({ heartbeat: new Date(0) }).where(sql`state='active'`);
      expect(await open()).toEqual(states);
      expect(await records()).toEqual(
        before.map((row) => (row.state === "active" ? { ...row, heartbeat: new Date(0) } : row)),
      );
      // One backup from start to finish, and one that is interrupted instead.
      const move = (state: string, where = sql`id=${tickets[0].id}`) => db.update(queue).set({ state }).where(where);
      for (const [state, expected] of [
        ["active", "running"],
        ["completed", undefined],
        ["active", "running"],
        ["interrupted", undefined],
      ] as const) {
        await move(state);
        expect((await open())[a.id], state).toBe(expected);
        expect((await list()).find((i) => i.id === a.id)?.openBackup, state).toBe(expected);
      }
      // The running one ends, and the two behind it are still waiting.
      await move("completed", sql`router_id=${fleet[4].id} and state='active'`);
      expect((await open())[fleet[4].id]).toBe("waiting");
      who = scoped.id;
      for (const path of ["/coverage", "/open"]) expect(await get(path, 403)).toEqual({ error: "denied" });
      who = watcher.id;
      // A queue that cannot be read must not look like an empty one.
      await db.execute(sql`alter table work_queue rename to unavailable_queue`);
      await get("/coverage", 503);
      expect(await get("/open", 503)).not.toHaveProperty("items");
      await db.execute(sql`alter table unavailable_queue rename to work_queue`);
      await db.delete(queue);
      expect(await open()).toEqual({});
      expect(await list()).toEqual([]);
      who = legacy.id;
      // Repeated failures. PostgreSQL places the attempts at exact local times,
      // so it checks the day boundaries that the API works out for itself.
      const athens = async (path = "") => coverage(`?zone=Europe/Athens${path}`);
      const evidenceBefore = await db.select().from(backups);
      await db.delete(backups).where(sql`status='failed'`);
      const local = (days: number, time: string, micros = 0) =>
        sql`(((now() at time zone 'Europe/Athens')::date-${days}::int+${time}::time) at time zone 'Europe/Athens')+${micros}*interval '1 microsecond'`;
      const fail = async (device: { id: number; name: string }, ...times: ReturnType<typeof local>[]) => {
        for (const at of times)
          await db.execute(
            sql`insert into config_backups(router_id,router_name,router_ip,status,error_message,created_at) values(${device.id},${device.name},'192.0.2.1','failed','private-fixture',${at})`,
          );
      };
      // Three tries in one night are one day.
      await fail(a, local(2, "01:00"), local(2, "01:05"), local(2, "23:59:59"));
      // The last and first microsecond of two dates, which are one date in UTC.
      await fail(b, local(3, "00:00", -1), local(3, "00:00"));
      // The first instant of the window counts. One microsecond earlier does not.
      await fail(c, local(6, "00:00"), local(1, "12:00"));
      await fail(d, local(6, "00:00", -1), local(1, "12:00"));
      await fail({ id: 99999, name: "removed device" }, local(1, "12:00"), local(2, "12:00"));
      const counted = async (path = "") =>
        Object.fromEntries(
          (await athens(path)).items
            .filter((i) => i.failedAttempts)
            .map((i) => [i.id, [i.failedAttempts, i.failedDays]]),
        );
      expect(await counted()).toEqual({ [a.id]: [3, 1], [b.id]: [2, 2], [c.id]: [2, 2], [d.id]: [1, 1] });
      const repeated = await athens("&status=repeated");
      expect(repeated.items.map((i) => i.id)).toEqual([b.id, c.id]);
      expect(repeated).toMatchObject({ total: 2, overall: { total: 28, repeated: 2 } });
      const [{ first: from, last: to }] = (
        await db.execute<{ first: string; last: string }>(
          sql`select ((now() at time zone 'Europe/Athens')::date-6)::text first,((now() at time zone 'Europe/Athens')::date)::text last`,
        )
      ).rows;
      expect(repeated.days).toEqual({ zone: "Europe/Athens", first: from, last: to });
      const utc = (await coverage()).items.find((i) => i.id === b.id)!;
      expect([utc.failedAttempts, utc.failedDays]).toEqual([2, 1]);
      // c is in Child and so in Parent. b joins Parent only through the Smart Group.
      const inGroups = Object.fromEntries(repeated.groups.map((g) => [g.name, g.counts.repeated]));
      expect(inGroups).toMatchObject({ Parent: 2, Child: 1, Live: 1, Ungrouped: 0 });
      expect((await athens(`&status=repeated&group=${child.id}`)).items.map((i) => i.id)).toEqual([c.id]);
      // An unchanged success clears the latest failure, not the earlier ones.
      await db.execute(sql`update config_backups set last_seen_at=now() where router_id=${b.id} and status='success'`);
      const recovered = (await athens("&status=repeated")).items.find((i) => i.id === b.id)!;
      expect(recovered).toMatchObject({ latestFailed: false, freshness: "current", failedDays: 2 });
      // Never captured successfully, as far as the saved records show.
      expect((await athens("&status=repeated")).items.find((i) => i.id === c.id)).toMatchObject({
        latestFailed: true,
        freshness: "never",
        lastSuccessAt: null,
      });
      // Deleting evidence lowers the counts instead of leaving a stale total.
      await db.execute(sql`delete from config_backups where router_id=${c.id} and created_at=${local(1, "12:00")}`);
      expect((await athens("&status=repeated")).items.map((i) => i.id)).toEqual([b.id]);
      expect((await athens()).items.find((i) => i.id === c.id)).toMatchObject({ failedAttempts: 1, failedDays: 1 });
      // Order. The administrator reads here, with a request limit of their own.
      who = admin.id;
      await db.delete(backups);
      // One name sorts before the whole fleet. The other differs from an older
      // device only by letter case, so only the ID can separate those two.
      const extra = await db
        .insert(devices)
        .values(
          ["Annex", "SITE 03"].map((name) => ({ name, ipAddress: "192.0.2.99", sshUsername: "private-fixture" })),
        )
        .returning();
      const [annex, sameName] = extra;
      const failOn = (device: { id: number; name: string }, days: number, attempts: number) =>
        fail(device, ...Array.from({ length: attempts }, (_, i) => local(i % days, "00:00", i)));
      const worst: [number, number, number][] = [
        [27, 7, 7],
        [26, 3, 4],
        [2, 3, 3],
        // More attempts never outrank more days.
        [25, 2, 9],
        [1, 2, 4],
        [24, 2, 3],
      ];
      for (const [i, days, attempts] of worst) await failOn(fleet[i], days, attempts);
      const tied = [annex, fleet[0], fleet[3], sameName, ...fleet.slice(4, 23)];
      // The page boundary falls between equal devices. Save the last one first.
      for (const device of [...tied].reverse()) await failOn(device, 2, 2);
      // Many attempts on one day are still not a repeated failure.
      await failOn(fleet[23], 1, 12);
      const ids = (page: BackupCoveragePage) => page.items.map((i) => i.id);
      const ranked = [...worst.map(([i]) => fleet[i].id), ...tied.map((device) => device.id)];
      const top = await athens("&status=repeated");
      expect(top).toMatchObject({ total: 29, page: 1, pages: 2 });
      expect(top.items.slice(0, 7).map((i) => [i.id, i.failedDays, i.failedAttempts])).toEqual([
        ...worst.map(([i, days, attempts]) => [fleet[i].id, days, attempts]),
        [annex.id, 2, 2],
      ]);
      expect(ids(top)).toEqual(ranked.slice(0, 25));
      expect(ids(await athens("&status=repeated&page=2"))).toEqual(ranked.slice(25));
      // Rewriting rows moves them in storage. Equal devices keep their places.
      await db.execute(sql`update routers set description='moved' where id in (${annex.id},${fleet[4].id})`);
      await db.execute(sql`update config_backups set size_bytes=1 where router_id=${fleet[0].id}`);
      expect(ids(await athens("&status=repeated"))).toEqual(ranked.slice(0, 25));
      expect(ids(await athens("&status=repeated&page=2"))).toEqual(ranked.slice(25));
      // A group is ranked before it is paged, also through nested and Smart Groups.
      expect(ids(await athens(`&status=repeated&group=${parent.id}`))).toEqual([c.id, b.id, a.id]);
      const outside = ranked.filter((id) => ![a.id, b.id, c.id].includes(id));
      expect(ids(await athens("&status=repeated&group=ungrouped"))).toEqual(outside.slice(0, 25));
      expect(ids(await athens("&status=repeated&group=ungrouped&page=2"))).toEqual(outside.slice(25));
      // The same devices and counts stay in name order for every other filter.
      const named = [annex, ...fleet.slice(0, 4), sameName, ...fleet.slice(4)].map((device) => device.id);
      for (const filter of ["", "&status=failed", "&status=never"]) {
        expect(ids(await athens(filter)), filter).toEqual(named.slice(0, 25));
        expect(ids(await athens(filter + "&page=2")), filter).toEqual(named.slice(25));
      }
      expect(ids(await athens(`&status=failed&group=${parent.id}`))).toEqual([a.id, b.id, c.id]);
      // A count that changes after page 1 was read. Page 2 follows the new order
      // as a whole: the last device moved up, so the others moved down by one.
      await fail(fleet[22], local(2, "00:00"), local(3, "00:00"));
      const moved = [ranked[0], fleet[22].id, ...ranked.slice(1).filter((id) => id !== fleet[22].id)];
      expect(ids(await athens("&status=repeated&page=2"))).toEqual(moved.slice(25));
      expect(ids(await athens("&status=repeated"))).toEqual(moved.slice(0, 25));
      // Fewer matches can remove the page being opened. The last one answers.
      for (const id of moved.slice(0, 4)) await db.execute(sql`delete from config_backups where router_id=${id}`);
      const shrunk = await athens("&status=repeated&page=2");
      expect(shrunk).toMatchObject({ total: 25, page: 1, pages: 1 });
      expect(ids(shrunk)).toEqual(moved.slice(4));
      // Overdue: the longest time since the last successful capture comes first.
      await db.delete(backups);
      const base = hoursAgo(72);
      const capture = (device: typeof a, days: number, micros = 0) => ({
        ...evidence(device, 0),
        createdAt: sql`${base.toISOString()}::timestamptz-${days * 24}*interval '1 hour'+${micros}*interval '1 microsecond'`,
      });
      await db.insert(backups).values([
        capture(fleet[27], 90),
        // The oldest version of all, but it was confirmed unchanged later.
        { ...capture(fleet[26], 200), lastSeenAt: capture(fleet[26], 40).createdAt },
        // A failed attempt since then does not make the last capture newer.
        capture(c, 30),
        evidence(c, 1, true),
        // Only the latest of several captures counts.
        capture(fleet[25], 300),
        capture(fleet[25], 10),
        capture(b, 5),
        // The page boundary falls between equal times. Save the last one first.
        // Microseconds are not returned, so they cannot separate two devices.
        ...tied.map((device, i) => capture(device, 0, (tied.length - i) % 3)).reverse(),
        // One hour late, and one that is not late at all.
        evidence(fleet[24], 25),
        evidence(fleet[23], 1),
      ]);
      const waiting = [fleet[27], fleet[26], c, fleet[25], b, ...tied, fleet[24]].map((device) => device.id);
      const longest = await athens("&status=overdue");
      expect(longest).toMatchObject({ total: 29, page: 1, pages: 2, overall: { total: 30, current: 1, overdue: 29 } });
      expect(ids(longest)).toEqual(waiting.slice(0, 25));
      expect(longest.items[2]).toMatchObject({ latestFailed: true, freshness: "overdue" });
      expect(new Set(longest.items.slice(5).map((i) => String(i.lastSuccessAt)))).toEqual(new Set([base.toISOString()]));
      expect(ids(await athens("&status=overdue&page=2"))).toEqual(waiting.slice(25));
      // Again a group is ranked first and paged second, also when it is nested.
      expect(ids(await athens(`&status=overdue&group=${parent.id}`))).toEqual([c.id, b.id, a.id]);
      expect(ids(await athens(`&status=overdue&group=${child.id}`))).toEqual([c.id, a.id]);
      const alone = waiting.filter((id) => ![a.id, b.id, c.id].includes(id));
      expect(ids(await athens("&status=overdue&group=ungrouped"))).toEqual(alone.slice(0, 25));
      expect(ids(await athens("&status=overdue&group=ungrouped&page=2"))).toEqual(alone.slice(25));
      // The same times do not change the order of a list that is sorted by name.
      expect(ids(await athens())).toEqual(named.slice(0, 25));
      // Page 1 was read, and then a device on it is backed up without a change.
      // It leaves the list, so page 2 starts one device later than before.
      await db.execute(sql`update config_backups set last_seen_at=now() where router_id=${c.id} and status='success'`);
      const left = waiting.filter((id) => id !== c.id);
      const next = await athens("&status=overdue&page=2");
      expect(next).toMatchObject({ total: 28, page: 2, pages: 2, overall: { current: 2, overdue: 28 } });
      expect(ids(next)).toEqual(left.slice(25));
      expect(ids(await athens("&status=overdue"))).toEqual(left.slice(0, 25));
      expect(ids(await athens(`&status=overdue&group=${parent.id}`))).toEqual([b.id, a.id]);
      // Current devices stay in name order, although this one is the newest.
      expect(ids(await athens("&status=current"))).toEqual([c.id, fleet[23].id]);
      // A new version for the first device leaves one page, which answers for page 2.
      await db.insert(backups).values(evidence(fleet[27], 0));
      const onePage = await athens("&status=overdue&group=ungrouped&page=2");
      expect(onePage).toMatchObject({ total: 25, page: 1, pages: 1 });
      expect(ids(onePage)).toEqual(alone.slice(1));
      // The dashboard's list agrees: overdue devices in this order, then the ones
      // that were never backed up. One of those has only a failed attempt.
      const never = [annex, fleet[3], sameName, fleet[27]];
      await db.execute(sql`delete from config_backups where router_id in (${sql.join(never.map((device) => device.id), sql`,`)})`);
      await db.insert(backups).values(evidence(fleet[3], 1, true));
      const late = await athens("&status=overdue");
      const uncaptured = await athens("&status=never");
      expect(ids(uncaptured)).toEqual(never.map((device) => device.id));
      expect(late).toMatchObject({ total: 24, pages: 1 });
      const board = await Promise.all([0, 25].map((offset) => fleetPage(admin, false, { kind: "backups", offset })));
      expect(board.map((page) => page.total)).toEqual([28, 28]);
      expect(board.flatMap((page) => page.items).map((i) => [i.href, i.neverBackedUp])).toEqual([
        ...ids(late).map((id) => [`/backups?device=${id}`, false]),
        ...ids(uncaptured).map((id) => [`/backups?device=${id}`, true]),
      ]);
      await db.execute(sql`delete from routers where id in (${annex.id},${sameName.id})`);
      who = scoped.id;
      await get("/coverage?status=repeated&zone=Europe/Athens", 403);
      who = legacy.id;
      await db.delete(backups);
      await db.insert(backups).values(evidenceBefore);
      // PostgreSQL now() is constant across one transaction, down to a microsecond.
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`update config_backups set last_seen_at=now()-interval '24 hours' where id=${saved.id}`,
        );
        expect((await tx.execute(coverageEvidence)).rows[0].freshness).toBe("current");
        await tx.execute(
          sql`update config_backups set last_seen_at=last_seen_at-interval '1 microsecond' where id=${saved.id}`,
        );
        expect((await tx.execute(coverageEvidence)).rows[0].freshness).toBe("overdue");
      });
      // History: 130 records for one device, in blocks of 40 that share a time.
      const target = fleet[27];
      const versions = await db
        .insert(backups)
        .values(
          Array.from({ length: 130 }, (_, i) => ({
            ...evidence(target, 0),
            createdAt: new Date(Date.UTC(2026, 0, 1 + Math.floor(i / 40))),
            status: i % 10 === 3 ? ("failed" as const) : ("success" as const),
            kind: i % 5 ? ("scheduled" as const) : ("manual" as const),
          })),
        )
        .returning();
      const newestFirst = versions
        .sort((x, y) => +y.createdAt - +x.createdAt || y.id - x.id)
        .map((row) => row.id);
      const read = async (query = "") => {
        const pages: { total: number; items: any[] }[] = [];
        for (let offset = 0; !pages.length || pages.at(-1)!.items.length; offset += 50)
          pages.push(await get(`?routerId=${target.id}&limit=50&offset=${offset}${query}`));
        expect(new Set(pages.map((p) => p.total)).size).toBe(1);
        return { total: pages[0].total, sizes: pages.map((p) => p.items.length), ids: pages.flatMap((p) => p.items.map((i) => i.id)) };
      };
      expect(await read()).toEqual({ total: 130, sizes: [50, 50, 30, 0], ids: newestFirst });
      const manual = newestFirst.filter((id) => versions.find((row) => row.id === id)!.kind === "manual");
      expect(await read("&kind=manual")).toEqual({ total: 26, sizes: [26, 0], ids: manual });
      const listed = await get(`?routerId=${target.id}&limit=50&offset=100`);
      expect(JSON.stringify(listed)).not.toContain('"content"');
      expect((await get("?routerId=99999&limit=50")).items[0].routerName).toBe("removed device");
      // Search. These devices are gone, and their records are the oldest of all.
      const [depot, rack, greek] = await db
        .insert(backups)
        .values(
          [
            ["Depot 50%_a\\b", "198.51.100.7"],
            ["Rack #1 'x'", "2001:db8::7"],
            ["Αποθήκη ΣΥΝΤΗΡΗΣΗΣ", "198.51.100.8"],
          ].map(([routerName, routerIp], i) => ({
            ...evidence(target, 0),
            routerId: 99990 + i,
            routerName,
            routerIp,
            createdAt: new Date(Date.UTC(2020, 0, 9 - i)),
          })),
        )
        .returning();
      const find = async (q: string, filters = "") => {
        const page = await get(`?limit=50&${new URLSearchParams({ q })}${filters}`);
        expect(page.total).toBe(page.items.length);
        return page.items.map((i: { id: number }) => i.id);
      };
      const everything = await get("?limit=50");
      expect(everything.total).toBeGreaterThan(130);
      expect(everything.items.map((i: { id: number }) => i.id)).not.toContain(depot.id);
      expect(await find("removed DEVICE")).toEqual(evidenceBefore.filter((r) => r.routerId === 99999).map((r) => r.id));
      for (const q of ["  depot ", "50%_A\\B", "%", "_", "\\", "198.51.100.7"]) expect(await find(q), q).toEqual([depot.id]);
      for (const q of ["5_%", "198_51", "198.51.100.%", "dep.t", "\0", "no such device"]) expect(await find(q), q).toEqual([]);
      expect(await find("198.51.100.")).toEqual([depot.id, greek.id]);
      for (const q of ["#", "'X'", "DB8::"]) expect(await find(q), q).toEqual([rack.id]);
      for (const q of ["συντηρησ", "ΣΥΝΤΗΡΗΣ", "αποθήκη"]) expect(await find(q), q).toEqual([greek.id]);
      // A record number must be complete. A device name can contain it too.
      for (const q of [`#${depot.id}`, String(depot.id)]) expect(await find(q), q).toEqual([depot.id]);
      expect(await find(`#${String(depot.id).slice(0, -1)}`)).not.toContain(depot.id);
      expect(await find(`#${saved.id}`)).toEqual([saved.id, rack.id]);
      for (const q of ["#0", "2147483648", "9999999999"]) expect(await find(q), q).toEqual([]);
      // Filters and pages apply to the matches, and the total counts all of them.
      expect(await read("&q=site%2027")).toEqual({ total: 130, sizes: [50, 50, 30, 0], ids: newestFirst });
      expect(await read("&q=SITE%2027&kind=manual")).toEqual({ total: 26, sizes: [26, 0], ids: manual });
      expect(await read("&q=site%2000")).toEqual({ total: 0, sizes: [0], ids: [] });
      expect(await find(`#${depot.id}`, `&routerId=${target.id}`)).toEqual([]);
      expect(await get("?limit=50&q=%20%20")).toEqual(everything);
      expect(await find("a".repeat(100))).toEqual([]);
      for (const q of ["q=" + "a".repeat(101), "q=site&q=depot"]) expect(await get(`?${q}`, 400)).not.toHaveProperty("items");
      // Only administrators delete. A smaller history has fewer pages, and the
      // old last page answers with the true total, not as an empty history.
      await get(`/${newestFirst[0]}`, 403, "DELETE");
      who = admin.id;
      for (const id of newestFirst.slice(0, 30)) await get(`/${id}`, 200, "DELETE");
      await get(`/${newestFirst[0]}`, 404, "DELETE");
      await get(`/${newestFirst[0]}`, 404);
      await get(`/diff?fromId=${newestFirst[40]}&toId=${newestFirst[0]}`, 404);
      expect(await read()).toEqual({ total: 100, sizes: [50, 50, 0], ids: newestFirst.slice(30) });
      expect(await get(`?routerId=${target.id}&limit=50&offset=100`)).toEqual({ total: 100, items: [] });
      who = scoped.id;
      for (const path of [
        `?routerId=${target.id}&limit=50&offset=50`,
        `?routerId=${a.id}&kind=manual`,
        // The same refusal, whether or not the search would match.
        "?q=site",
        `?q=%23${depot.id}`,
        "?q=no%20such%20device",
        `/${newestFirst[40]}`,
        `/diff?fromId=${newestFirst[41]}&toId=${newestFirst[40]}`,
      ])
        expect(await get(path, 403)).toEqual({ error: "denied" });
      await get(`/${newestFirst[40]}`, 403, "DELETE");
      // Coverage starts backups through this route. One deleted device refuses them all.
      const start = (status: number, ...routerIds: number[]) => get("/run", status, "POST", { routerIds });
      await start(403, a.id);
      who = undefined;
      await start(401, a.id);
      who = legacy.id;
      const [gone] = await db.insert(devices).values({ ...a, id: undefined, name: "Deleted later" }).returning();
      await db.delete(devices).where(sql`id = ${gone.id}`);
      expect((await start(409, a.id, gone.id)).error).toContain("no longer available");
      who = undefined;
      await get("?limit=50", 401);
      await get("?q=site", 401);
      who = legacy.id;
      expect((await get(`?routerId=${target.id}&limit=50`)).total).toBe(100);
      await db.insert(groups).values({ name: "Invalid rule", smartRules: { rules: [] } });
      await get("/coverage", 503);
      expect(await get("/open", 503)).not.toHaveProperty("items");
      await db.execute(sql`alter table config_backups rename to unavailable_history`);
      await get("/coverage", 503);
      expect(await get("?q=site", 500)).not.toHaveProperty("items");
      expect(run).not.toHaveBeenCalled();
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
