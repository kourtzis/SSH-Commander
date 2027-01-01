import { expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import express from "express";
import type { AddressInfo } from "node:net";
const execute = vi.hoisted(() =>
  vi.fn(async () => ({ success: true, output: "fixture", connectionLog: "", attemptCount: 1 })),
);
vi.mock("../src/lib/ssh.js", async (original) => ({
  ...(await original<object>()),
  executeSSH: execute,
  connectSSH: () => {
    throw Error("No SSH in tests");
  },
}));
vi.mock("../src/lib/effective-creds.js", () => ({
  resolveEffectiveCreds: async () => ({ username: "fixture", password: "unused" }),
}));
vi.mock("../src/lib/alerts.js", () => ({ emitAlert: vi.fn() }));
vi.mock("../src/lib/backups.js", () => ({ runBackupForRouter: vi.fn(async () => ({ ok: true })) }));
it.skipIf(!process.env.QUEUE_TEST_DB)(
  "serializes competing claims, preserves uncertain outcomes and guards output retention",
  async () => {
    const url = new URL(process.env.QUEUE_TEST_DB!);
    if (
      url.pathname !== "/queue_test" ||
      url.hostname !== "localhost" ||
      !url.searchParams.get("host")?.startsWith("/tmp/")
    )
      throw Error("Use a disposable socket-only queue_test database");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      workQueue: q,
      usersTable: users,
      routersTable: routers,
      batchJobsTable: jobs,
      jobTasksTable: tasks,
      routerGroupsTable: groups,
      schedulesTable: schedules,
      outputArchive,
    } = await import("@workspace/db");
    const { enqueue, owner, queueBackups } = await import("../src/lib/operations/queue.js");
    const { claim, capacity, reserveTerminal } = await import("../src/lib/operations/claims.js");
    const { recover, settle } = await import("../src/lib/operations/settle.js");
    // The server loads this before its worker starts. Without it, two jobs can
    // race to load it here and one fails before it reaches the device.
    await import("../src/routes/jobs.js");
    const { pump, stopWorker } = await import("../src/lib/operations/worker.js");
    const { tick } = await import("../src/lib/scheduler.js");
    const { setSetting } = await import("../src/lib/app-settings.js");
    const label = "worker-" + Date.now();
    const [admin, op] = await db
      .insert(users)
      .values([
        { username: label, role: "admin", passwordHash: "unused" },
        { username: label + "-op", role: "operator", passwordHash: "unused" },
      ])
      .returning();
    const devices = await db
      .insert(routers)
      .values(
        Array.from({ length: 8 }, (_, i) => ({
          name: label + i,
          ipAddress: `192.0.2.${i + 1}`,
          sshUsername: "fixture",
        })),
      )
      .returning();
    const [group] = await db.insert(groups).values({ name: label }).returning();
    const [a, b, c] = devices;
    await db.execute(
      sql`insert into group_routers(group_id,router_id) values(${group.id},${a.id}),(${group.id},${b.id})`,
    );
    let who = op.id;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).session = { userId: who };
      next();
    });
    app.use((await import("../src/routes/operations.js")).default);
    app.use(((e: any, _req, res, _next) => {
      res.status(e.status ?? 500).json({ error: e.status });
    }) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const api = async (path = "", body?: object) => {
      const res = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/operations${path}`,
        {
          method: body ? "POST" : "GET",
          headers: { "content-type": "application/json" },
          body: body ? JSON.stringify(body) : undefined,
        },
      );
      return { status: res.status, data: (await res.json()) as any };
    };
    const run = async (ds: typeof devices, rollout?: object) => {
      const [job] = await db
        .insert(jobs)
        .values({
          name: label,
          rollout,
          scriptCode: "fixture",
          targetRouterIds: ds.map((r) => r.id),
          createdBy: admin.id,
          totalTasks: ds.length,
          status: "running",
        })
        .returning();
      await db
        .insert(tasks)
        .values(
          ds.map((r) => ({ jobId: job.id, routerName: r.name, routerIp: r.ipAddress, routerId: r.id })),
        );
      await db.transaction((tx) => enqueue(tx, "job", job.id));
      return db
        .select()
        .from(q)
        .where(and(eq(q.kind, "job"), eq(q.runKey, String(job.id))))
        .orderBy(q.id);
    };
    const read = async (id: number) => (await db.select().from(q).where(eq(q.id, id)))[0];
    try {
      expect((await api()).status).toBe(403);
      expect((await api("/support")).status).toBe(403);
      who = admin.id;
      const options = { global: 2, groups: [{ id: group.id, limit: 1 }], paused: false };
      await setSetting("work_limits", options);
      for (const stale of [false, true]) {
        const [x, y] = await run([a, c], {
          settings: { strategy: "parallel", stopAt: 1, preBackup: true },
          batch: 0,
          events: [],
        });
        const cap = await capacity();
        expect((await claim(x.id, cap))?.prep).toBe(true);
        expect((await claim(y.id, cap))?.prep).toBe(true);
        if (stale) {
          await db
            .update(q)
            .set({ heartbeat: new Date(0) })
            .where(eq(q.id, x.id));
          await recover();
        } else await settle(x.id, "failed", "Backup failed");
        await settle(y.id, "prepared", "Late success");
        expect((await read(y.id)).state).toBe("completed");
        expect(await claim(y.id, cap)).toBeUndefined();
        expect((await db.select().from(tasks).where(eq(tasks.id, y.taskId!)))[0].status).toBe("skipped");
        const [job] = await db.select().from(jobs).where(eq(jobs.id, +x.runKey));
        expect(job.rollout).toMatchObject({ phase: stale ? "interrupted" : "failed" });
        expect(job.status).toBe("failed");
        await pump();
        expect(execute).not.toHaveBeenCalled();
        if (stale)
          expect((await api("", { action: "acknowledge", id: x.id, confirm: "VERIFIED" })).status).toBe(200);
      }
      const cap = await capacity(),
        rows = await run(devices),
        [first, second, third] = rows;
      const claims = await Promise.all(Array.from({ length: 6 }, () => claim(first.id, cap)));
      expect(claims.filter(Boolean)).toHaveLength(1);
      expect(await claim(second.id, cap)).toBeUndefined();
      expect((await read(second.id)).note).toContain("Group");
      expect(await reserveTerminal(a, admin.id)).toBeNull();
      expect((await claim(third.id, cap))?.item.worker).toBe(owner);
      expect(await claim(rows[3].id, cap)).toBeUndefined();
      expect((await read(rows[3].id)).note).toBe("Global limit");
      await db
        .update(tasks)
        .set({ status: "waiting_input", promptText: "prompt" })
        .where(eq(tasks.id, first.taskId!));
      await db
        .update(tasks)
        .set({ status: "success", completedAt: new Date() })
        .where(eq(tasks.id, third.taskId!));
      await recover();
      expect((await read(first.id)).state).toBe("active");
      await db
        .update(q)
        .set({ heartbeat: new Date(0), worker: "exited" })
        .where(eq(q.state, "active"));
      await Promise.all([recover(), recover()]);
      expect((await read(first.id)).state).toBe("interrupted");
      expect((await read(third.id)).state).toBe("completed");
      await settle(first.id, "done", "Late worker");
      expect((await read(first.id)).state).toBe("interrupted");
      expect(await reserveTerminal(a, admin.id)).toBeNull();
      const [lost] = await db.select().from(tasks).where(eq(tasks.id, first.taskId!));
      expect(lost.status).toBe("needs_attention");
      expect(lost.promptText).toBeNull();
      const [active] = await run([a]);
      expect(await claim(active.id, cap)).toBeUndefined();
      expect((await api("", { action: "acknowledge", id: first.id, confirm: "NO" })).status).toBe(409);
      const page = await api("?state=interrupted");
      expect(page.data.items[0].id).toBe(first.id);
      const support = await api("/support");
      expect(support.status).toBe(200);
      expect(JSON.stringify(support.data)).not.toMatch(/fixture|192\.0\.2|worker-|user|prompt|secret/i);
      await setSetting("work_limits", { ...options, paused: true });
      expect((await api("", { action: "acknowledge", id: first.id, confirm: "VERIFIED" })).status).toBe(200);
      await pump();
      expect(execute).not.toHaveBeenCalled();
      expect((await api("", { action: "limits", ...options })).status).toBe(200);
      await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(7), { timeout: 5000 });
      await vi.waitFor(async () => expect((await read(active.id)).state).toBe("completed"));
      await pump();
      expect(execute).toHaveBeenCalledTimes(7);
      await queueBackups([a.id, b.id], null, undefined, label);
      expect(await queueBackups([a.id, b.id], null, undefined, label)).toBe(0);
      await setSetting("review_requirements", { jobs: true, upgrades: false, hours: 2 });
      for (const scriptCode of ["fixture sensitive password line", "fixture"]) {
        const [template] = await db
          .insert(jobs)
          .values({
            name: label,
            scriptCode,
            status: "scheduled",
            createdBy: admin.id,
            targetRouterIds: [c.id],
          })
          .returning();
        await db.insert(schedules).values({
          name: label,
          createdBy: admin.id,
          jobId: template.id,
          type: "once",
          nextRunAt: new Date(0),
        });
      }
      await tick();
      const slots = await db
        .select()
        .from(schedules)
        .where(eq(schedules.createdBy, admin.id))
        .orderBy(schedules.id);
      expect(slots[0].lastOutcome).toContain("Skipped");
      expect(slots[0].enabled).toBe(false);
      expect(slots[1].lastOutcome).toContain("Review required");
      await setSetting("review_requirements", { jobs: false, upgrades: false, hours: 24 });
      // Two overdue ticks with no worker capacity must not accumulate
      // repeats, whether work is queued or still awaiting approval.
      await setSetting("work_limits", { ...options, paused: true });
      for (const protect of [false, true]) {
        await setSetting("review_requirements", { jobs: protect, upgrades: false, hours: 24 });
        const [template] = await db
          .insert(jobs)
          .values({
            name: label,
            scriptCode: "fixture",
            status: "scheduled",
            createdBy: admin.id,
            targetRouterIds: [c.id],
          })
          .returning();
        const [slot] = await db
          .insert(schedules)
          .values({
            name: label,
            createdBy: admin.id,
            jobId: template.id,
            type: "interval",
            intervalMinutes: 5,
            nextRunAt: new Date(Date.now() - 5000),
          })
          .returning();
        await tick();
        await db
          .update(schedules)
          .set({ nextRunAt: new Date(Date.now() - 1000) })
          .where(eq(schedules.id, slot.id));
        await tick();
        const [advanced] = await db.select().from(schedules).where(eq(schedules.id, slot.id));
        expect(advanced.lastOutcome).toContain("unfinished");
        expect(advanced.enabled).toBe(true);
        expect(+advanced.nextRunAt!).toBeGreaterThan(Date.now());
        expect(advanced.runCount).toBe(1);
        const submitted = await db
          .select()
          .from(jobs)
          .where(sql`launch_key like ${`schedule:${slot.id}:%`}`);
        expect(submitted).toHaveLength(1);
        expect(submitted[0].status).toBe(protect ? "pending" : "running");
        await db.update(schedules).set({ enabled: false }).where(eq(schedules.id, slot.id));
        if (!protect)
          await settle(
            (
              await db
                .select()
                .from(q)
                .where(and(eq(q.kind, "job"), eq(q.runKey, String(submitted[0].id))))
            )[0].id,
            "cancelled",
            "Test cancelled",
          );
      }
      await setSetting("review_requirements", { jobs: false, upgrades: false, hours: 24 });
      await setSetting("work_limits", options);
      const old = new Date(Date.now() - 100 * 86400000);
      const [history] = await db
        .insert(jobs)
        .values({
          createdBy: admin.id,
          name: label,
          scriptCode: "fixture",
          totalTasks: 2,
          status: "completed",
          completedAt: old,
        })
        .returning();
      const archived = await db
        .insert(tasks)
        .values(
          [old, new Date()].map((completedAt) => ({
            jobId: history.id,
            routerId: a.id,
            routerName: a.name,
            routerIp: a.ipAddress,
            output: "fixture result",
            status: "success" as const,
            completedAt,
          })),
        )
        .returning();
      const policy = { archiveDays: 90, purgeDays: 90, purge: false, automatic: false };
      const preview = await api("", { action: "preview", policy });
      expect(preview.data.archive).toBeGreaterThan(0);
      const apply = { action: "apply", policy, revision: preview.data.revision, confirm: "ARCHIVE" };
      expect((await api("", { ...apply, revision: "0".repeat(64) })).status).toBe(409);
      const outputs = () => db.select().from(tasks).where(eq(tasks.jobId, history.id)).orderBy(tasks.id);
      expect((await outputs())[0].output).toBe("fixture result");
      expect((await api("", apply)).status).toBe(200);
      expect((await outputs()).map((x) => x.output)).toEqual([null, "fixture result"]);
      expect((await api("", { action: "restore", id: archived[0].id, confirm: "RESTORE" })).status).toBe(200);
      expect((await outputs())[0].output).toBe("fixture result");
      await api("", apply);
      await db.update(outputArchive).set({ archivedAt: old }).where(eq(outputArchive.taskId, archived[0].id));
      const purge = { ...policy, purge: true };
      const exp = await api("", { action: "preview", policy: purge });
      expect(exp.data.purge).toBeGreaterThan(0);
      const remove = { action: "apply", policy: purge, revision: exp.data.revision, confirm: "DELETE" };
      expect((await api("", { ...remove, confirm: "ARCHIVE" })).status).toBe(409);
      expect((await api("", remove)).status).toBe(200);
      expect((await outputs())[1].output).toBe("fixture result");
    } finally {
      stopWorker();
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
