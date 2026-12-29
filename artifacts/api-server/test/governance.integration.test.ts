import { it, expect, vi } from "vitest";
import { checkNextActions } from "./next-actions-cases.js";
import { checkDeviceAccess } from "./device-access-cases.js";
import { eq, sql } from "drizzle-orm";
import express from "express";
import type { AddressInfo } from "node:net";
const execute = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ success: true, output: "fixture", connectionLog: "", attemptCount: 1 }),
);
vi.mock("../src/lib/ssh.js", async (original) => ({
  ...(await original<object>()),
  executeSSH: execute,
  connectSSH: vi.fn(() => {
    throw new Error("No connections in tests");
  }),
}));
vi.mock("../src/lib/effective-creds.js", () => ({
  resolveEffectiveCreds: async () => ({ username: "fixture", password: "unused" }),
}));
vi.mock("../src/lib/alerts.js", async (original) => ({ ...(await original<object>()), emitAlert: vi.fn() }));
const verifyUpgrade=vi.hoisted(()=>vi.fn());
vi.mock('../src/lib/upgrade-runner.js',()=>({runTask:verifyUpgrade}));
// All identities and data are synthetic. Never target a shared database.
it.skipIf(!process.env.GOVERNANCE_TEST_DB)(
  "enforces operation scope, independent review, schedules, token ceilings and policy evidence",
  async () => {
    const url = new URL(process.env.GOVERNANCE_TEST_DB!);
    if (
      url.pathname !== "/governance_test" ||
      url.hostname !== "localhost" ||
      !url.searchParams.get("host")?.startsWith("/tmp/")
    )
      throw Error("Temporary local database required");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable: users,
      routersTable: routers,
      routerGroupsTable: groups,
      groupRoutersTable: links,
      apiTokensTable: tokens,
      changeReviews: reviews,
      jobTasksTable: tasks,
      batchJobsTable: jobs,
      schedulesTable: schedules,
      goldenConfigsTable: gold,
      configBackupsTable: backups,
      policyChecks: checks,
    } = await import("@workspace/db");
    const { apiTokenAuth, generateApiToken } = await import("../src/lib/api-token-auth.js");
    const { scheduleGate } = await import("../src/lib/governance/schedules.js");
    const { canDispatch } = await import("../src/lib/governance/reviews.js");
    const label = "gov-" + Date.now();
    const [admin, owner, checker] = await db
      .insert(users)
      .values(
        ["admin", "owner", "checker"].map((name) => ({
          username: label + name,
          role: name === "admin" ? ("admin" as const) : ("operator" as const),
          passwordHash: "fixture",
        })),
      )
      .returning();
    const [a, b, c] = await db
      .insert(routers)
      .values(
        ["first", "second", "restricted"].map((name, i) => ({
          name: label + name,
          sshUsername: "fixture",
          ipAddress: `192.0.2.${i + 1}`,
        })),
      )
      .returning();
    const [group] = await db.insert(groups).values({ name: label }).returning();
    await db.insert(links).values([a, b].map((r) => ({ groupId: group.id, routerId: r.id })));
    const [baseline] = await db
      .insert(gold)
      .values({ groupId: group.id, name: label, content: "set name=alpha comment=sample password=sensitive" })
      .returning();
    const app = express();
    app.use(express.json());
    let who = admin.id;
    app.use((req, _res, next) => {
      req.session = (who ? { userId: who } : {}) as typeof req.session;
      next();
    });
    app.use(apiTokenAuth);
    app.use((await import("../src/routes/index.js")).default);
    app.use(((err, _req, res, _next) => {
      if (!err.status) console.error("fixture failure", err.cause?.message ?? err.message?.slice(0, 120));
      res.status(err.status ?? 500).json({ error: err.status ?? 500 });
    }) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const api = async (path: string, body?: unknown, method = body ? "POST" : "GET", bearer?: string) => {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, data: (await res.json()) as any };
    };
    try {
      await checkNextActions(api, (id) => { who = id; }, admin.id, owner.id, checker.id, a.id, c.id);
      const grant = (userId: number, ops: string[], save = true) =>
        api("governance/access", {
          userId,
          grants: ops.length ? [{ type: "group", id: group.id, operations: ops }] : [],
          save,
        });
      const op = ["view", "health", "run", "compliance"];
      expect(
        (await grant(owner.id, op, false)).data.devices.find((x: any) => x.id === c.id).operations,
      ).toEqual([]);
      expect((await grant(owner.id, op)).status).toBe(200);
      await grant(checker.id, ["view", "review"]);
      expect((await grant(admin.id, [])).status).toBe(403);
      expect((await api(`users/${admin.id}`, undefined, "DELETE")).status).toBe(409);
      expect((await api(`users/${admin.id}`, { role: "operator" }, "PUT")).status).toBe(409);
      expect((await api("governance/settings", { jobs: true, upgrades: true, hours: 2 }, "PUT")).status).toBe(
        200,
      );
      expect((await api('admin/terminals/terminal%3A1%3A99',undefined,'DELETE')).status).toBe(404);
      expect((await api('routers/%31')).status).toBe(403);
      const tok = generateApiToken();
      await db
        .insert(tokens)
        .values({ name: "test", tokenHash: tok.hash, prefix: tok.prefix, userId: owner.id, scope: "read" });
      expect((await api("routers", undefined, "GET", tok.token)).status).toBe(400);
      who = 0;
      expect((await api("routers", undefined, "GET", tok.token)).data).toHaveLength(2);
      expect((await api("jobs", {}, "POST", tok.token)).status).toBe(403);
      who = owner.id;
      for (const path of [
        `routers/${c.id}`,
        `fleet/devices/${c.id}`,
        "jobs/output-search",
        "tasks/parked/stream",
        "audit",
        "upgrades",
        "fleet/summary",
        `routers/${a.id}/terminal`,
      ])
        expect((await api(path)).status, path).toBe(403);
      expect((await api(`fleet/devices/${a.id}`)).status).toBe(200);
      const change = {
        name: "fixture",
        scriptCode: "show fixture",
        targetRouterIds: [a.id],
        targetGroupIds: [],
        autoConfirm: true,
      };
      expect((await api("jobs", { ...change, targetRouterIds: [c.id] })).status).toBe(403);
      const submitted = await api("jobs", change);
      expect(submitted.status).toBe(202);
      const id = submitted.data.reviewId;
      expect(id).toBeTruthy();
      expect(execute).not.toHaveBeenCalled();
      expect((await api("jobs")).data.length).toBe(1);
      expect((await api(`jobs/${submitted.data.id}/export`)).status).toBe(403);
      const act = (action: string, key = id) =>
        api("governance/decision", { id: key, action, reason: "fixture approved" });
      expect((await act("approve")).status).toBe(403);
      who = checker.id;
      expect((await api(`governance/reviews/${id}`)).data.targets[0].change).toBe("show fixture");
      expect((await Promise.all([act("approve"), act("approve")])).map((x) => x.status).sort()).toEqual([
        200, 403,
      ]);
      who = admin.id;
      await grant(checker.id, []);
      who = owner.id;
      expect((await act("release")).status).toBe(403);
      expect(execute).not.toHaveBeenCalled();
      who = admin.id;
      await grant(checker.id, ["view", "review"]);
      who = owner.id;
      expect((await act("release")).status).toBe(200);
      expect((await act("release")).status).toBe(409);
      await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
      const second = (await api("jobs", change)).data;
      await db.update(jobs).set({ scriptCode: "changed" }).where(eq(jobs.id, second.id));
      who = checker.id;
      expect((await act("approve", second.reviewId)).status).toBe(409);
      who = owner.id;
      expect((await act("withdraw", second.reviewId)).status).toBe(200);
      const third = (await api("jobs", change)).data;
      await db
        .update(reviews)
        .set({ expiresAt: new Date(0) })
        .where(eq(reviews.id, third.reviewId));
      who = checker.id;
      expect((await act("approve", third.reviewId)).status).toBe(409);
      const [template] = await db
        .insert(jobs)
        .values({
          ...change,
          createdBy: owner.id,
          status: "scheduled",
          targetRouterIds: [],
          targetGroupIds: [group.id],
        })
        .returning();
      const [s] = await db
        .insert(schedules)
        .values({
          name: label,
          jobId: template.id,
          createdBy: owner.id,
          type: "once",
          scheduledAt: new Date(),
          nextRunAt: new Date(),
        })
        .returning();
      expect(await scheduleGate(s, template)).toBe(true);
      const r = (await db.select().from(reviews).where(eq(reviews.requester, owner.id))).find(
        (x) => x.state === "pending",
      )!;
      expect((await act("approve", r.id)).status).toBe(200);
      who = owner.id;
      await db.update(schedules).set({ name: "changed" }).where(eq(schedules.id, s.id));
      expect((await act("release", r.id)).status).toBe(409);
      await db.update(schedules).set({ name: s.name }).where(eq(schedules.id, s.id));
      await db.insert(links).values({ groupId: group.id, routerId: c.id });
      expect((await act("release", r.id)).status).toBe(409);
      expect((await act("withdraw", r.id)).status).toBe(200);
      expect(execute).toHaveBeenCalledTimes(1);
      who = admin.id;
      // Upgrade requests do not even create a runnable upgrade until released.
      const [otherAdmin] = await db
        .insert(users)
        .values({ username: label + "other", role: "admin", passwordHash: "unused" })
        .returning();
      const upgrade = await api("upgrades", {
        name: label,
        routerIds: [a.id],
        groupIds: [],
        preBackup: true,
      });
      expect(upgrade.status).toBe(202);
      expect((await act("approve", upgrade.data.reviewId)).status).toBe(403);
      who = otherAdmin.id;
      expect((await act("approve", upgrade.data.reviewId)).status).toBe(200);
      who = admin.id;
      const allowed:boolean[]=[];
      verifyUpgrade.mockImplementation(async(run:any,task:any)=>{
        allowed.push(await canDispatch(run.id,a.id,true),await canDispatch(run.id,b.id,true));
        await db.execute(sql`update upgrade_tasks set status='success' where id=${task.id}`);
      });
      const released = await act("release", upgrade.data.reviewId);
      expect(released.status).toBe(200);
      await vi.waitFor(()=>expect(allowed).toEqual([true,false]));
      const [old] = await db
        .insert(jobs)
        .values({ ...change, createdBy: admin.id, status: "failed", totalTasks: 1, failedTasks: 1 })
        .returning();
      await db.insert(tasks).values({
        jobId: old.id,
        routerId: b.id,
        routerName: b.name,
        routerIp: b.ipAddress,
        status: "failed",
        resolvedScript: "retry fixture",
      });
      const plan = await api(`jobs/${old.id}/retry-preview`);
      const retry = await api(`jobs/${old.id}/retry`, { revision: plan.data.revision, mode: "failed" });
      expect(retry.status).toBe(202);
      who = checker.id;
      expect((await api(`governance/reviews/${retry.data.reviewId}`)).data.targets[0].change).toBe(
        "retry fixture",
      );
      expect((await act("reject", retry.data.reviewId)).status).toBe(200);
      who = admin.id;
      expect((await act("release", retry.data.reviewId)).status).toBe(409);
      // No command left this process: a rejected, withdrawn or expired
      // review must not consume the original task's single-use retry claim.
      const retryAgain = async () => {
        const fresh = await api(`jobs/${old.id}/retry-preview`);
        expect(fresh.data.devices[0].exclusion).toBeNull();
        return api(`jobs/${old.id}/retry`, { revision: fresh.data.revision, mode: "failed" });
      };
      const afterRejection = await retryAgain();
      expect(afterRejection.status).toBe(202);
      expect((await act("withdraw", afterRejection.data.reviewId)).status).toBe(200);
      const afterWithdrawal = await retryAgain();
      expect(afterWithdrawal.status).toBe(202);
      await db
        .update(reviews)
        .set({ expiresAt: new Date(0) })
        .where(eq(reviews.id, afterWithdrawal.data.reviewId));
      await api("governance");
      const afterExpiry = await retryAgain();
      expect(afterExpiry.status).toBe(202);
      await act("withdraw", afterExpiry.data.reviewId);
      await db
        .update(tasks)
        .set({ resolvedScript: "sensitive password field" })
        .where(eq(tasks.jobId, old.id));
      const rejectedBeforeQueue = await retryAgain();
      expect(rejectedBeforeQueue.status).toBe(400);
      expect((await api(`jobs/${old.id}/retry-preview`)).data.devices[0].exclusion).toBeNull();
      const [empty] = await db
        .insert(groups)
        .values({ name: label + "-empty" })
        .returning();
      const [emptyJob] = await db
        .insert(jobs)
        .values({
          ...change,
          name: label + "-empty",
          createdBy: admin.id,
          status: "scheduled",
          targetRouterIds: [],
          targetGroupIds: [empty.id],
        })
        .returning();
      const reviewCount = async () =>
        (await db.select({ id: reviews.id }).from(reviews).where(eq(reviews.requester, admin.id))).length;
      const before = await reviewCount();
      for (const enabled of [false, true]) {
        await api("governance/settings", { jobs: enabled, upgrades: true, hours: 2 }, "PUT");
        const [slot] = await db
          .insert(schedules)
          .values({
            name: label + "-slot",
            type: "interval",
            intervalMinutes: 30,
            nextRunAt: new Date(Date.now() - 1000),
            createdBy: admin.id,
            jobId: emptyJob.id,
          })
          .returning();
        expect(await scheduleGate(slot, emptyJob)).toBe(true);
        const [advanced] = await db.select().from(schedules).where(eq(schedules.id, slot.id));
        expect(advanced.enabled).toBe(true);
        expect(+advanced.nextRunAt!).toBeGreaterThan(Date.now());
        expect(advanced.lastOutcome).toContain("Skipped");
        expect(await reviewCount()).toBe(before);
        expect(await db.select().from(jobs).where(eq(jobs.name, emptyJob.name))).toHaveLength(1);
      }
      const write = generateApiToken();
      const [issued] = await db
        .insert(tokens)
        .values({
          name: "auto",
          tokenHash: write.hash,
          prefix: write.prefix,
          userId: owner.id,
          scope: "write",
        })
        .returning();
      who = 0;
      const held = await api("jobs", change, "POST", write.token);
      expect(held.status).toBe(202);
      who = admin.id;
      expect((await act("approve", held.data.reviewId)).status).toBe(200);
      await db.update(tokens).set({ revokedAt: new Date() }).where(eq(tokens.id, issued.id));
      who = owner.id;
      expect((await act("release", held.data.reviewId)).status).toBe(403);
      expect(execute).toHaveBeenCalledTimes(1);
      who = admin.id;
      const def = {
        name: label,
        goldenId: baseline.id,
        maxAgeHours: 24,
        required: ["name"],
        ignore: ["comment"],
        exceptions: [
          { id: c.id, until: new Date(Date.now() + 3600000).toISOString(), reason: "maintenance" },
        ],
      };
      const policy = (action: string, fields: object = {}) =>
        api("governance/policies", { action, ...fields });
      expect((await policy("preview", { definition: def })).data.map((x: any) => x.status)).toEqual([
        "unknown",
        "unknown",
        "exempt",
      ]);
      await db.insert(backups).values(
        [a, b].map((d) => ({
          routerId: d.id,
          routerName: d.name,
          routerIp: d.ipAddress,
          kind: "manual" as const,
          content: `set name=${d.id === a.id ? "alpha" : "beta"} comment=other password=sensitive`,
        })),
      );
      const saved = await policy("save", { definition: def });
      expect(saved.data.map((x: any) => x.status)).toEqual(["compliant", "noncompliant", "exempt"]);
      expect(JSON.stringify(saved.data)).not.toContain("sensitive");
      const alerts = await api("fleet/inbox?kind=alerts");
      expect(alerts.status).toBe(200);
      expect(
        alerts.data.items.some((row: any) => row.href.includes(`/governance?tab=findings&device=${b.id}`)),
      ).toBe(true);
      const info = (await api("governance")).data;
      const p = info.policies.find((x: any) => x.definition.name === label);
      await db
        .update(checks)
        .set({ validUntil: new Date(0) })
        .where(eq(checks.routerId, c.id));
      who = owner.id;
      const scoped = (await api("governance")).data;
      expect(scoped.policies).toEqual([]);
      expect(scoped.findings.find((x: any) => x.routerId === c.id).status).toBe("unknown");
      expect((await policy("retire", { id: p.id, revision: 1 })).status).toBe(403);
      who = admin.id;
      expect(
        (await policy("save", { id: p.id, revision: 1, definition: { ...def, ignore: [] } })).data[0].status,
      ).toBe("noncompliant");
      await db.execute(sql`delete from group_routers where group_id=${group.id} and router_id=${b.id}`);
      await db.update(checks).set({checkedAt:new Date(0)}).where(eq(checks.routerId,b.id));
      const size=async()=> (await db.select({id:checks.id}).from(checks).where(eq(checks.policyId,p.id))).length;
      const count=await size();
      await (await import('../src/lib/governance/compliance.js')).refreshPolicies();
      expect(await size()).toBe(count);
      expect((await api('fleet/inbox?kind=alerts')).data.items.some((row:any)=>row.href.endsWith(`findings&device=${b.id}`))).toBe(false);
      expect((await policy("retire", { id: p.id, revision: 2 })).status).toBe(200);
      expect((await api("governance/history")).data.length).toBeGreaterThanOrEqual(6);
      const calls = execute.mock.calls.length;
      await checkDeviceAccess(api, (id) => { who = id; }, admin.id);
      expect(execute).toHaveBeenCalledTimes(calls);
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  120000,
);
