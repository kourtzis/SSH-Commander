import express from "express";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";

it.skipIf(!process.env.AUDIT_TEST_DB)(
  "compares a filtered multi-page review with its audited CSV",
  async () => {
    const url = new URL(process.env.AUDIT_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/audit_test" ||
      !/^\/tmp\/audit\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Use a disposable socket-only audit_test database");
    url.searchParams.set("options", "-c timezone=America/New_York");
    vi.stubEnv("DATABASE_URL", url.toString());
    const { db, pool, usersTable, auditLogTable: events } = await import("@workspace/db");
    const { auditCell } = await import("../src/lib/audit-export.js");
    const [admin, other, op] = await db
      .insert(usersTable)
      .values([
        { username: "reviewer", passwordHash: "unused", role: "admin" },
        { username: "second", passwordHash: "unused", role: "admin" },
        { username: "operator", passwordHash: "unused", role: "operator" },
      ])
      .returning();
    let viewer = admin.id,
      token = false;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      Object.assign(req, { session: { userId: viewer }, apiTokenAuth: token });
      next();
    });
    app.use((await import("../src/routes/audit.js")).default);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const call = async (path: string, status: number, data?: unknown) => {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/audit${path}`, {
        ...(data
          ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }
          : {}),
        signal: AbortSignal.timeout(10000),
      });
      expect(res.status, path).toBe(status);
      expect(res.headers.get("cache-control")).toContain("no-store");
      return res;
    };
    const preview = async (data: object) => (await call("/export/preview", 200, data)).json();
    const statement = async (s: object) => {
      const { cutoff, asOf, revision } = await preview(s);
      return { cutoff, asOf, revision, filters: s };
    };
    try {
      for (const lead of ["=", " +", "\t-", "\r\n@", "\u200B＝", "−", "＋"])
        expect(auditCell(lead + "1")).toMatch(/^"'/);
      expect(auditCell("\tvalue")).toBe(`"' value"`);
      expect(auditCell('μήλο,"東"')).toBe('"μήλο,""東"""');

      const filters = {
        from: "2025-10-26T03:00:00+03:00",
        to: "2025-10-26T00:59:59.999999Z",
        userId: op.id,
        action: "router.update",
        resourceType: "router",
        q: "sample%_\\",
      };
      const sample = {
        username: ' \t=Ω,"資料"',
        userId: op.id,
        action: filters.action,
        resourceType: "router",
        resourceId: "13",
        resourceName: filters.q + " secret-name",
        ip: "192.0.2.1",
        details: { password: "private-pass", command: "private-command", output: "private-output" },
        createdAt: new Date(filters.from),
      };
      const ids = await db
        .insert(events)
        .values(Array.from({ length: 112 }, () => sample))
        .returning({ id: events.id });
      const [last] = await db
        .insert(events)
        .values({ ...sample, resourceId: "secret-endpoint" })
        .returning();
      await db.execute(sql`update audit_log set created_at=${filters.to}::timestamptz where id=${last.id}`);
      await db.insert(events).values([
        { ...sample, userId: other.id },
        { ...sample, resourceType: "job" },
        { ...sample, action: "router.create" },
        { ...sample, resourceName: "sampleXA\\" },
        { ...sample, createdAt: new Date("2025-10-26T01:00Z") },
        { ...sample, createdAt: new Date("2025-10-25T23:59:59.999Z") },
      ]);
      expect(await (await call("/resources", 200)).json()).toEqual(["job", "router"]);
      expect(await (await call("/actions", 200)).json()).toEqual(["router.create", "router.update"]);
      for (const patch of [
        { from: "2025-02-30T10:00:00Z" },
        { to: "2025-10-26T03:00" },
        { from: "2025-10-27T00:00:00Z" },
        { userId: "4suffix" },
        { q: "s".repeat(201) },
        { debug: "true" },
        { from: "2025-10-26T00:00:00+23:00" },
      ]) {
        const invalid = { ...filters, ...patch };
        await call("?" + new URLSearchParams(invalid as any), 400);
        await call("/export/preview", 400, invalid);
      }
      await call("/export/preview", 400, { from: filters.from });
      expect(await preview({ ...filters, action: "nothing" })).toMatchObject({ total: 0, revision: null });
      const { cutoff, asOf, revision, total, limit } = await preview(filters);
      expect([total, limit]).toEqual([113, 5000]);
      const request = { cutoff, asOf, revision, filters };
      await db.insert(events).values(sample);
      const all: number[] = [];
      for (const offset of [0, 50, 100]) {
        const page = await (
          await call("?" + new URLSearchParams({ ...filters, offset, limit: 50, cutoff } as any), 200)
        ).json();
        expect(page.total).toBe(total);
        all.push(...page.items.map((item: { id: number }) => item.id));
      }
      expect(all).toEqual([last.id, ...ids.reverse().map((row) => row.id)]);
      expect((await preview(filters)).total).toBe(114);
      for (const [identity, status] of [
        [0, 401],
        [op.id, 403],
      ]) {
        viewer = identity;
        await call("", status);
        await call("/export/preview", status, filters);
        await call("/export", status, request);
      }
      viewer = admin.id;
      token = true;
      await call("/export", 403, request);
      await call("/export/preview", 403, filters);
      token = false;
      await db.update(usersTable).set({ role: "operator" }).where(eq(usersTable.id, admin.id));
      await call("/export", 403, request);
      await db.update(usersTable).set({ role: "admin" }).where(eq(usersTable.id, admin.id));
      await call("/export", 409, { ...request, filters: { ...filters, resourceType: undefined } });
      const file = await call("/export", 200, request);
      expect(file.headers.get("content-type")).toContain("text/csv");
      expect(file.headers.get("content-disposition")).toContain("attachment");
      const bytes = Buffer.from(await file.arrayBuffer());
      expect(bytes.subarray(0, 3).toString("hex")).toBe("efbbbf");
      const csv = bytes.toString("utf8");
      expect(csv).not.toMatch(/secret-|private-|sample|192\.0\.2|password|details/);
      expect(csv).toContain(`"'  =Ω,""資料"""`);
      expect(csv).toContain("2025-10-26T00:59:59.999999Z");
      expect(
        csv
          .trim()
          .split("\r\n")
          .slice(1)
          .map((line) => Number(line.match(/^"(\d+)"/)![1])),
      ).toEqual(all);
      const trail = await db.select().from(events).where(eq(events.action, "audit.export"));
      expect(trail).toHaveLength(1);
      expect(trail[0]).toMatchObject({ userId: admin.id, details: { count: total, asOf, cutoff } });
      expect(JSON.stringify(trail)).not.toMatch(/sample|private-|secret-|192\.0\.2/);
      await db.delete(events).where(eq(events.id, last.id));
      await call("/export", 409, request);

      viewer = other.id;
      const group = { from: filters.from, to: filters.to, action: "job.create" };
      await db.execute(sql`insert into audit_log (username, action, created_at)
      select 'system','job.create',${filters.from}::timestamptz from generate_series(1,5000)`);
      const full = await statement(group);
      expect((await (await call("/export", 200, full)).text()).trim().split("\r\n")).toHaveLength(5001);
      await db.insert(events).values({ ...sample, action: "job.create" });
      const large = await preview(group);
      expect(large).toMatchObject({ total: 5001, revision: null });
      await call("/export", 413, { ...full, cutoff: large.cutoff });
      // A failed audit write must not release any CSV bytes.
      await db.execute(
        sql`alter table audit_log add constraint no_exports check (action <> 'audit.export') not valid`,
      );
      const failed = await call("/export", 503, full);
      expect(await failed.text()).not.toMatch(/event_id|no_exports|insert|sample/i);
      await call("/export", 400, { ...full, limit: 12 });
      await call("/export", 400, {});
      await call("/export", 429, full);
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
