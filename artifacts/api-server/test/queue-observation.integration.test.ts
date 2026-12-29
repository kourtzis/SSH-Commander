import { expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { eq, sql } from "drizzle-orm";

// Claims are compared directly, without starting a worker. No transports or
// recovery run, even for the deliberately expired reservation.
vi.mock("../src/lib/operations/worker.js", () => ({
  health: { lastSweep: 0, lastError: 0 },
  pump: vi.fn(() => {
    throw Error("Unexpected worker start");
  }),
}));
it.skipIf(!process.env.BLOCKERS_TEST_DB)(
  "explains queue admission without reserving, updating or waking work",
  async () => {
    const url = new URL(process.env.BLOCKERS_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/blockers_test" ||
      !/^\/tmp\/blockers\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Use a disposable socket-only blockers_test database");
    url.searchParams.set("options", "-c timezone=Europe/Athens");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable,
      routersTable,
      workQueue: q,
      routerGroupsTable: groups,
      groupRoutersTable: links,
      groupSubgroupsTable: edges,
      batchJobsTable: jobs,
      upgradeRunsTable: upgrades,
      changes,
    } = await import("@workspace/db");
    const { setSetting, getSetting } = await import("../src/lib/app-settings.js");
    const { claim, capacity } = await import("../src/lib/operations/claims.js");
    const { mutex } = await import("../src/lib/operations/queue.js");
    const { pump } = await import("../src/lib/operations/worker.js");
    const [admin, operator] = await db
      .insert(usersTable)
      .values([
        { username: "observer", passwordHash: "unused", role: "admin" },
        { username: "operator", passwordHash: "unused", role: "operator" },
      ])
      .returning();
    let viewer = operator.id,
      token = false;
    const app = express();
    app.use((req, _res, next) => {
      Object.assign(req, { session: { userId: viewer }, apiTokenAuth: token });
      next();
    });
    app.use((await import("../src/routes/operations.js")).default);
    app.use(((e, _req, res, _next) =>
      res.status(e.status ?? 500).json({ error: "unavailable" })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    async function read(query = "", expected = 200) {
      const response = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/operations${query}`,
        { signal: AbortSignal.timeout(6000) },
      );
      expect(response.status).toBe(expected);
      const page = await response.json();
      expect(JSON.stringify(page)).not.toMatch(/hidden-payload|private-owner|192\.0\.2\./);
      return page;
    }
    const find = (page: any, key: string) => page.observation.reasons.find((r: any) => r.key === key);
    const current = async () => db.select().from(q).orderBy(q.id);
    const decision = async (id: number, key: string) => {
      const page = await read(`?reason=${key}`);
      expect(page.items.some((item: any) => item.id === id)).toBe(true);
      expect(await claim(id, await capacity())).toBeUndefined();
      const [row] = await db.select().from(q).where(eq(q.id, id));
      expect(row.note).toBe(find(page, key).label);
    };
    try {
      await read("?reason=global", 403);
      viewer = admin.id;
      token = true;
      await read("?reason=global", 403);
      token = false;
      for (const invalid of [
        "?reason=group:0",
        "?reason=busy:-1",
        "?reason=active",
        "?reason=global&state=archives",
        "?reason=global&page=0",
        "?reason=clear&reason=unknown",
      ])
        await read(invalid, 400);
      const devices = await db
        .insert(routersTable)
        .values(
          Array.from({ length: 15 }, (_, i) => ({
            name: `Branch ${i}`,
            ipAddress: `192.0.2.${i + 1}`,
            sshUsername: "fixture",
          })),
        )
        .returning();
      const [a, b, c, d, e] = devices;
      const [outer, inner, overlapping] = await db
        .insert(groups)
        .values([{ name: "Regional" }, { name: "Inner" }, { name: "Overlapping" }])
        .returning();
      await db.insert(edges).values({ parentGroupId: outer.id, childGroupId: inner.id });
      await db
        .insert(links)
        .values([
          ...[a, b].map((device) => ({ groupId: inner.id, routerId: device.id })),
          ...[a, b, c].map((device) => ({ groupId: overlapping.id, routerId: device.id })),
        ]);
      const caps = {
        paused: false,
        global: 12,
        groups: [
          { id: outer.id, limit: 1 },
          { id: overlapping.id, limit: 1 },
        ],
      };
      const configure = (overrides: Partial<typeof caps> = {}) =>
        setSetting("work_limits", { ...caps, ...overrides });
      const ticket = (routerId: number, runKey: string) => ({
        routerId,
        runKey,
        kind: "backup",
        endpoint: "hidden-payload",
      });
      const [active, interrupted, busy, guarded, free, overlap, ...many] = await db
        .insert(q)
        .values([
          {
            ...ticket(a.id, "active"),
            kind: "terminal",
            state: "active",
            worker: "private-owner",
            heartbeat: new Date(0),
          },
          { ...ticket(d.id, "interrupt"), state: "interrupted" },
          ticket(a.id, "busy"),
          ticket(d.id, "guarded"),
          ticket(e.id, "free"),
          ticket(c.id, "overlap"),
          ...Array.from({ length: 31 }, (_, i) => ({
            ...ticket(b.id, `many-${i}`),
            state: ["queued", "delayed", "blocked"][i % 3],
            note: "Previous batch",
            createdAt: new Date(Date.now() - 3600000 + i * 1000),
          })),
        ])
        .returning();
      await configure({ paused: true });
      await decision(free.id, "paused");
      await configure();
      const before = await current();
      // A real worker mutex must not block inspection; a regression times out
      // here instead of running admission as a "dry run".
      const page = await db.transaction(async (tx) => {
        await mutex(tx);
        return read();
      });
      expect(page.observation).toMatchObject({ used: 1, waiting: 35, staleReservations: 1 });
      expect(page.items).toHaveLength(25);
      expect(page.items.every((i: any) => i.routerId === b.id)).toBe(true);
      const groupKey = `group:${outer.id}`;
      expect(find(page, groupKey)).toMatchObject({ count: 31, used: 1, limit: 1, resource: outer.name });
      expect(find(page, groupKey).oldestSeconds).toBeGreaterThanOrEqual(3599);
      expect(find(page, `group:${overlapping.id}`).count).toBe(1);
      expect(find(page, `busy:${a.id}`)).toMatchObject({ count: 1, resource: a.name });
      expect(find(page, "interrupted")).toMatchObject({ count: 1, resource: d.name });
      expect(find(page, "clear").count).toBe(1);
      const first = await read(`?reason=${groupKey}`),
        last = await read(`?reason=${groupKey}&page=2`);
      expect([...first.items, ...last.items].map((r) => r.id)).toEqual(many.map((r) => r.id));
      expect(first.more).toBe(true);
      expect(last.more).toBe(false);
      expect((await read(`?reason=${groupKey}&page=9`)).page).toBe(2);
      expect((await read("?reason=interrupted")).items[0].id).toBe(guarded.id);
      expect(await current()).toEqual(before);
      expect(await getSetting("work_limits", caps)).toEqual(caps);
      const support = await read("/support");
      expect(support).not.toHaveProperty("observation");
      expect(JSON.stringify(support)).not.toMatch(/Regional|Branch/);
      await decision(busy.id, `busy:${a.id}`);
      await decision(guarded.id, "interrupted");
      await decision(overlap.id, `group:${overlapping.id}`);
      await decision(many[0].id, groupKey);
      await configure({ global: 1 });
      await decision(many[0].id, "global");
      await configure();
      await db.delete(groups).where(eq(groups.id, outer.id));
      const withoutOuter = await read();
      expect(withoutOuter.observation.membershipUnknown).toBe(false);
      expect(find(withoutOuter, groupKey)).toBeUndefined();
      expect(find(withoutOuter, `group:${overlapping.id}`).count).toBe(32);
      expect(find(withoutOuter, "clear").count).toBe(1);
      expect(withoutOuter.limits).toEqual(caps);
      await decision(many[0].id, `group:${overlapping.id}`);
      // An unreadable definition is different from a deleted one.
      await db
        .update(groups)
        .set({ smartRules: { invalid: true } })
        .where(eq(groups.id, overlapping.id));
      expect((await read("?reason=unknown")).observation.membershipUnknown).toBe(true);
      await db.delete(groups).where(eq(groups.id, overlapping.id));
      expect((await read(`?reason=${groupKey}&page=2`)).items).toHaveLength(0);
      const cleared = await read("?reason=clear");
      expect(cleared.items[0].blocker).toBe("No current blocker");
      expect(find(cleared, "clear").count).toBe(33);
      expect((await claim(free.id, await capacity()))?.item.state).toBe("active");
      expect((await current()).find((t) => t.id === interrupted.id)?.state).toBe("interrupted");
      expect((await current()).find((t) => t.id === active.id)?.state).toBe("active");
      await db.update(q).set({ state: "completed" });

      const [job] = await db
        .insert(jobs)
        .values({ name: "Example", status: "running", createdBy: admin.id, scriptCode: "hidden-payload" })
        .returning();
      const [prepared, unprepared, next] = await db
        .insert(q)
        .values(
          [a, b, c].map((device, index) => ({
            ...ticket(device.id, String(job.id)),
            kind: "job",
            batch: index === 2 ? 2 : 1,
            prepared: index === 0,
          })),
        )
        .returning();
      const rollout = (values: object) =>
        db
          .update(jobs)
          .set({ rollout: { settings: { preBackup: true }, ...values } })
          .where(eq(jobs.id, job.id));
      await rollout({ paused: true });
      await decision(unprepared.id, "run-paused");
      await rollout({ phase: "awaiting continue" });
      await decision(unprepared.id, "continue");
      await rollout({ readyAt: new Date(Date.now() + 60000).toISOString() });
      await decision(unprepared.id, "delay");
      await rollout({});
      await decision(next.id, "previous");
      await decision(prepared.id, "preparing");
      await rollout({ settings: { window: { zone: "UTC", start: "00:00", end: "00:01", days: [] } } });
      expect((await read("?reason=window")).items).toHaveLength(2);
      expect((await claim(unprepared.id, await capacity()))?.stop).toBe("Maintenance window closed");
      await rollout({ stopReason: "hidden-payload" });
      expect((await read("?reason=stopping")).items).toHaveLength(3);
      const [change] = await db
        .insert(changes)
        .values({
          owner: admin.id,
          bookId: 1,
          state: "before",
          paused: true,
          plan: {},
          history: [],
          snapshots: [],
          requestKey: "fixture",
        })
        .returning();
      const [capture] = await db
        .insert(q)
        .values(ticket(b.id, `change:${change.id}:before:1`))
        .returning();
      await decision(capture.id, "run-paused");
      await db.update(q).set({ state: "completed" });
      const [run] = await db.insert(upgrades).values({ name: "Upgrade" }).returning();
      await db.insert(q).values(
        devices.slice(0, 11).map((device, i) => ({
          ...ticket(device.id, "capacity"),
          state: "active",
          heartbeat: new Date(),
          kind: i < 3 ? "upgrade" : "backup",
        })),
      );
      const [backup, upgrade] = await db
        .insert(q)
        .values([
          ticket(devices[11].id, "extra"),
          {
            ...ticket(devices[12].id, String(run.id)),
            kind: "upgrade",
          },
        ])
        .returning();
      await decision(backup.id, "backup");
      await decision(upgrade.id, "upgrade");
      await db.update(q).set({ state: "completed" });
      await configure();
      const add = (n: number, tag: string) =>
        db.execute(sql`insert into work_queue(kind,run_key,router_id,endpoint)
      select 'backup',${tag}||i,${a.id},'hidden-payload' from generate_series(1,${n}::int) i`);
      await add(10000, "load:");
      const start = performance.now();
      const bulk = await read("?reason=clear&page=400");
      console.info(
        `10,000 waiting: ${(performance.now() - start).toFixed(0)} ms for filtered admin HTTP response`,
      );
      expect(find(bulk, "clear").count).toBe(10000);
      expect(bulk.items).toHaveLength(25);
      expect(bulk.more).toBe(false);
      await add(15001, "overflow:");
      const overflow = await read("?reason=clear");
      expect(overflow.observation.unavailable).toBeTruthy();
      expect(overflow.observation.reasons).toEqual([]);
      expect(overflow.items).toEqual([]);
      expect((await read("?state=queued")).items).toHaveLength(25);
      expect(pump).not.toHaveBeenCalled();
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  45000,
);
