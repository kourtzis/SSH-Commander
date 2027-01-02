import { checkCalendar } from "./calendar-cases.js";
import { expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { eq, and } from "drizzle-orm";
import type { BookDraft, JobBlueprint } from "@workspace/api-zod";
const ssh = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/ssh.js", async (orig) => ({
  ...(await orig<object>()),
  executeSSH: ssh,
  connectSSH: () => {
    throw new Error("No live devices");
  },
}));
vi.mock("../src/lib/effective-creds.js", () => ({
  resolveEffectiveCreds: async () => ({ username: "fixture", password: "unused" }),
}));
vi.mock("../src/lib/alerts.js", () => ({ emitAlert: vi.fn() }));
it.skipIf(!process.env.CHANGE_TEST_DB)(
  "reconciles a held change, separate approval, batch failure, recovery and scoped evidence",
  async () => {
    const url = new URL(process.env.CHANGE_TEST_DB!);
    if (
      url.pathname !== "/change_test" ||
      url.hostname !== "localhost" ||
      !url.searchParams.get("host")?.startsWith("/tmp/")
    )
      throw Error("Use a disposable socket-only change_test database");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable: users,
      routersTable,
      jobTemplatesTable,
      changes,
      deviceReachabilityTable: reach,
      changeReviews: reviews,
      accessRules,
      workQueue: q,
      alertEventsTable,
    } = await import("@workspace/db");
    const { advance, advanceDue } = await import("../src/lib/orchestration/engine.js");
    const { inspect, decide, expireReviews } = await import("../src/lib/governance/reviews.js");
    const { access } = await import("../src/lib/governance/access.js");
    const { pump, stopWorker } = await import("../src/lib/operations/worker.js");
    const { setSetting } = await import("../src/lib/app-settings.js");
    const prefix = "sample" + Date.now();
    const [owner, reviewer, delegate] = await db
      .insert(users)
      .values(
        ["operator", "admin", "operator"].map((role, i) => ({
          role: role as "operator" | "admin",
          username: prefix + i,
          passwordHash: "unused",
        })),
      )
      .returning();
    const routers = await db
      .insert(routersTable)
      .values(
        [1, 2].map((i) => ({
          name: prefix + i,
          ipAddress: `192.0.2.${i + 50}`,
          vendor: "MikroTik",
          sshUsername: "fixture",
        })),
      )
      .returning();
    const ids = routers.map((r) => r.id);
    const values = new Map<string, string>(routers.map((r) => [r.ipAddress, "original"]));
    const sent: string[] = [];
    let fail = "";
    ssh.mockImplementation(
      async (ip: string, _port: number, _u: string, _p: string, command: string, options: any) => {
        const capture = command === "/export";
        if (!capture) {
          if (!(await options.authorize())) throw Error("Not permitted");
          sent.push(command);
          if (ip !== fail) values.set(ip, command.split("=")[1]);
        }
        return {
          success: ip !== fail || capture,
          output: capture
            ? `/system identity\nset name=${values.get(ip)}\n/other\npassword=NEVER-EXPORT`
            : "fixture",
          connectionLog: "private log",
          attemptCount: 1,
        };
      },
    );
    const settings: JobBlueprint["settings"] = {
      strategy: "staged",
      canary: 1,
      batchSize: 1,
      delaySeconds: 0,
      stopAt: 1,
      requireContinue: true,
      notify: "none",
      preBackup: false,
      validateContains: "fixture",
    };
    const definition: JobBlueprint = {
      name: "Identity",
      autoConfirm: true,
      timeoutSeconds: 30,
      retryBackoffSeconds: 1,
      retryCount: 0,
      settings,
      scriptCode: "/system identity set name={{prefix}}-{{node}}",
      inputs: [
        { name: "prefix", kind: "text" },
        { name: "node", kind: "number" },
      ],
      targetRouterIds: ids,
      targetGroupIds: [],
    };
    const [template] = await db
      .insert(jobTemplatesTable)
      .values({ createdBy: owner.id, definition })
      .returning();
    const draft: BookDraft = {
      title: "Site labels",
      templateId: template.id,
      revision: 1,
      bindings: [
        { name: "prefix", source: "input" },
        { name: "node", source: "id" },
      ],
      steps: ["health", "backup", "review", "change", "validate", "notify", "stop"],
      failure: "hold",
      age: 60,
      checkPolicy: false,
      verifyBackup: true,
    };
    let who = owner.id;
    const app = express();
    app.use(express.json());
    app.use((req, _r, next) => {
      (req as any).session = { userId: who };
      next();
    });
    app.use((await import("../src/routes/orchestration.js")).default);
    app.use(((e: any, _req, res, _next) => {
      res.status(500).json({ error: e.message });
    }) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const api = async (path: string, body?: any, status = 200) => {
      const res = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/orchestration${path}`,
        body
          ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
          : {},
      );
      const data = (await res.json()) as any;
      expect(res.status, String(data.error)).toBe(status);
      return data;
    };
    const wait = (fn: () => Promise<void>) => vi.waitFor(fn, { timeout: 6000, interval: 80 });
    const at = async (id: number) => (await db.select().from(changes).where(eq(changes.id, id)))[0];
    const until = async (id: number, state: string) => {
      await wait(async () => {
        await pump();
        await advance(id);
        expect((await at(id)).state).toBe(state);
      });
      return at(id);
    };
    try {
      await api(
        "/books",
        { definition: { ...draft, steps: ["review", "change", "review", "validate"] } },
        400,
      );
      const book = await api("/books", { definition: draft });
      const v = await api("/books", { baseId: book.id, definition: draft });
      expect(v.version).toBe(2);
      await api("/books", { baseId: book.id, definition: draft }, 409);
      const dry = { bookId: v.id, values: { prefix: "site" } };
      expect((await api("/preview", { ...dry, values: {} })).missing.length).toBe(2);
      await api("/preview", { ...dry, values: { prefix: "site", node: "20" } }, 400);
      const preview = await api("/preview", dry);
      expect(preview.devices[1].after).toContain("site-" + ids[1]);
      expect(ssh).not.toHaveBeenCalled();
      const start = async (sourceId?: number) => {
        const x = { ...dry, sourceId, values: { prefix: sourceId ? "restore" : "site" } };
        const p = await api("/preview", x);
        return (await api("/submit", { ...x, fingerprint: p.fingerprint, requestKey: crypto.randomUUID() }))
          .id;
      };
      await checkCalendar(
        api,
        (id) => {
          who = id;
        },
        owner.id,
        reviewer.id,
        definition,
        draft,
        dry,
      );
      expect(ssh).not.toHaveBeenCalled();
      const id = await start();
      expect((await at(id)).state).toBe("held");
      expect(ssh).not.toHaveBeenCalled();
      await db.insert(reach).values(
        ids.map((routerId) => ({
          routerId,
          day: "2026-12-29",
          lastCheckedAt: new Date(),
          lastReachable: true,
        })),
      );
      const path = `/changes/${id}`;
      await api(path, { action: "retry" });
      const c = await until(id, "review");
      expect(sent).toHaveLength(0);
      const rid = c.reviewId!;
      const { reapOrphanedJobs } = await import("../src/lib/startup-reaper.js");
      await reapOrphanedJobs();
      await advanceDue();
      expect((await at(id)).reviewId).toBe(rid);
      const details = await inspect(await access(reviewer), rid);
      expect(details.targets[0].before).toContain("original");
      expect(JSON.stringify(details)).not.toContain("NEVER-EXPORT");
      await expect(decide(owner, rid, "approve", "self")).rejects.toThrow();
      await decide(reviewer, rid, "approve", "Reviewed");
      await setSetting("work_limits", { global: 3, groups: [], paused: true });
      await decide(owner, rid, "release", "");
      await reapOrphanedJobs();
      await advanceDue();
      await advanceDue();
      expect(sent).toHaveLength(0);
      const rows = await db
        .select()
        .from(q)
        .where(and(eq(q.kind, "job"), eq(q.runKey, String(c.jobId))));
      expect(rows).toHaveLength(2);
      who = reviewer.id;
      await api(path, { action: "pause", batch: 0 });
      await api(path, { action: "resume", batch: 0 }, 403);
      who = owner.id;
      await setSetting("work_limits", { global: 3, groups: [], paused: false });
      await pump();
      expect(sent).toHaveLength(0);
      // Pause once claim() commits but before the real worker enters
      // transport. Verify that this is not treated as expired approval.
      const claims = await import("../src/lib/operations/claims.js");
      const originalClaim = claims.claim;
      let pausedBetween = false;
      const gate = vi.spyOn(claims, "claim").mockImplementation(async (workId, cap) => {
        const result = await originalClaim(workId, cap);
        if (result && !result.stop && result.item.runKey === String(c.jobId) && !pausedBetween) {
          pausedBetween = true;
          await api(path, { action: "pause", batch: 1 });
        }
        return result;
      });
      await api(path, { action: "resume", batch: 0 });
      await wait(async () => {
        expect(pausedBetween).toBe(true);
        const [ticket] = await db
          .select()
          .from(q)
          .where(eq(q.id, rows.find((r) => r.batch === 1)!.id));
        expect(ticket.state).toBe("blocked");
        expect(ticket.worker).toBeNull();
        expect((await at(id)).paused).toBe(true);
      });
      gate.mockRestore();
      expect(sent).toHaveLength(0);
      await api(path, { action: "resume", batch: 1 });
      const next = async (s: string) =>
        wait(async () => {
          await pump();
          expect((await api(s)).phase).toBe("awaiting continue");
        });
      await next(path);
      expect(sent).toHaveLength(1);
      fail = routers[1].ipAddress;
      await api(path, { action: "continue", batch: 1 });
      await until(id, "failed");
      fail = "";
      expect(sent).toHaveLength(2);
      await api(path, { action: "note", text: "Restricted free text" });
      await api(path, { action: "snapshot", text: "Ticket number" });
      const report = JSON.stringify(await api(path + "/report"));
      expect(report).toContain("failed");
      expect(report).not.toMatch(
        /Restricted free text|Ticket number|private log|NEVER-EXPORT|192\.0\.2\.|site-|system identity/,
      );
      const retry = await start(id);
      const recovery = await until(retry, "review");
      expect(recovery.reviewId).not.toBe(rid);
      expect(sent).toHaveLength(2);
      await decide(reviewer, recovery.reviewId!, "approve", "Fresh review");
      await decide(owner, recovery.reviewId!, "release", "");
      await next(`/changes/${retry}`);
      // A fresh backup from an already-changed canary should not
      // invalidate the pending second device's approved baseline.
      const { runBackupForRouter } = await import("../src/lib/backups.js");
      const captured = await runBackupForRouter(routers[0], "manual", owner.id);
      expect(captured.ok).toBe(true);
      expect(captured.unchanged).toBe(false);
      await api(`/changes/${retry}`, { action: "continue", batch: 1 });
      await until(retry, "completed");
      expect(sent).toHaveLength(4);
      expect(
        (await api(`/changes/${retry}`)).snapshots.some((x: any) =>
          x.devices.every((d: any) => d.status === "verified"),
        ),
      ).toBe(true);
      expect(
        await db
          .select()
          .from(alertEventsTable)
          .where(eq(alertEventsTable.entityKey, `change:${retry}`)),
      ).toHaveLength(1);
      const expired = await until(await start(), "review");
      await db
        .update(reviews)
        .set({ expiresAt: new Date(0) })
        .where(eq(reviews.id, expired.reviewId!));
      await expireReviews();
      await until(expired.id, "expired");

      // A scoped requester can still see these devices but can no longer
      // author this runbook. The request remains visible and can be closed.
      const scoped = await until(await start(), "review");
      const scopedId = scoped.reviewId!;
      await inspect(await access(reviewer), scopedId);
      await db.insert(accessRules).values({
        userId: owner.id,
        grants: ids.map((id) => ({ type: "device", id, operations: ["view", "run"] })),
      });
      await expect(inspect(await access(reviewer), scopedId)).rejects.toMatchObject({ status: 409 });
      await expect(inspect(await access(owner), scopedId)).rejects.toMatchObject({ status: 409 });
      await expect(inspect(await access(delegate), scopedId)).rejects.toMatchObject({ status: 403 });
      await expect(decide(reviewer, scopedId, "approve", "Checked")).rejects.toThrow();
      await decide(reviewer, scopedId, "reject", "Requester access changed");
      await until(scoped.id, "rejected");
      await db.delete(accessRules).where(eq(accessRules.userId, owner.id));

      const revoked = await until(await start(), "review");
      await decide(reviewer, revoked.reviewId!, "approve", "Checked");
      await db.insert(accessRules).values({ userId: owner.id, grants: [] });
      await expect(inspect(await access(owner), revoked.reviewId!)).rejects.toMatchObject({ status: 403 });
      await expect(inspect(await access(reviewer), revoked.reviewId!)).rejects.toMatchObject({ status: 409 });
      await expect(decide(owner, revoked.reviewId!, "release", "")).rejects.toThrow();
      await api(path, undefined, 403);
      await db.delete(accessRules).where(eq(accessRules.userId, owner.id));
      await db
        .update(routersTable)
        .set({ name: prefix + "changed" })
        .where(eq(routersTable.id, ids[0]));
      await expect(decide(owner, revoked.reviewId!, "release", "")).rejects.toThrow();
      await decide(owner, revoked.reviewId!, "withdraw", "");
      await advance(revoked.id);
      who = reviewer.id;
      await api("/topology", { action: "link", a: ids[0], b: ids[1], label: "Installed trunk" });
      await api("/topology", { action: "site", a: ids[0], label: "North" });
      // The map has its own 15-minute limit. A plan keeps the age it asks for.
      const { topology } = await import("../src/lib/orchestration/inventory.js");
      const { facts } = await import("../src/lib/orchestration/plan.js");
      const checked = (id: number, minutes: number) =>
        db
          .update(reach)
          .set({ lastCheckedAt: new Date(Date.now() - minutes * 60000) })
          .where(eq(reach.routerId, id));
      await checked(ids[0], 14);
      await checked(ids[1], 16);
      const shown = (await topology(await access(reviewer))).devices;
      expect(ids.map((id) => shown.find((d) => d.id === id)?.health)).toEqual(["reachable", "stale"]);
      const planned = await facts(ids, 30, owner.id);
      expect(ids.map((id) => planned.get(id)?.health)).toEqual(["reachable", "reachable"]);
      await checked(ids[0], 0);
      await checked(ids[1], 0);
      await db
        .insert(accessRules)
        .values({ userId: delegate.id, grants: [{ type: "device", id: ids[0], operations: ["view"] }] });
      who = delegate.id;
      const map = await api("/topology");
      expect(map.devices).toHaveLength(1);
      expect(map.devices[0]).toMatchObject({ site: "North", health: "restricted" });
      expect(map.links).toHaveLength(0);
      await api("/topology", { action: "site", a: ids[0], label: "Wrong" }, 403);
      who = owner.id;
      const plan = await api("/preview", dry);
      const scheduled = await api("/submit", {
        ...dry,
        due: new Date(Date.now() + 60000).toISOString(),
        requestKey: crypto.randomUUID(),
        fingerprint: plan.fingerprint,
      });
      await advanceDue();
      expect((await at(scheduled.id)).state).toBe("scheduled");
      await api(`/changes/${scheduled.id}`, { action: "cancel" });
      expect((await at(scheduled.id)).state).toBe("cancelled");
      expect(sent).toHaveLength(4);
      // A due occurrence can be claimed by only one tick. Stop at a failed
      // policy gate, post one scoped notification, and never enqueue a command.
      const stopped = await api("/books", { definition: { ...draft, failure: "notify", checkPolicy: true } });
      const input = { ...dry, bookId: stopped.id };
      const snapshot = await api("/preview", input);
      const request = {
        ...input,
        due: new Date(Date.now() + 60000).toISOString(),
        requestKey: crypto.randomUUID(),
        fingerprint: snapshot.fingerprint,
      };
      const receipt = await api("/submit", request);
      await api("/submit", request, 409);
      await db
        .update(changes)
        .set({ due: new Date(0) })
        .where(eq(changes.id, receipt.id));
      await Promise.all([advanceDue(), advanceDue()]);
      expect((await at(receipt.id)).state).toBe("stopped");
      expect(
        await db
          .select()
          .from(alertEventsTable)
          .where(eq(alertEventsTable.entityKey, `change:${receipt.id}`)),
      ).toHaveLength(1);
      const expiring = await until(await start(), "review");
      await decide(reviewer, expiring.reviewId!, "approve", "Checked");
      await decide(owner, expiring.reviewId!, "release", "");
      await next(`/changes/${expiring.id}`);
      expect(sent).toHaveLength(5);
      await db
        .update(reviews)
        .set({ expiresAt: new Date(0) })
        .where(eq(reviews.id, expiring.reviewId!));
      await api(`/changes/${expiring.id}`, { action: "continue", batch: 1 });
      await until(expiring.id, "failed");
      expect(sent).toHaveLength(5);
      // Simulate a device that stops for input during a managed rollout. The
      // controller must unblock the real worker, not just update the banner.
      const waiting = await until(await start(), "review");
      const { stuckPrompts } = await import("../src/lib/stuck-prompts.js");
      let parked = 0;
      const aborted = vi.fn();
      ssh.mockImplementationOnce(async (_ip, _port, _user, _pass, _command, options) => {
        const task = options.taskContext;
        const result = new Promise((resolve) => {
          stuckPrompts.park({
            ...task,
            promptText: "Waiting",
            outputPreview: "",
            onAutoAbort: vi.fn(),
            resumeIdle: vi.fn(),
            abortFn: (reason: string) => {
              aborted(reason);
              resolve({
                success: false,
                errorMessage: reason,
                output: "",
                connectionLog: "",
                attemptCount: 1,
              });
            },
          });
        });
        await options.onPark({ taskId: task.taskId, promptText: "Waiting" });
        parked = task.taskId;
        return result;
      });
      await decide(reviewer, waiting.reviewId!, "approve", "Checked");
      await decide(owner, waiting.reviewId!, "release", "");
      await wait(async () => {
        await advance(waiting.id);
        await pump();
        expect(stuckPrompts.has(parked)).toBe(true);
      });
      who = reviewer.id;
      try {
        await api(`/changes/${waiting.id}`, { action: "cancel", batch: 1 });
        expect(aborted).toHaveBeenCalledWith("Rollout cancelled");
        expect(stuckPrompts.has(parked)).toBe(false);
        await until(waiting.id, "cancelled");
        const live = await db
          .select()
          .from(q)
          .where(and(eq(q.runKey, String(waiting.jobId)), eq(q.state, "active")));
        expect(live).toHaveLength(0);
      } finally {
        stuckPrompts.forget(parked);
        who = owner.id;
      }
      const drift = await until(await start(), "review");
      await decide(reviewer, drift.reviewId!, "approve", "Checked");
      await db.update(jobTemplatesTable).set({ revision: 2 }).where(eq(jobTemplatesTable.id, template.id));
      await expect(decide(owner, drift.reviewId!, "release", "")).rejects.toThrow();
      await decide(owner, drift.reviewId!, "withdraw", "");
      await advance(drift.id);
      expect((await api("")).books.find((b: any) => b.id === book.id).configuration.scriptCode).toBe(
        definition.scriptCode,
      );
    } finally {
      stopWorker();
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  // Includes cold imports and the calendar HTTP cases; device waits are
  // independently bounded by the short waitFor deadlines above.
  120000,
);
