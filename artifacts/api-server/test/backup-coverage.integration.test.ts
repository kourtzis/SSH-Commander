import { expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { sql } from "drizzle-orm";
import type { BackupCoveragePage } from "@workspace/api-zod";

const run = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/operations/queue.js", () => ({ queueBackups: run }));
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
    } = await import("@workspace/db");
    const { scopedGuard } = await import("../src/routes/scoped.js");
    const { default: routes } = await import("../src/routes/backups.js");
    const { summary, fleetPage } = await import("../src/lib/fleet-insights.js");
    const { coverageEvidence } = await import("../src/lib/backup-freshness.js");
    const { backupCoverage } = await import("../src/lib/backup-coverage.js");
    const app = express();
    let who: number | undefined;
    app.use((req, _res, next) => {
      (req as any).session = { userId: who };
      next();
    });
    app.use(scopedGuard, routes);
    app.use(((err, _req, res, _next) =>
      res.status(err.status ?? 500).json({ error: "denied" })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const get = async (path: string, status = 200, method = "GET") => {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/backups${path}`, { method });
      expect(res.status).toBe(status);
      const data = await res.json();
      if (path.startsWith("/coverage")) {
        expect(JSON.stringify(data)).not.toMatch(
          /private-fixture|removed device|routerIp|content|errorMessage|sshUsername|smartRules|config_backups/i,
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
      who = admin.id;
      expect((await backupCoverage({ group: "all", status: "all", page: 1 }))?.items).toEqual([]);
      expect((await coverage()).overall.total).toBe(0);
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
      for (const path of ["/coverage", "/coverage?group=ungrouped", `?routerId=${a.id}`, `/${saved.id}`])
        await get(path, 403);
      who = legacy.id;
      const first = await coverage();
      expect(first.complete).toBe(true);
      expect(first.overall).toEqual({ total: 28, current: 2, overdue: 1, never: 25, failed: 3 });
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
      expect(byName.Parent).toEqual({ total: 3, current: 1, overdue: 1, never: 1, failed: 3 });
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
      for (const q of ["page=0", "page=1.5", "group=1a", "status=unknown", "page=1&page=2"])
        await get(`/coverage?${q}`, 400);
      await get("/coverage?group=9999", 404);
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
        `/${newestFirst[40]}`,
        `/diff?fromId=${newestFirst[41]}&toId=${newestFirst[40]}`,
      ])
        expect(await get(path, 403)).toEqual({ error: "denied" });
      await get(`/${newestFirst[40]}`, 403, "DELETE");
      who = undefined;
      await get("?limit=50", 401);
      who = legacy.id;
      expect((await get(`?routerId=${target.id}&limit=50`)).total).toBe(100);
      await db.insert(groups).values({ name: "Invalid rule", smartRules: { rules: [] } });
      await get("/coverage", 503);
      await db.execute(sql`alter table config_backups rename to unavailable_history`);
      await get("/coverage", 503);
      expect(run).not.toHaveBeenCalled();
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
