import express from "express";
import { eq, sql } from "drizzle-orm";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";

// Keep dispatch transactions real, but never let the fixture pump device work.
vi.mock("../src/lib/operations/worker.js", () => ({ pump: vi.fn() }));
it.skipIf(!process.env.OCCURRENCE_TEST_DB)(
  "keeps one evidence-only occurrence across ticks, reviews, failures, gaps and restarts",
  async () => {
    const url = new URL(process.env.OCCURRENCE_TEST_DB!);
    if (
      url.pathname !== "/occurrence_test" ||
      url.hostname !== "localhost" ||
      !url.searchParams.get("host")?.startsWith("/tmp/")
    )
      throw Error("Requires isolated occurrence_test");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      batchJobsTable: jobs,
      schedulesTable: s,
      scheduleOccurrences: h,
      usersTable,
      routersTable,
      routerGroupsTable,
      accessRules,
      changeReviews: reviews,
      jobTasksTable: tasks,
      workQueue: q,
    } = await import("@workspace/db");
    const { setSetting } = await import("../src/lib/app-settings.js");
    const { tick } = await import("../src/lib/scheduler.js");
    const gates = await import("../src/lib/governance/schedules.js");
    const [owner, other, admin] = await db
      .insert(usersTable)
      .values(
        ["one", "two", "admin"].map((username) => ({
          username,
          passwordHash: "unused",
          role: username === "admin" ? ("admin" as const) : ("operator" as const),
        })),
      )
      .returning();
    const [router] = await db
      .insert(routersTable)
      .values({ name: "Fixture", ipAddress: "192.0.2.1", sshUsername: "unused" })
      .returning();
    const [group] = await db.insert(routerGroupsTable).values({ name: "Empty" }).returning();
    const start = Date.parse("2035-01-01T22:50:00Z");
    const at = (minutes: number) => new Date(start + minutes * 60000);
    const now = (minutes: number) => vi.setSystemTime(at(minutes));
    vi.useFakeTimers({ toFake: ["Date"] });
    now(12);
    async function create(
      minutes: number,
      kind: "empty" | "device" | "window" | "denied" = "device",
      interval?: number,
    ) {
      const [job] = await db
        .insert(jobs)
        .values({
          createdBy: kind === "denied" ? other.id : owner.id,
          status: "scheduled",
          name: "Fixture",
          scriptCode: "PRIVATE_SCRIPT",
          targetRouterIds: kind === "empty" ? [] : [router.id],
          targetGroupIds: kind === "empty" ? [group.id] : [],
          rollout:
            kind === "window"
              ? {
                  settings: {
                    window: { zone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], start: "07:00", end: "08:00" },
                  },
                }
              : null,
        })
        .returning();
      const [schedule] = await db
        .insert(s)
        .values({
          name: "Nightly",
          createdBy: owner.id,
          jobId: job.id,
          type: interval ? "interval" : "once",
          intervalMinutes: interval,
          nextRunAt: at(minutes),
          lastOutcome: "PRIVATE_OLD_NOTE",
        })
        .returning();
      return { schedule, job };
    }
    let actor = owner.id;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.session = { userId: actor } as typeof req.session;
      next();
    });
    app.use((await import("../src/routes/schedules.js")).default);
    app.use(((err, _req, res, _next) => {
      res.status(err.status ?? 500).json({ error: "Unavailable" });
    }) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    async function read(id: number | string, query = "", status = 200) {
      const result = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/schedules/${id}/history${query}`,
      );
      const body = await result.json();
      expect(result.status, JSON.stringify(body).slice(0, 100)).toBe(status);
      expect(JSON.stringify(body)).not.toMatch(
        /PRIVATE_|192\.0\.2\.1|scriptCode|routerId|scope|digest|password/i,
      );
      if (status === 200) expect(result.headers.get("cache-control")).toContain("no-store");
      return body;
    }
    const list = async (id: number) => (await read(id)).items;
    try {
      const { schedule: empty } = await create(0, "empty", 5);
      const { schedule: closed } = await create(12, "window");
      const { schedule: denied } = await create(12, "denied");
      expect(await read(empty.id)).toMatchObject({ items: [], total: 0, retainedFrom: null });
      await tick();
      expect((await list(closed.id))[0]).toMatchObject({
        status: "skipped",
        explanation: expect.stringContaining("window was closed"),
        jobId: null,
      });
      expect((await list(denied.id))[0]).toMatchObject({
        status: "skipped",
        explanation: expect.stringContaining("permissions"),
      });
      const events = await list(empty.id);
      expect(events.map((r: { status: string }) => r.status)).toEqual(["missed", "missed", "skipped"]);
      expect(events[2]).toMatchObject({
        plannedAt: at(0).toISOString(),
        observedAt: at(12).toISOString(),
        startedAt: null,
        jobId: null,
        explanation: expect.stringContaining("No devices"),
      });
      expect((await read(empty.id, "?from=2035-01-02&to=2035-01-02&zone=Europe%2FBerlin")).total).toBe(1);
      expect((await read(empty.id, "?from=2035-01-02")).total).toBe(0);
      expect((await read(empty.id, "?status=missed")).total).toBe(2);
      expect(await db.select().from(q)).toHaveLength(0);
      await db.update(s).set({ enabled: false }).where(eq(s.id, empty.id));
      for (const invalid of [
        "?page=1.5",
        "?page=2&page=3",
        "?page=0",
        "?status=bad",
        "?unknown=x",
        "?from=2035-02-29",
        "?from=2035-02-02&to=2034-01-01",
        "?zone=Bad%2FTZ",
      ])
        await read(empty.id, invalid, 400);
      await read("2abc", "", 400);
      actor = other.id;
      await read(empty.id, "", 404);
      actor = 0;
      await read(empty.id, "", 401);
      actor = admin.id;
      expect(await list(empty.id)).toHaveLength(3);
      actor = owner.id;
      const waiting = await create(12, "device", 5);
      await setSetting("review_requirements", { jobs: true, hours: 24, upgrades: false });
      await Promise.all([tick(), tick()]);
      const [review] = await list(waiting.schedule.id);
      expect(review).toMatchObject({
        status: "review",
        startedAt: null,
        reviewId: expect.any(Number),
        jobId: expect.any(Number),
      });
      expect(await db.select().from(reviews)).toHaveLength(1);
      const setReview = (state: string) =>
        db.update(reviews).set({ state, reason: "PRIVATE_COMMENT" }).where(eq(reviews.id, review.reviewId));
      await setReview("approved");
      await db
        .update(reviews)
        .set({ expiresAt: new Date(0) })
        .where(eq(reviews.id, review.reviewId));
      expect((await list(waiting.schedule.id))[0].status).toBe("approved");
      expect((await db.select().from(reviews))[0].state).toBe("approved"); // no expiry sweep on GET
      await db
        .update(reviews)
        .set({ expiresAt: at(120) })
        .where(eq(reviews.id, review.reviewId));
      now(17);
      await tick();
      expect((await list(waiting.schedule.id))[0]).toMatchObject({
        status: "skipped",
        previous: true,
        jobId: review.jobId,
        startedAt: null,
        reviewId: null,
      });
      expect(await db.select().from(q)).toHaveLength(0);
      await setReview("rejected");
      expect((await list(waiting.schedule.id))[1].status).toBe("rejected");
      await db.insert(accessRules).values({ userId: owner.id, grants: [] });
      await read(waiting.schedule.id, "", 404);
      await db.delete(accessRules).where(eq(accessRules.userId, owner.id));
      await db.update(s).set({ enabled: false }).where(eq(s.id, waiting.schedule.id));
      await setSetting("review_requirements", { jobs: false, hours: 24, upgrades: false });
      const regular = await create(17);
      const attempt = vi.spyOn(gates, "scheduleGate").mockRejectedValueOnce(new Error("PRIVATE_ERROR"));
      await tick();
      attempt.mockRestore();
      expect((await list(regular.schedule.id))[0].status).toBe("deferred");
      now(18);
      await tick();
      const [queued] = await list(regular.schedule.id);
      expect(queued).toMatchObject({
        status: "queued",
        jobId: regular.job.id,
        explanation: expect.stringContaining("earlier scheduler check failed"),
      });
      await gates.scheduleGate(regular.schedule, regular.job);
      expect(await list(regular.schedule.id)).toHaveLength(1);
      expect(await db.select().from(q)).toHaveLength(1);
      await db
        .update(tasks)
        .set({ startedAt: at(19), errorMessage: "PRIVATE_TASK" })
        .where(eq(tasks.jobId, queued.jobId));
      expect((await list(regular.schedule.id))[0]).toMatchObject({
        status: "running",
        startedAt: at(19).toISOString(),
        explanation: expect.stringContaining("60 seconds after the check"),
      });
      await db.update(jobs).set({ status: "failed", failedTasks: 1 }).where(eq(jobs.id, queued.jobId));
      expect((await list(regular.schedule.id))[0].status).toBe("failed");
      // A resumed schedule can retain an old cursor. Do not count the
      // disabled period as missed or redirect dispatch to a new slot.
      const paused = await create(0, "empty", 5);
      for (const enabled of [false, true]) {
        const res = await fetch(
          `http://127.0.0.1:${(server.address() as AddressInfo).port}/schedules/${paused.schedule.id}`,
          {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ enabled }),
          },
        );
        expect(res.status).toBe(200);
      }
      const backlog = await create(-20000, "empty", 1);
      await tick();
      expect(await list(paused.schedule.id)).toEqual([
        expect.objectContaining({
          status: "skipped",
          plannedAt: at(0).toISOString(),
        }),
      ]);
      const retained = await read(backlog.schedule.id);
      expect(retained).toMatchObject({ total: 500, pages: 50, pageSize: 10 });
      expect(retained.items[0].plannedAt).toBe(at(17).toISOString());
      const last = await read(backlog.schedule.id, "?page=999");
      expect(last.page).toBe(50);
      expect(await read(backlog.schedule.id, "?status=skipped&page=50")).toMatchObject({ page: 1, total: 1 });
      await db.delete(s).where(eq(s.id, backlog.schedule.id));
      expect(await db.select().from(h).where(eq(h.scheduleId, backlog.schedule.id))).toHaveLength(0);
      // Reload the scheduler with a fresh pool. A committed slot stays put.
      vi.resetModules();
      const restarted = await import("@workspace/db");
      try {
        await (await import("../src/lib/scheduler.js")).tick();
        expect(await list(regular.schedule.id)).toHaveLength(1);
        expect(await db.select().from(q)).toHaveLength(1);
      } finally {
        if (restarted.pool !== pool) await restarted.pool.end();
      }
      expect((await db.execute(sql`select count(*)::int n from work_queue`)).rows[0].n).toBe(1);
    } finally {
      server.close();
      vi.useRealTimers();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
