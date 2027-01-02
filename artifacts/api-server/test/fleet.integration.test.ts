// Opt-in only: run against a throwaway, schema-pushed local PostgreSQL database.
// All device and alert transports are replaced before importing any API routes.
import { expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";

const { execute, interactive } = vi.hoisted(() => ({
  execute: vi
    .fn()
    .mockResolvedValue({ success: true, output: "fixture", connectionLog: "", attemptCount: 1 }),
  interactive: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../src/lib/ssh.js", () => ({
  executeSSH: execute,
  applyTagSubstitution: () => {
    throw Error("must use original command");
  },
}));
vi.mock("../src/lib/interactive-session.js", () => ({
  interactiveSessions: { startInteractiveJob: interactive,finishRollout:vi.fn() },
}));
vi.mock("../src/lib/effective-creds.js", () => ({
  resolveEffectiveCreds: async () => ({ username: "fixture", password: "unused" }),
}));
vi.mock("../src/lib/alerts.js", () => ({ emitAlert: vi.fn() }));

it.skipIf(process.env.RUN_ISOLATED_FLEET_TESTS !== "yes")(
  "checks overview, role isolation, group changes, input mapping, retries and double submits",
  async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (
      url.pathname !== "/fleet_test" ||
      url.hostname !== "localhost" ||
      !url.searchParams.get("host")?.startsWith("/tmp/")
    ) {
      throw new Error("Use a disposable fleet_test database on a local Unix socket");
    }
    const {
      db,
      pool,
      usersTable,
      routersTable,
      batchJobsTable: jobs,
      jobTasksTable: tasks,
      routerGroupsTable,
      groupRoutersTable,
      configBackupsTable,
      goldenConfigsTable,
      driftResultsTable,
      deviceReachabilityTable,
      upgradeRunsTable,
      upgradeTasksTable,
      auditLogTable,
    } = await import("@workspace/db");
    const { default: jobRoutes } = await import("../src/routes/jobs.js");
    const { deviceOverview } = await import("../src/routes/device-overview.js");
    const prefix = `fixture-${Date.now()}`;
    const [owner, other, admin] = await db
      .insert(usersTable)
      .values(
        ["owner", "other", "admin"].map((name) => ({
          username: `${prefix}-${name}`,
          passwordHash: "unused",
          role: name === "admin" ? ("admin" as const) : ("operator" as const),
        })),
      )
      .returning();
    const app = express();
    app.use(express.json());
    // Only simulated identities from this test fixture. No real session, login, or API token.
    let actor = 0;
    app.use((req, _res, next) => {
      if (actor) req.session = { userId: actor } as typeof req.session;
      next();
    });
    app.get("/routers/:id/overview", deviceOverview);
    app.use(jobRoutes);
    app.use(((err, _req, res, _next) => {
      res.status(err.status ?? 500).end();
    }) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const api = (path: string, body?: unknown) =>
      fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`,
        body
          ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
          : {},
      );
    try {
      const devices = await db
        .insert(routersTable)
        .values(
          Array.from({ length: 6 }, (_, index) => ({
            name: `${prefix}-${index}`,
            ipAddress: `192.0.2.${index + 1}`,
            sshUsername: "hidden-username",
          })),
        )
        .returning();
      const [ok, offline, failed, removed, busy, added] = devices;
      const snapshot = (r: typeof ok) => ({ routerId: r.id, routerName: r.name, routerIp: r.ipAddress });
      const [group] = await db.insert(routerGroupsTable).values({ name: prefix }).returning();
      const settings = {
        name: prefix,
        createdBy: owner.id,
        scriptCode: "example {{row}}",
        status: "completed" as const,
        targetGroupIds: [group.id],
        timeoutSeconds: 45,
        retryCount: 2,
        retryBackoffSeconds: 7,
        totalTasks: 5,
        completedTasks: 1,
        failedTasks: 4,
        excelData: [
          { row: "skip" },
          { row: "second" },
          { row: "third" },
          { row: "IP", ROUTER_IP: failed.ipAddress },
        ],
      };
      const [source, privateJob, running] = await db
        .insert(jobs)
        .values([
          settings,
          { ...settings, createdBy: other.id, name: "private" },
          { ...settings, status: "running" },
        ])
        .returning();
      const original = await db
        .insert(tasks)
        .values(
          devices
            .slice(0, 5)
            .map((r, i) => ({
              ...snapshot(r),
              jobId: source.id,
              status: i === 0 ? ("success" as const) : ("failed" as const),
              unreachable: i === 1 ? true : null,
              resolvedScript: `example ${["skip", "second", "IP", "fourth", "fifth"][i]}`,
              output: "private-output",
            })),
        )
        .returning();
      await db.insert(tasks).values([
        { ...snapshot(ok), jobId: privateJob.id, status: "success" },
        { ...snapshot(busy), jobId: running.id, status: "running" },
      ]);
      await db.delete(routersTable).where(eq(routersTable.id, removed.id));
      // The group's only current member never belonged to the original job.
      await db.insert(groupRoutersTable).values({ groupId: group.id, routerId: added.id });
      await db.insert(configBackupsTable).values(snapshot(ok));
      const [baseline] = await db
        .insert(goldenConfigsTable)
        .values({ groupId: group.id, name: "baseline", content: "private-baseline" })
        .returning();
      await db
        .insert(driftResultsTable)
        .values({ ...snapshot(ok), goldenConfigId: baseline.id, inSync: false });
      await db
        .insert(deviceReachabilityTable)
        .values({ routerId: ok.id, day: "2026-01-01", lastCheckedAt: new Date(), lastReachable: false });
      const [upgrade] = await db.insert(upgradeRunsTable).values({ name: "fixture" }).returning();
      await db.insert(upgradeTasksTable).values({ ...snapshot(ok), runId: upgrade.id, status: "success" });
      const overviewPath = `/routers/${ok.id}/overview`;
      const previewPath = `/jobs/${source.id}/retry-preview`;
      const retryPath = `/jobs/${source.id}/retry`;
      expect((await api(overviewPath)).status).toBe(401);
      expect((await api(previewPath)).status).toBe(401);
      actor = other.id;
      expect((await api(previewPath)).status).toBe(404);
      expect((await api(retryPath, { mode: "failed", revision: "0".repeat(64) })).status).toBe(404);
      actor = admin.id;
      const all = await (await api(overviewPath)).json();
      expect(all.activity.filter((r: any) => r.kind === "job")).toHaveLength(2);
      expect((await api(previewPath)).status).toBe(200);
      actor = owner.id;
      const asked = Date.now();
      const view = await (await api(overviewPath)).json();
      expect(Date.parse(view.serverTime)).toBeGreaterThanOrEqual(asked);
      expect(Date.parse(view.serverTime)).toBeLessThanOrEqual(Date.now());
      expect(view.activity.map((r: any) => r.kind).sort()).toEqual(["backup", "drift", "job", "upgrade"]);
      expect(view.reachable).toBe(false);
      expect(view.driftedCount).toBe(1);
      expect(JSON.stringify(view)).not.toMatch(/hidden-username|private|password|resolvedScript/i);
      expect((await (await api(`/routers/${added.id}/overview`)).json()).reachable).toBeNull();
      expect((await api(`/routers/${removed.id}/overview`)).status).toBe(404);
      expect((await api(`/jobs/${running.id}/retry-preview`)).status).toBe(409);
      const preview = await (await api(previewPath)).json();
      expect(preview.devices.filter((d: any) => !d.exclusion).map((d: any) => d.name)).toEqual([
        offline.name,
        failed.name,
      ]);
      expect(execute).not.toHaveBeenCalled();
      expect(interactive).not.toHaveBeenCalled();
      const input = { revision: preview.revision, mode: "unreachable" };
      expect((await api(retryPath, { ...input, routerIds: [ok.id] })).status).toBe(400);
      await db
        .update(routersTable)
        .set({ name: `${prefix}-renamed` })
        .where(eq(routersTable.id, offline.id));
      expect((await api(retryPath, input)).status).toBe(409);
      expect(execute).not.toHaveBeenCalled();
      input.revision = (await (await api(previewPath)).json()).revision;
      const responses = await Promise.all([api(retryPath, input), api(retryPath, input)]);
      expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
      const receipt = await responses.find((r) => r.status === 201)!.json();
      await vi.waitFor(async () => {
        const child = await (await api(`/jobs/${receipt.jobId}`)).json();
        expect(child).toMatchObject({
          retryOfId: source.id,
          targetRouterIds: [offline.id],
          targetGroupIds: [],
          timeoutSeconds: 45,
          retryCount: 2,
          retryBackoffSeconds: 7,
          status: "completed",
        });
        expect(child.tasks[0].resolvedScript).toBe("example second");
      });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute.mock.calls[0][0]).toBe(offline.ipAddress);
      expect(execute.mock.calls[0][4]).toBe("example second");
      const rest = await (await api(previewPath)).json();
      const next = await (await api(retryPath, { revision: rest.revision, mode: "failed" })).json();
      await vi.waitFor(async () =>
        expect((await (await api(`/jobs/${next.jobId}`)).json()).status).toBe("completed"),
      );
      expect(execute.mock.calls.map((c) => [c[0], c[4]])).toEqual([
        [offline.ipAddress, "example second"],
        [failed.ipAddress, "example IP"],
      ]);
      const [child] = await db.select().from(jobs).where(eq(jobs.id, next.jobId));
      expect(child.excelData).toEqual([settings.excelData[3]]);
      expect((await (await api(`/jobs/${source.id}`)).json()).retryJobIds.sort()).toEqual(
        [next.jobId, receipt.jobId].sort(),
      );
      expect(await db.select().from(tasks).where(eq(tasks.jobId, source.id)).orderBy(tasks.id)).toEqual(
        original,
      );
      const [audit] = await db
        .select()
        .from(auditLogTable)
        .where(eq(auditLogTable.resourceId, String(next.jobId)));
      expect(audit.details).toMatchObject({ sourceJobId: source.id, retryJobId: next.jobId, mode: "failed" });
      const [manual] = await db
        .insert(jobs)
        .values({ ...settings, autoConfirm: false, status: "failed", totalTasks: 1 })
        .returning();
      await db
        .insert(tasks)
        .values({ ...snapshot(failed), jobId: manual.id, status: "failed", resolvedScript: "saved command" });
      interactive.mockImplementationOnce(async (_id:unknown,_targets:unknown,_script:unknown,_data:unknown,_auto:unknown,rows:{id:number}[])=>{
        await db.update(tasks).set({status:'success',completedAt:new Date()}).where(eq(tasks.id,rows[0].id));
      });
      const { revision } = await (await api(`/jobs/${manual.id}/retry-preview`)).json();
      expect((await api(`/jobs/${manual.id}/retry`, { revision, mode: "failed" })).status).toBe(201);
      await vi.waitFor(()=>expect(interactive).toHaveBeenCalledTimes(1));
      expect(interactive.mock.calls[0][7].get(failed.id)).toBe("saved command");
      await vi.waitFor(async()=>expect((await db.select().from(jobs).where(eq(jobs.id,interactive.mock.calls[0][0])))[0].status).toBe('completed'));
      expect(execute).toHaveBeenCalledTimes(2);
    } finally {
      server.close();
      await pool.end();
    }
  },
  20000,
);
