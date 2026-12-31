import { expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { eq, inArray, sql } from "drizzle-orm";
import type { UnresolvedTargetPage } from "@workspace/api-zod";

// Real guards, device removal and PostgreSQL. No scheduler, probes or SSH.
it.skipIf(!process.env.TARGETS_TEST_DB)(
  "finds removed device IDs, separates empty groups and history, and never writes",
  async () => {
    const url = new URL(process.env.TARGETS_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      !url.searchParams.get("host")?.startsWith("/tmp/") ||
      url.pathname !== "/targets_test"
    )
      throw Error("Requires a disposable targets_test database");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable: users,
      routersTable: routers,
      batchJobsTable: jobs,
      schedulesTable: schedules,
      jobTemplatesTable: templates,
      routerGroupsTable: groups,
      groupRoutersTable,
      groupSubgroupsTable,
      accessRules,
      auditLogTable,
    } = await import("@workspace/db");
    const [admin, colleague, operator, scoped] = await db
      .insert(users)
      .values([
        { username: "admin-fixture", role: "admin", passwordHash: "PRIVATE_HASH" },
        { username: "colleague-fixture", role: "admin", passwordHash: "PRIVATE_HASH" },
        { username: "operator-fixture", role: "operator", passwordHash: "PRIVATE_HASH" },
        { username: "scoped-fixture", role: "operator", passwordHash: "PRIVATE_HASH" },
      ])
      .returning();
    const [edge, branch, spare] = await db
      .insert(routers)
      .values(
        ["Edge", "Branch", "Spare"].map((name, i) => ({
          name,
          model: name,
          ipAddress: `192.0.2.${i + 1}`,
          sshUsername: "PRIVATE_LOGIN",
          sshPassword: "PRIVATE_PASSWORD",
        })),
      )
      .returning();
    const smart = (value: string) => ({ match: "all", rules: [{ field: "model", value }] });
    const [leaf, parent, empty, live, idle] = await db
      .insert(groups)
      .values([
        { name: "Leaf" },
        { name: "Parent" },
        { name: "Empty site" },
        { name: "Smart live", smartRules: smart("Branch") },
        { name: "Smart idle", smartRules: smart("Nothing") },
      ])
      .returning();
    await db.insert(groupRoutersTable).values({ routerId: branch.id, groupId: leaf.id });
    await db.insert(groupSubgroupsTable).values({ parentGroupId: parent.id, childGroupId: leaf.id });
    const saved = (name: string, targetRouterIds: unknown[], targetGroupIds: number[] = [], more = {}) => ({
      name,
      targetRouterIds: targetRouterIds as number[],
      targetGroupIds,
      scriptCode: "PRIVATE_COMMAND",
      excelData: [{ SECRET: "PRIVATE_CELL" }],
      status: "scheduled" as const,
      createdBy: colleague.id,
      ...more,
    });
    const rollout = { templateId: 1, settings: { validateContains: "PRIVATE_TEXT" } };
    const [direct, mixed, grouped, healthy, pinned, done, cancelled] = await db
      .insert(jobs)
      .values([
        saved("Direct", [edge.id, branch.id, edge.id]),
        saved("Mixed", [spare.id, edge.id], [empty.id, leaf.id]),
        saved("Grouped", [branch.id], [parent.id, live.id, idle.id, empty.id, 9001]),
        saved("Healthy", [branch.id], [parent.id, live.id]),
        saved("Reviewed plan", [edge.id], [], { rollout }),
        saved("Finished", [edge.id], [empty.id], { status: "completed" }),
        saved("Cancelled", [edge.id], [], { status: "cancelled" }),
      ])
      .returning();
    const soon = new Date(Date.now() + 3600000),
      later = new Date(Date.now() + 7200000);
    const plan = (jobId: number, name: string, more = {}) => ({
      jobId,
      name,
      type: "daily" as const,
      createdBy: colleague.id,
      ...more,
    });
    const [lateRun, soonRun, paused, , groupRun, , used, orphan] = await db
      .insert(schedules)
      .values([
        plan(direct.id, "Later", { nextRunAt: later }),
        plan(pinned.id, "Soon", { nextRunAt: soon }),
        plan(direct.id, "Paused", { enabled: false, nextRunAt: soon }),
        plan(healthy.id, "Healthy plan", { nextRunAt: soon }),
        plan(grouped.id, "Group plan", { nextRunAt: soon }),
        plan(done.id, "Ran once", { type: "once", enabled: false, lastRunAt: new Date("2026-01-03") }),
        plan(direct.id, "Used once", { type: "once", enabled: false, lastRunAt: new Date("2026-01-02") }),
        plan(cancelled.id, "Orphan", { nextRunAt: soon, lastRunAt: new Date("2026-01-01") }),
      ])
      .returning();
    const definition = (name: string, targetRouterIds: unknown, targetGroupIds: unknown = []) => ({
      name,
      targetRouterIds,
      targetGroupIds,
      scriptCode: "PRIVATE_COMMAND",
      inputs: [{ name: "PRIVATE_INPUT", kind: "text" }],
    });
    const [mine, theirs, left] = await db
      .insert(templates)
      .values([
        { createdBy: admin.id, definition: definition("My template", [edge.id]) },
        { createdBy: colleague.id, definition: definition("PRIVATE_TITLE", [edge.id], [empty.id]) },
        { createdBy: 9000, definition: definition("PRIVATE_TITLE", [edge.id]) },
        { createdBy: admin.id, retiredAt: new Date(), definition: definition("Retired", [edge.id]) },
        // Unreadable target lists are not evidence of a removed device.
        { createdBy: admin.id, definition: definition("Unreadable", "PRIVATE_LIST", { a: 1 }) },
      ])
      .returning();

    let userId = admin.id,
      token = false;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      if (token) Object.assign(req, { apiTokenAuth: { userId, tokenId: 1 } });
      else req.session = { userId } as typeof req.session;
      next();
    });
    app.use((await import("../src/routes/scoped.js")).scopedGuard);
    app.use((await import("../src/routes/device-removal.js")).default);
    app.use((await import("../src/routes/saved-targets.js")).default);
    app.use(((error, _req, res, _next) =>
      res.status(error.status ?? 500).json({ error: "Denied" })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const origin = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    async function check(query = "", status = 200) {
      const response = await fetch(`${origin()}/saved-targets/unresolved${query}`);
      const content = await response.text();
      expect(response.status, content).toBe(status);
      expect(content).not.toMatch(
        /PRIVATE_|scriptCode|excelData|rollout|definition|ipAddress|192\.0\.2|createdBy|ssh/i,
      );
      if (response.ok) expect(response.headers.get("cache-control")).toContain("no-store");
      return JSON.parse(content) as UnresolvedTargetPage;
    }
    async function remove(id: number) {
      const send = async (path: string, body: object) => {
        const response = await fetch(`${origin()}/routers/${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        expect(response.status).toBe(200);
        return (await response.json()) as { revision: string };
      };
      const { revision } = await send("delete-preview", { routerIds: [id] });
      await send("delete-confirm", { routerIds: [id], revision });
    }
    const labels = (page: UnresolvedTargetPage) => page.items.map((row) => `${row.kind} ${row.id}`);
    const stored = async () =>
      JSON.stringify(
        await Promise.all(
          [jobs, schedules, templates, groups, routers].map((table) => db.select().from(table).orderBy(sql`1`)),
        ),
      );
    try {
      expect(await check()).toMatchObject({ view: "removed", total: 0, page: 1, pages: 1, items: [] });
      expect(await check("?view=history")).toMatchObject({ total: 0, items: [] });

      await remove(edge.id);
      // A run that already started keeps its original targets.
      const [running] = await db
        .insert(jobs)
        .values(saved("Running", [edge.id], [], { status: "running" }))
        .returning();
      const before = await stored();
      const audited = (await db.select().from(auditLogTable)).length;

      // Current records: the next start first, then paused schedules, jobs and templates.
      const current = await check();
      const gone = { missing: 1, ids: [edge.id] };
      const job = ({ id, name }: typeof direct, editable = true) => ({
        id,
        name,
        status: "scheduled",
        editable,
      });
      const emptySite = { empty: 1, emptyNames: ["Empty site"], removed: 0, removedIds: [] };
      expect(current).toMatchObject({ view: "removed", total: 9, page: 1, pages: 1 });
      expect(Date.now() - Date.parse(String(current.checkedAt))).toBeLessThan(10000);
      expect(current.items).toEqual([
        {
          kind: "schedule",
          id: soonRun.id,
          name: "Soon",
          enabled: true,
          nextRunAt: soon.toISOString(),
          editable: true,
          job: job(pinned, false),
          devices: { saved: 1, ...gone },
        },
        {
          kind: "schedule",
          id: lateRun.id,
          name: "Later",
          enabled: true,
          nextRunAt: later.toISOString(),
          editable: true,
          job: job(direct),
          devices: { saved: 2, ...gone },
        },
        {
          kind: "schedule",
          id: paused.id,
          name: "Paused",
          enabled: false,
          nextRunAt: soon.toISOString(),
          editable: true,
          job: job(direct),
          devices: { saved: 2, ...gone },
        },
        {
          kind: "job",
          id: pinned.id,
          name: "Reviewed plan",
          editable: false,
          job: job(pinned, false),
          devices: { saved: 1, ...gone },
        },
        {
          kind: "job",
          id: mixed.id,
          name: "Mixed",
          editable: true,
          job: job(mixed),
          devices: { saved: 2, ...gone },
          groups: { saved: 2, ...emptySite },
        },
        {
          kind: "job",
          id: direct.id,
          name: "Direct",
          editable: true,
          job: job(direct),
          devices: { saved: 2, ...gone },
        },
        // Nobody can open a deleted account's template, and another account's
        // template names its editor but not itself.
        { kind: "template", id: left.id, editable: false, devices: { saved: 1, ...gone } },
        {
          kind: "template",
          id: theirs.id,
          editable: false,
          owner: "colleague-fixture",
          devices: { saved: 1, ...gone },
          groups: { saved: 1, ...emptySite },
        },
        {
          kind: "template",
          id: mine.id,
          name: "My template",
          editable: true,
          devices: { saved: 1, ...gone },
        },
      ]);

      // Records whose only problem is a group never claim a removed device.
      const groupOnly = await check("?view=groups");
      expect(labels(groupOnly)).toEqual([`schedule ${groupRun.id}`, `job ${grouped.id}`]);
      for (const row of groupOnly.items) {
        expect(row.devices).toEqual({ saved: 1, missing: 0, ids: [] });
        expect(row.groups).toEqual({
          saved: 5,
          empty: 2,
          emptyNames: ["Empty site", "Smart idle"],
          removed: 1,
          removedIds: [9001],
        });
      }

      // History holds started runs and schedules that cannot start another one.
      const history = await check("?view=history");
      expect(history.total).toBe(6);
      expect(labels(history).slice(0, 3).sort()).toEqual(
        [running, done, cancelled].map(({ id }) => `job ${id}`).sort(),
      );
      expect(history.items.slice(3).map((row) => row.name)).toEqual(["Ran once", "Used once", "Orphan"]);
      for (const row of history.items) {
        expect(row.editable).toBe(false);
        expect(row.job?.editable).toBe(false);
        expect(row.groups).toBeUndefined();
      }
      expect(history.items.find((row) => row.id === used.id && row.kind === "schedule")?.job?.status).toBe(
        "scheduled",
      );
      expect(history.items.at(-1)).toMatchObject({ id: orphan.id, job: { status: "cancelled" } });

      // A colleague sees the same records but only their own template name and editor.
      userId = colleague.id;
      const shared = await fetch(`${origin()}/saved-targets/unresolved`);
      const other = (await shared.json()) as UnresolvedTargetPage;
      expect(labels(other)).toEqual(labels(current));
      expect(other.items.filter((row) => row.kind === "template")).toMatchObject([
        { id: left.id, editable: false },
        { id: theirs.id, editable: true, name: "PRIVATE_TITLE" },
        { id: mine.id, editable: false, owner: "admin-fixture" },
      ]);
      expect(JSON.stringify(other)).not.toContain("My template");

      // Only a signed-in administrator can read any of it, on every request.
      await db.insert(accessRules).values({
        userId: scoped.id,
        grants: [{ type: "device", id: edge.id, operations: ["view", "run"] }],
      });
      for (const id of [operator.id, scoped.id]) {
        userId = id;
        for (const query of ["", "?view=groups", "?view=history", "?view=unknown"]) await check(query, 403);
      }
      userId = 0;
      await check("", 401);
      userId = admin.id;
      token = true;
      await check("", 403);
      token = false;
      for (const query of [
        "?view=all",
        "?view=removed&view=history",
        "?page=0",
        "?page=1e1",
        "?page=1&page=2",
        "?page=99999999",
        "?deviceId=1",
      ])
        await check(query, 400);

      expect(await stored()).toBe(before);
      expect(await db.select().from(auditLogTable)).toHaveLength(audited);

      // The check follows current inventory. A device added again has a new ID,
      // so only restoring the original one resolves the saved targets.
      const { id: _id, ...details } = edge;
      const [replacement] = await db.insert(routers).values(details).returning();
      expect(replacement.id).not.toBe(edge.id);
      expect((await check()).total).toBe(9);
      await db.delete(routers).where(eq(routers.id, replacement.id));
      await db.insert(routers).values(edge);
      expect((await check()).total).toBe(0);
      expect((await check("?view=history")).total).toBe(0);
      expect(labels(await check("?view=groups"))).toEqual([
        `schedule ${groupRun.id}`,
        `job ${grouped.id}`,
        `job ${mixed.id}`,
        `template ${theirs.id}`,
      ]);
      // The unfinished run would now block the removal, so let it finish.
      await db.update(jobs).set({ status: "completed" }).where(eq(jobs.id, running.id));
      await remove(edge.id);
      expect((await check()).total).toBe(9);

      // Editing a job clears it and its schedules. Retiring clears a template.
      await db.update(jobs).set({ targetRouterIds: [branch.id] }).where(inArray(jobs.id, [direct.id, mixed.id]));
      await db.update(templates).set({ retiredAt: new Date() }).where(eq(templates.id, mine.id));
      expect(labels(await check())).toEqual([
        `schedule ${soonRun.id}`,
        `job ${pinned.id}`,
        `template ${left.id}`,
        `template ${theirs.id}`,
      ]);

      // A long list is bounded, complete and stable across pages, and a page
      // past the end returns the last one. Odd saved values cannot break it.
      const wide = Array.from({ length: 30 }, (_, i) => 5000 + i);
      await db
        .insert(jobs)
        .values(Array.from({ length: 41 }, (_, i) => saved(`Many ${i}`, [...wide, branch.id, 1.5, "PRIVATE_ID"])));
      const pages = [await check(), await check("?page=2"), await check("?page=3")];
      expect(pages.map((page) => page.items.length)).toEqual([20, 20, 5]);
      for (const page of pages) expect(page).toMatchObject({ total: 45, pages: 3 });
      expect(new Set(pages.flatMap(labels)).size).toBe(45);
      expect(pages[1].items[0].devices).toEqual({ saved: 33, missing: 32, ids: wide.slice(0, 10) });
      expect({ ...(await check("?page=900")), checkedAt: 0 }).toEqual({ ...pages[2], checkedAt: 0 });

      // Never return a shorter list when group membership cannot be verified.
      await db.update(groups).set({ smartRules: { match: "PRIVATE_RULE" } }).where(eq(groups.id, idle.id));
      await check("", 503);
      await db.update(groups).set({ smartRules: smart("Nothing") }).where(eq(groups.id, idle.id));
      await check();
      await db.update(users).set({ role: "operator" }).where(eq(users.id, admin.id));
      await check("", 403);
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
