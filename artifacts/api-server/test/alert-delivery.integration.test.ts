import { expect, it, vi } from "vitest";
import express from "express";
import { eq, desc } from "drizzle-orm";
import type { AddressInfo } from "node:net";

const { sendMail, warn } = vi.hoisted(() => ({ sendMail: vi.fn(), warn: vi.fn() }));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail, close: vi.fn() }) } }));
vi.mock("../src/lib/logger.js", () => ({ childLogger: () => ({ warn, info: vi.fn(), error: vi.fn() }) }));
vi.mock("../src/lib/audit.js", () => ({ logAudit: vi.fn() }));

// All notification transports are simulated. The only real HTTP requests
// go to this test's loopback Express server, never an external service.
it.skipIf(!process.env.DELIVERY_TEST_DB)(
  "records a redacted snapshot and keeps history, filters and inbox visibility consistent",
  async () => {
    const url = new URL(process.env.DELIVERY_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/delivery_test" ||
      !/^\/tmp\/delivery\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Requires disposable socket-only delivery_test database");
    vi.stubEnv("DATABASE_URL", url.toString());
    const localRequest = globalThis.fetch;
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    const {
      db,
      pool,
      usersTable: users,
      batchJobsTable: jobs,
      notificationChannelsTable: channels,
      alertRulesTable: rules,
      alertEventsTable: events,
    } = await import("@workspace/db");
    const { emitAlert } = await import("../src/lib/alerts.js");
    const { fleetPage } = await import("../src/lib/fleet-insights.js");
    const router = (await import("../src/routes/alerts.js")).default;
    const app = express();
    let who: number | undefined;
    app.use((req, _res, next) => {
      (req as any).session = { userId: who };
      next();
    });
    app.use(router);
    app.use(((err, _req, res, _next) => {
      res.status(err.status ?? 500).json({ error: "denied" });
    }) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const api = async (path: string, status = 200, method = "GET") => {
      const response = await localRequest(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`,
        { method },
      );
      expect(response.status).toBe(status);
      return response.json();
    };
    const privateText = "TOKEN-VALUE contact@example.invalid private-body raw-response /private-url";
    const safe = (value: unknown) =>
      expect(JSON.stringify(value)).not.toMatch(
        /TOKEN-VALUE|example\.invalid|private-body|raw-response|private-url|private-subject|private-name|chat-identifier/,
      );
    try {
      const [admin, owner, other] = await db
        .insert(users)
        .values(
          ["admin", "owner", "other"].map((username) => ({
            username,
            role: username === "admin" ? ("admin" as const) : ("operator" as const),
            passwordHash: "unused",
          })),
        )
        .returning();
      const [job] = await db
        .insert(jobs)
        .values({ name: "Job", scriptCode: "unused", createdBy: owner.id, status: "completed" })
        .returning();
      const [tg, mail, hook, off] = await db
        .insert(channels)
        .values([
          {
            type: "telegram",
            name: "private-name",
            config: JSON.stringify({ botToken: "TOKEN-VALUE", chatId: "chat-identifier" }),
          },
          {
            type: "email",
            name: "contact@example.invalid",
            config: JSON.stringify({ host: "example.invalid", to: "contact@example.invalid" }),
          },
          {
            type: "webhook",
            name: "hook",
            config: JSON.stringify({ url: "https://example.invalid/private-url" }),
          },
          { type: "email", name: "off", config: "{}", enabled: false, lastError: privateText },
        ])
        .returning();
      const [rule] = await db
        .insert(rules)
        .values({
          name: "private-name",
          eventTypes: ["job_completed"],
          channelIds: [tg.id, mail.id, hook.id, off.id, 999],
          cooldownMinutes: 10,
        })
        .returning();
      const context = { subject: "private-subject", message: privateText, entityKey: `job:${job.id}` };
      const emit = (entityKey = context.entityKey) => emitAlert("job_completed", { ...context, entityKey });
      network
        .mockResolvedValueOnce(Response.json({ ok: true }))
        .mockResolvedValueOnce(new Response(privateText, { status: 403 }));
      sendMail.mockRejectedValueOnce(Object.assign(new Error(privateText), { code: "ETIMEDOUT" }));
      await emit();
      await emit();
      expect(network).toHaveBeenCalledTimes(2);
      expect(sendMail).toHaveBeenCalledTimes(1);
      const saved = await db
        .select({
          outcomes: events.outcomes,
          status: events.status,
          error: events.error,
          message: events.message,
        })
        .from(events)
        .orderBy(events.id);
      expect(saved.map((e) => e.status)).toEqual(["partial", "suppressed"]);
      expect(saved[1].outcomes?.every((c) => c.outcome === "suppressed")).toBe(true);
      safe(saved);
      await api("alert-events", 401);
      who = admin.id;
      const mixed = await api("alert-events?status=partial&channelType=email");
      safe(mixed);
      expect(mixed.total).toBe(1);
      const original = mixed.items[0];
      expect(original.source).toEqual({ kind: "job", id: job.id });
      expect(original.delivery).toMatchObject({ intended: 5, sent: 1, failed: 2, partial: 0, skipped: 2 });
      expect(original.delivery.channels.map((c: any) => c.outcome)).toEqual([
        "sent",
        "failed",
        "failed",
        "disabled",
        "missing",
      ]);
      expect(original.delivery.channels[1].reason).toBe("timeout");
      expect(original.delivery.channels[2].reason).toBe("rejected");
      expect((await api("alert-events?limit=1&offset=1")).items[0]).toEqual(original);
      expect((await api("alert-events?status=failed")).total).toBe(0);
      const update = async (channelIds: number[]) =>
        db.update(rules).set({ channelIds }).where(eq(rules.id, rule.id));
      await db.delete(channels).where(eq(channels.id, tg.id));
      await db.update(channels).set({ enabled: false }).where(eq(channels.id, hook.id));
      await update([tg.id, off.id, hook.id]);
      await emit("job:100");
      expect((await api("alert-events?status=no_destination")).items[0].delivery.skipped).toBe(3);
      expect((await api("alert-events?channelType=telegram&status=partial")).items[0]).toEqual(original);
      await update([mail.id]);
      sendMail.mockResolvedValueOnce({
        accepted: ["contact@example.invalid"],
        rejected: ["other@example.invalid"],
      });
      await emit("job:101");
      const latest = async () => (await db.select().from(events).orderBy(desc(events.id)).limit(1))[0];
      expect((await latest()).outcomes?.[0]).toMatchObject({ outcome: "partial", reason: "some_rejected" });
      sendMail.mockResolvedValueOnce({ accepted: ["contact@example.invalid"], rejected: [] });
      await emit("job:102");
      expect((await latest()).status).toBe("sent");
      sendMail.mockRejectedValue(new Error(privateText));
      await emit("job:103");
      expect((await latest()).status).toBe("failed");
      const test = await api(`alert-channels/${mail.id}/test`, 200, "POST");
      safe(test);
      expect(test.success).toBe(false);
      const configs = await api("alert-channels");
      safe(configs.map((c: any) => c.lastError));
      const legacy = {
        eventType: "job_completed",
        ruleName: "private-name",
        status: "sent" as const,
        subject: "private-subject",
        message: privateText,
        error: privateText,
      };
      await db.insert(events).values([
        { ...legacy, entityKey: `job:123/${privateText}` },
        { ...legacy, error: "No enabled channels" },
        { ...legacy, eventType: "fleet_change", entityKey: "change:100" },
      ]);
      const all = await api("alert-events");
      safe(all);
      const sources = all.items.filter((e: any) => e.eventType === "job_completed").map((e: any) => e.source);
      expect(sources).toEqual(
        expect.arrayContaining([
          { kind: "job", id: 102 },
          { kind: "job", id: 103 },
        ]),
      );
      expect(JSON.stringify(all)).not.toContain("entityKey");
      const old = await api("alert-events?status=legacy");
      expect(old.total).toBe(2);
      expect(old.items[0].legacyStatus).toBe("no_destination");
      expect(old.items[1].legacyStatus).toBe("sent");
      expect(old.items[1]).not.toHaveProperty("source");
      expect(old.items[0]).not.toHaveProperty("delivery");
      expect((await api("alert-events?status=inbox_only")).total).toBe(1);
      expect((await api("alert-events?status=sent")).total).toBe(1);
      for (const q of [
        "status=bogus",
        "limit=0",
        "offset=-1",
        "offset=1.5",
        "channelType=sms",
        "status=failed&status=sent",
        "subject=query",
      ])
        await api(`alert-events?${q}`, 400);
      who = owner.id;
      await api("alert-channels", 403);
      await api("alert-rules", 403);
      await api("alert-events?channelType=email", 403);
      await api("alert-events?status=partial", 403);
      const mine = await api("alert-events");
      expect(mine.total).toBe(2);
      expect(mine.items[0].source).toEqual({ kind: "job", id: job.id });
      safe(mine);
      expect(JSON.stringify(mine)).not.toMatch(/delivery|channelId|ruleId/);
      const inbox = await fleetPage(owner, true, { kind: "alerts" });
      expect(inbox.items).toHaveLength(1);
      expect(inbox.items[0].detail).toContain("partially sent");
      expect(inbox.items[0].href).toBe(`/jobs/${job.id}`);
      who = other.id;
      expect((await api("alert-events")).total).toBe(0);
      expect((await fleetPage(other, true, { kind: "alerts" })).total).toBe(0);
      safe(warn.mock.calls);
      expect(network).toHaveBeenCalledTimes(2);
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  },
  20000,
);
