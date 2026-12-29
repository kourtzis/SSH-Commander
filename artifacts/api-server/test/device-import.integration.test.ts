import { expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { sql } from "drizzle-orm";

const warn = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/logger.js", () => ({ childLogger: () => ({ warn }) }));
vi.mock("@workspace/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@workspace/db")>()),
  encryptSecret: (value: string | undefined) => (value ? "encrypted-fixture" : null),
}));

it.skipIf(!process.env.IMPORT_TEST_DB)(
  "rechecks inventory under contention, skips conflicts on retry and rolls back on errors",
  async () => {
    const url = new URL(process.env.IMPORT_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/import_test" ||
      !/^\/tmp\/import\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Requires disposable socket-only import_test database");
    vi.stubEnv("DATABASE_URL", url.toString());
    const { db, pool, usersTable, routersTable, auditLogTable } = await import("@workspace/db");
    const route = (await import("../src/routes/device-import.js")).default;
    const app = express();
    let who: number | undefined;
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).session = { userId: who };
      next();
    });
    app.use(route);
    app.use(((err, _req, res, _next) =>
      res.status(err.status ?? 500).json({ error: "denied" })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const post = async (routers: unknown[], preview = false, status = 200) => {
      const res = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/routers/import${preview ? "-preview" : ""}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ routers }),
        },
      );
      expect(res.status).toBe(status);
      const body = await res.json();
      expect(JSON.stringify(body)).not.toMatch(
        /private-fixture|encrypted-fixture|test_constraint|insert into|postgres/i,
      );
      return body;
    };
    try {
      const [admin, operator] = await db
        .insert(usersTable)
        .values([
          { username: "admin", role: "admin", passwordHash: "unused" },
          { username: "operator", role: "operator", passwordHash: "unused" },
        ])
        .returning();
      const file = [
        { sourceRow: 3, name: "A", ipAddress: "SITE.EXAMPLE." },
        { sourceRow: 5, name: "B", ipAddress: "site.example", sshPort: 2222 },
        { sourceRow: 6, name: "Copy", ipAddress: "site.example", sshPort: 2222 },
        { sourceRow: 10, name: "Invalid", ipAddress: "site.example", sshPort: 0 },
        { sourceRow: 14, name: "Original", ipAddress: "other.example" },
      ];
      await post(file, true, 401);
      who = operator.id;
      await post(file, true, 403);
      await post(file, false, 403);
      who = admin.id;
      await post([], false, 400);
      const [original] = await db
        .insert(routersTable)
        .values({
          name: "Original",
          ipAddress: "SITE.example",
          sshPort: 22,
          sshUsername: "unchanged",
          sshPassword: "private-fixture",
        })
        .returning();
      const plan = await post(file, true);
      expect(plan.results.map((r: any) => r.status)).toEqual([
        "existing",
        "new",
        "duplicate",
        "invalid",
        "name_conflict",
      ]);
      expect(await db.select().from(routersTable)).toEqual([original]);
      expect(await db.select().from(auditLogTable)).toHaveLength(0);
      const selected = file.map((r) => ({ ...r, sshPassword: "private-fixture" }));
      const first = await post(selected);
      expect(first).toMatchObject({ total: 5, created: 1, failed: 1, skipped: 3 });
      expect(first.results[1]).toMatchObject({ sourceRow: 5, status: "created" });
      expect((await post(selected)).created).toBe(0);
      const corrected = selected.map((r) => (r.sourceRow === 10 ? { ...r, sshPort: 23 } : r));
      expect((await post(corrected)).created).toBe(1);
      const race = [{ name: "Left", ipAddress: "[2001:db8::1]", sourceRow: 8 }];
      expect((await post(race, true)).results[0].status).toBe("new");
      const pair = await Promise.all([
        post(race),
        post([{ name: "Right", ipAddress: "2001:db8:0::1", sourceRow: 12 }]),
      ]);
      expect(pair.map((r) => r.results[0].status).sort()).toEqual(["created", "existing"]);
      expect((await post(race)).results[0]).toMatchObject({ sourceRow: 8, status: "existing" });
      await db.execute(sql`alter table routers add constraint test_constraint check(name <> 'Force error')`);
      await post(
        [
          { name: "Temp", ipAddress: "tmp.example" },
          { name: "Force error", ipAddress: "error.example", sshPassword: "private-fixture" },
        ],
        false,
        503,
      );
      const devices = await db.select().from(routersTable);
      expect(devices).toHaveLength(4);
      expect(devices).toContainEqual(original);
      expect(devices.find((d) => d.name === "B")?.sshPassword).toBe("encrypted-fixture");
      const audit = await db.select().from(auditLogTable);
      expect(audit).toHaveLength(6);
      expect(JSON.stringify([audit, warn.mock.calls])).not.toMatch(
        /private-fixture|encrypted-fixture|test_constraint|site\.example|insert into/i,
      );
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  20000,
);
