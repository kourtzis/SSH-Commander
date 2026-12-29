import { it, expect, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";

it.skipIf(!process.env.DEADLINES_TEST_DB)(
  "reads current deadlines and evidence without changing either",
  async () => {
    const url = new URL(process.env.DEADLINES_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/deadlines_test" ||
      !/^\/tmp\/deadlines\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Use a disposable socket-only deadlines_test database");
    url.searchParams.set("options", "-c timezone=America/Chicago");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable: users,
      routersTable: routers,
      routerGroupsTable: groups,
      groupRoutersTable: links,
      groupSubgroupsTable: nested,
      compliancePolicies: policies,
      policyChecks: checks,
      goldenConfigsTable: gold,
      accessRules,
      auditLogTable,
      changeReviews,
    } = await import("@workspace/db");
    const [admin, limited] = await db
      .insert(users)
      .values([
        { username: "owner", role: "admin", passwordHash: "unused" },
        { username: "limited", role: "operator", passwordHash: "unused" },
      ])
      .returning();
    await db.insert(accessRules).values({ userId: limited.id, grants: [] });
    const devices = await db
      .insert(routers)
      .values(
        Array.from({ length: 31 }, (_, i) => ({
          name: `Site ${i}`,
          ipAddress: `192.0.2.${i + 1}`,
          sshUsername: "private-account",
          model: i === 2 ? "special" : "ordinary",
        })),
      )
      .returning();
    const [parent, child, smart] = await db
      .insert(groups)
      .values([
        { name: "parent" },
        { name: "child" },
        { name: "dynamic", smartRules: { match: "all", rules: [{ field: "model", value: "special" }] } },
      ])
      .returning();
    await db
      .insert(nested)
      .values([child, smart].map((g) => ({ parentGroupId: parent.id, childGroupId: g.id })));
    await db
      .insert(links)
      .values(devices.filter((_, i) => i !== 2).map((r) => ({ groupId: child.id, routerId: r.id })));
    const baselineAt = new Date("2026-10-23T00:00:00Z");
    const [baseline] = await db
      .insert(gold)
      .values({ name: "baseline", groupId: parent.id, content: "private-data", updatedAt: baselineAt })
      .returning();
    const entry = (i: number, until: string) => ({ id: devices[i].id, until, reason: "private-reason" });
    const start = "2026-10-24T20:00:00.000Z";
    const first = "2026-10-24T21:00:00.000Z";
    const d = {
      name: "Primary",
      goldenId: baseline.id,
      required: [],
      ignore: [],
      maxAgeHours: 24,
      exceptions: [
        entry(0, start),
        entry(1, first),
        entry(2, "2026-10-25T00:30:00Z"),
        entry(3, "2026-10-25T01:30:00Z"),
        entry(4, "2026-10-25T22:00:00Z"),
        entry(1, "2026-10-25T22:00:00Z"),
        entry(5, "2026-10-24T19:59:59Z"),
      ],
    };
    const [primary, other] = await db
      .insert(policies)
      .values([
        { definition: d, author: admin.id },
        {
          definition: {
            ...d,
            name: "Other",
            exceptions: devices.map((_, i) => entry(i, "2026-11-10T10:00:00Z")),
          },
          author: admin.id,
        },
      ])
      .returning();
    const due = "2026-10-24T20:01:00.000Z";
    const check = {
      policyId: primary.id,
      revision: 1,
      status: "exempt",
      evidence: "private-check",
      checkedAt: new Date("2026-10-24T19:50Z"),
    };
    await db.insert(checks).values([
      { ...check, routerId: devices[0].id, validUntil: new Date(start) },
      { ...check, routerId: devices[1].id, validUntil: new Date(first) },
      { ...check, routerId: devices[2].id, validUntil: new Date(due), status: "compliant" },
      { ...check, routerId: devices[3].id, validUntil: new Date(start), status: "noncompliant" },
    ]);
    const original = await db.select().from(checks).orderBy(checks.id);
    await db
      .insert(changeReviews)
      .values({
        requester: admin.id,
        kind: "job",
        scope: {},
        digest: "unused",
        state: "pending",
        expiresAt: baselineAt,
      });
    let actor = admin.id,
      token = false;
    const app = express();
    app.use((req, _res, next) => {
      Object.assign(req, { session: { userId: actor }, apiTokenAuth: token });
      next();
    });
    app.use((await import("../src/routes/governance.js")).default);
    app.use(((e, _req, res, _next) =>
      res.status(e.status ?? 500).json({ error: "denied" })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    async function read(q = "", code = 200) {
      const res = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/governance/exceptions?${q}`,
        { signal: AbortSignal.timeout(10000) },
      );
      expect(res.status, q).toBe(code);
      if (code === 200) expect(res.headers.get("Cache-Control")).toContain("no-store");
      const text = await res.text();
      expect(text).not.toMatch(/private-|192\.0\.2|password|reason|content|evidence/i);
      if (code !== 200) expect(text).not.toMatch(/Primary|Other|Site|upcoming/);
      return JSON.parse(text);
    }
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(start));
    const base = `policyId=${primary.id}`;
    try {
      actor = 0;
      await read("", 401);
      actor = limited.id;
      await read("state=invalid", 403);
      actor = admin.id;
      token = true;
      await read("", 403);
      token = false;
      for (const q of [
        "state=active",
        "page=0",
        "page=1&page=2",
        "zone=Other/Test",
        "policyId=2x",
        "from=2026-02-30",
        "from=2026-04-10&to=2026-04-09",
        "action=save",
      ])
        await read(q, 400);
      const active = await read(base);
      expect(active).toMatchObject({ asOf: start, nextExpiry: due, expired: 2, upcoming: 5 });
      expect(active.items.map((r: any) => r.check)).toEqual([
        "exempt",
        "compliant",
        "recheck",
        "exempt",
        "missing",
      ]);
      expect(active.items[3].effective).toBe(false);
      const past = await read(base + "&state=expired");
      expect(past.items[0]).toMatchObject({
        status: "expired",
        until: start,
        effective: false,
        check: "recheck",
      });
      const days = base + "&from=2026-10-25&to=2026-10-25";
      const local = await read(days + "&zone=Europe%2FAthens");
      expect(local.items.map((r: any) => r.device)).toEqual(["Site 1", "Site 2", "Site 3"]);
      expect((await read(days)).items.map((r: any) => r.device)).toEqual([
        "Site 2",
        "Site 3",
        "Site 1",
        "Site 4",
      ]);
      const page1 = await read(`policyId=${other.id}`);
      const page2 = await read(`policyId=${other.id}&page=2`);
      expect([page1.pages, page1.items.length, page2.items.length]).toEqual([2, 25, 6]);
      expect([...page1.items, ...page2.items].map((r) => r.routerId)).toEqual(devices.map((x) => x.id));
      vi.setSystemTime(new Date(due));
      expect((await read(base)).items[1]).toMatchObject({
        status: "upcoming",
        effective: true,
        check: "recheck",
      });
      vi.setSystemTime(new Date(first));
      expect(await read(base)).toMatchObject({ upcoming: 4, expired: 3 });
      expect((await read(base + "&state=expired")).items[0]).toMatchObject({
        device: "Site 1",
        effective: false,
        check: "recheck",
      });
      expect((await read(base)).items[2]).toMatchObject({ device: "Site 1", effective: true });
      await db
        .update(gold)
        .set({ updatedAt: new Date(first) })
        .where(eq(gold.id, baseline.id));
      await db.update(routers).set({ model: "ordinary" }).where(eq(routers.id, devices[2].id));
      await db.delete(routers).where(eq(routers.id, devices[3].id));
      await db.delete(links).where(eq(links.routerId, devices[4].id));
      const departed = await read(base);
      expect(departed).toMatchObject({ upcoming: 1, omitted: 3 });
      expect(JSON.stringify(departed)).not.toMatch(/Site [234]"/);
      await db
        .update(policies)
        .set({
          revision: 2,
          definition: { ...d, name: "New", exceptions: [entry(1, "2026-11-01T00:00:00Z")] },
        })
        .where(eq(policies.id, primary.id));
      expect((await read(base)).items).toMatchObject([{ revision: 2, policy: "New", check: "missing" }]);
      expect((await read(base + "&state=expired")).items).toEqual([]);
      await db.update(policies).set({ retiredAt: new Date() }).where(eq(policies.id, primary.id));
      const retired = await read(base);
      expect(retired.items).toEqual([]);
      expect(retired.policies.map((p: any) => p.id)).toEqual([other.id]);
      await db.delete(gold).where(eq(gold.id, baseline.id));
      expect(await read()).toMatchObject({ omitted: 31, items: [] });
      expect(await db.select().from(checks).orderBy(checks.id)).toEqual(original);
      expect(await db.select().from(auditLogTable)).toHaveLength(0);
      expect((await db.select().from(changeReviews))[0].state).toBe("pending");
      await db.update(users).set({ role: "operator" }).where(eq(users.id, admin.id));
      await read("", 403);
    } finally {
      vi.useRealTimers();
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
