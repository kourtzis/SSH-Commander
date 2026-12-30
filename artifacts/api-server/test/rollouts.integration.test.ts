// ROLLOUT_TEST_DB must point to an isolated, schema-pushed database: this
// test simulates process death and intentionally runs the startup reaper.
import { expect, it, vi } from "vitest";
import express from "express";
import { eq } from "drizzle-orm";
import type { AddressInfo } from "node:net";
import type { JobBlueprint, RolloutStatus } from "@workspace/api-zod";
const { execute, backup, interactive } = vi.hoisted(() => ({
  execute: vi.fn(),
  backup: vi.fn(),
  interactive: vi.fn(),
}));
vi.mock("../src/lib/ssh.js", () => ({ executeSSH: execute, detectFailureSignals: () => null }));
vi.mock("../src/lib/interactive-session.js", () => ({
  interactiveSessions: { startInteractiveJob: interactive, hasJob: () => false, finishRollout: () => {} },
}));
vi.mock("../src/lib/effective-creds.js", () => ({
  resolveEffectiveCreds: async () => ({ username: "fixture", password: "unused" }),
}));
vi.mock("../src/lib/backups.js", () => ({ runBackupForRouter: backup }));
vi.mock("../src/lib/alerts.js", () => ({ emitAlert: vi.fn() }));
it.skipIf(!process.env.ROLLOUT_TEST_DB)(
  "uses live membership, immutable snapshots, batch gates, scheduled rechecks and stop-safe interruption",
  async () => {
    const url = new URL(process.env.ROLLOUT_TEST_DB!);
    if (
      url.pathname !== "/rollout_test" ||
      url.hostname !== "localhost" ||
      !url.searchParams.get("host")?.startsWith("/tmp/")
    )
      throw Error("Requires isolated local rollout_test database");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      usersTable,
      routersTable: routers,
      groupSubgroupsTable,
      routerGroupsTable,
      jobTasksTable: tasks,
      batchJobsTable: jobs,
      schedulesTable: schedules,
      deviceReachabilityTable: reach,
      pool,
    } = await import("@workspace/db");
    const prefix = `automation-${Date.now()}`;
    const [owner, other, admin] = await db
      .insert(usersTable)
      .values(
        ["a", "b", "admin"].map((name) => ({
          username: prefix + name,
          role: name === "admin" ? ("admin" as const) : ("operator" as const),
          passwordHash: "unused",
        })),
      )
      .returning();
    const [a, b, c] = await db
      .insert(routers)
      .values(
        [1, 2, 3].map((n) => ({
          name: prefix + n,
          ipAddress: `192.0.2.${n}`,
          model: prefix,
          osVersion: "test-7",
          sshUsername: "fixture",
        })),
      )
      .returning();
    await db
      .insert(reach)
      .values({ routerId: a.id, lastCheckedAt: new Date(), lastReachable: false, day: "2026-11-10" });
    const app = express();
    let actor = owner.id;
    app.use(express.json());
    app.use((req, _res, next) => {
      req.session = { userId: actor } as typeof req.session;
      next();
    });
    app.use(
      (await import("../src/routes/templates.js")).default,
      (await import("../src/routes/groups.js")).default,
      (await import("../src/routes/schedules.js")).default,
      (await import("../src/routes/jobs.js")).default,
    );
    app.use(((err, _req, res, _next) => {
      res.status(err.status ?? 500).json({ error: err.message });
    }) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    async function api(path: string, data?: unknown, status = 200, method = data ? "POST" : "GET") {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: data ? JSON.stringify(data) : undefined,
      });
      const body = await res.json();
      expect(res.status, JSON.stringify(body).slice(0, 260)).toBe(status);
      return body;
    }
    try {
      const smartRules = {
        match: "all",
        rules: [
          { field: "model", value: prefix },
          { field: "osVersion", value: "TEST" },
          { field: "backupOlderDays", value: "?" },
          { field: "drift", value: "?" },
        ],
      };
      const preview = await api("/smart-groups/preview", {
        ...smartRules,
        rules: [...smartRules.rules, { field: "reachable", value: "false" }],
      });
      expect(preview.devices.map((d: { id: number }) => d.id)).toEqual([a.id]);
      await api("/smart-groups", { name: prefix, smartRules }, 403);
      actor = admin.id;
      const group = await api("/smart-groups", { name: prefix, smartRules });
      await api("/smart-groups", { id: group.id, name: prefix + " edited", smartRules });
      expect((await api(`/groups/${group.id}`)).routers).toHaveLength(3);
      await api(`/groups/${group.id}/members`, { type: "router", memberId: b.id }, 400);
      const [parent] = await db
        .insert(routerGroupsTable)
        .values({ name: prefix + " parent" })
        .returning();
      await db.insert(groupSubgroupsTable).values({ parentGroupId: parent.id, childGroupId: group.id });
      actor = owner.id;
      const definition: JobBlueprint = {
        name: prefix,
        scriptCode: "fixture {{value}}",
        inputs: [{ name: "value", kind: "number" }],
        targetRouterIds: [a.id, a.id],
        targetGroupIds: [parent.id, group.id],
        autoConfirm: true,
        timeoutSeconds: 10,
        retryCount: 0,
        retryBackoffSeconds: 0,
        settings: {
          strategy: "staged",
          canary: 1,
          batchSize: 2,
          stopAt: 1,
          requireContinue: true,
          delaySeconds: 0,
          preBackup: false,
          validateContains: "saved",
          notify: "none",
        },
      };
      const row = await api("/job-templates", { definition });
      const base = `/job-templates/${row.id}`;
      const input = { revision: 1, values: { value: "23" } };
      const review = await api(base + "/preview", input);
      expect(review.devices.map((r: { id: number }) => r.id)).toEqual([a.id, b.id, c.id]);
      const body = () => ({ ...input, fingerprint: review.fingerprint, requestId: crypto.randomUUID() });
      actor = other.id;
      await api(base + "/preview", input, 404);
      actor = owner.id;
      const scheduledAt = new Date(Date.now() + 3600000);
      const schedule = await api(base + "/start", {
        ...body(),
        scheduledAt: scheduledAt.toISOString(),
        intervalMinutes: 30,
      });
      const calendar = `/schedules/calendar?year=${scheduledAt.getFullYear()}&month=${scheduledAt.getMonth() + 1}&day=${scheduledAt.getDate()}`;
      expect(
        (await api(calendar)).entries.some((s: { scheduleId: number }) => s.scheduleId === schedule.scheduleId),
      ).toBe(true);
      actor = other.id;
      expect(await api(calendar)).toMatchObject({ entries: [], total: 0, dayTotal: 0 });
      actor = owner.id;
      const getSchedule = async () =>
        (await db.select().from(schedules).where(eq(schedules.id, schedule.scheduleId)))[0];
      const read = async (id: number) => (await db.select().from(jobs).where(eq(jobs.id, id)))[0];
      const phase = async (id: number, value: string) =>
        vi.waitFor(async () => expect(((await read(id)).rollout as RolloutStatus).phase).toBe(value), {
          timeout: 3500,
        });
      const snapshot = await read(schedule.id);
      const { dispatchScheduled } = await import("../src/lib/template-launch.js");
      await db.update(routers).set({ model: null }).where(eq(routers.id, c.id));
      await api(base + "/start", body(), 409);
      const next = new Date(+scheduledAt + 1800000);
      expect(await dispatchScheduled(await getSchedule(), snapshot, scheduledAt, next)).toBeUndefined();
      expect((await getSchedule()).lastOutcome).toContain("Targets changed");
      expect(execute).not.toHaveBeenCalled();
      await db.update(routers).set({ model: prefix }).where(eq(routers.id, c.id));
      execute.mockResolvedValue({ success: true, output: "saved", connectionLog: "", attemptCount: 1 });
      const first = body();
      const run = await api(base + "/start", first);
      await api(base + "/start", first, 409);
      await phase(run.id, "awaiting continue");
      expect(execute).toHaveBeenCalledTimes(1);
      const cmd = (id: number, action: string, status = 200) =>
        api(`/jobs/${id}/rollout`, { batch: 1, action }, status);
      actor = other.id;
      await cmd(run.id, "continue", 403);
      actor = owner.id;
      await cmd(run.id, "pause");
      await cmd(run.id, "continue", 409);
      await cmd(run.id, "resume");
      await cmd(run.id, "continue");
      await phase(run.id, "completed");
      expect(execute).toHaveBeenCalledTimes(3);
      await api(`/jobs/${run.id}/rerun`, {}, 409);
      const cancelled = await api(base + "/start", body());
      await phase(cancelled.id, "awaiting continue");
      await cmd(cancelled.id, "cancel");
      await phase(cancelled.id, "cancelled");
      expect((await api(`/jobs/${cancelled.id}`)).tasks.map((t: { status: string }) => t.status)).toEqual([
        "success",
        "skipped",
        "skipped",
      ]);
      execute.mockResolvedValueOnce({ success: true, output: "unexpected", connectionLog: "" });
      const failed = await api(base + "/start", body());
      await phase(failed.id, "failed");
      expect((await read(failed.id)).failedTasks).toBe(1);
      expect(execute).toHaveBeenCalledTimes(5);
      const changed = await api(base + "/start", body());
      await phase(changed.id, "awaiting continue");
      await db.update(routers).set({ sshPort: 2222 }).where(eq(routers.id, c.id));
      await cmd(changed.id, "continue");
      await phase(changed.id, "failed");
      expect(execute).toHaveBeenCalledTimes(6);
      await db.update(routers).set({ sshPort: 22 }).where(eq(routers.id, c.id));
      await api("/job-templates", {
        ...row,
        definition: {
          ...definition,
          scriptCode: "updated {{value}}",
          settings: { ...definition.settings, preBackup: true },
        },
      });
      await api(base + "/start", body(), 409);
      const revised = { ...input, revision: 2 };
      const newPlan = await api(base + "/preview", revised);
      backup.mockResolvedValue({ ok: false });
      const blocked = await api(base + "/start", { ...body(), ...revised, fingerprint: newPlan.fingerprint });
      await phase(blocked.id, "failed");
      expect(backup).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenCalledTimes(6);
      await api(base, undefined, 200, "DELETE");
      await api(base + "/preview", revised, 404);
      const occurrence = await getSchedule();
      const scheduled = await dispatchScheduled(occurrence, snapshot, next, null);
      expect(await dispatchScheduled(occurrence, snapshot, next, null)).toBeUndefined();
      await phase(scheduled!, "awaiting continue");
      expect((await read(scheduled!)).scriptCode).toBe("fixture 23");
      expect(execute).toHaveBeenCalledTimes(7);
      await (await import("../src/lib/startup-reaper.js")).reapOrphanedJobs();
      await phase(scheduled!, "awaiting continue");
      expect(
        (await db.select().from(tasks).where(eq(tasks.jobId, scheduled!)).orderBy(tasks.id)).map(
          (t) => t.status,
        ),
      ).toEqual(["success", "pending", "pending"]);
      expect(execute).toHaveBeenCalledTimes(7);
      await cmd(scheduled!,"continue");
      await phase(scheduled!,"completed");expect(execute).toHaveBeenCalledTimes(9);
      actor = admin.id;
      const removal = await api("/groups/delete-preview", { groupIds: [group.id] });
      await api(`/groups/${group.id}`, { revision: removal.groups[0].revision }, 200, "DELETE");
    } finally {
      server.close();
      await new Promise((r) => setTimeout(r, 700));
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  20000,
);
