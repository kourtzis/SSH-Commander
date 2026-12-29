import { expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import express from "express";
import type { AddressInfo } from "node:net";

it.skipIf(!process.env.PINS_TEST_DB)(
  "validates personal page IDs and removes pages once permissions change",
  async () => {
    const url = new URL(process.env.PINS_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/pins_test" ||
      !/^\/tmp\/pins\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Requires temporary socket-only pins_test");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable: users,
      routersTable,
      accessRules,
      appSettingsTable: settings,
    } = await import("@workspace/db");
    const { pinsKey } = await import("../src/routes/sidebar-pins.js");
    let viewer = 0,
      token = false;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).session = token ? {} : { userId: viewer };
      if (token) (req as any).apiTokenAuth = { userId: viewer };
      next();
    });
    app.use((await import("../src/routes/index.js")).default);
    app.use(((err, _req, res, _next) =>
      res.status(err.status ?? 500).json({ error: "Unavailable" })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const request = async (
      status = 200,
      body?: unknown,
      path = "sidebar-pins",
      method = body ? "PUT" : "GET",
    ) => {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      expect(res.status).toBe(status);
      const data = await res.json();
      if (status !== 200) expect(Object.keys(data)).toEqual(["error"]);
      else if (path === "sidebar-pins") {
        expect(Object.keys(data).sort()).toEqual(["pins", "viewerId"]);
        expect(data.viewerId).toBe(viewer);
        expect(res.headers.get("cache-control")).toContain("no-store");
      }
      return data.pins;
    };
    try {
      const [admin, operator, other] = await db
        .insert(users)
        .values([
          { username: "manager", role: "admin", passwordHash: "unused" },
          { username: "operator", role: "operator", passwordHash: "unused" },
          { username: "other", role: "admin", passwordHash: "unused" },
        ])
        .returning({ id: users.id });
      const [device] = await db
        .insert(routersTable)
        .values({ name: "fixture", sshUsername: "fixture", ipAddress: "192.0.2.1" })
        .returning({ id: routersTable.id });
      await request(401);
      viewer = admin.id;
      token = true;
      await request(403);
      await request(403, { viewerId: viewer, pins: [] });
      token = false;
      const choose = (pins: string[], status = 200) => request(status, { viewerId: viewer, pins });
      expect(await request()).toEqual([]);
      const pinned = ["users", "jobs", "devices", "firmware", "credentials"];
      expect(await choose(pinned)).toEqual(pinned);
      for (const bad of [
        ["users", "users"],
        [...pinned, "scheduler"],
        ["/routers"],
        ["/jobs/1"],
        ["javascript:example"],
        ["dashboard"],
        ["alerts"],
        ["security"],
        ["governance"],
      ])
        await choose(bad, 400);
      await request(400, { viewerId: viewer, pins: ["jobs"], href: "/jobs" });
      await request(400, undefined, "sidebar-pins?viewerId=" + operator.id);
      await request(403, { viewerId: operator.id, pins: [] });
      expect(await request()).toEqual(pinned);
      const [record] = await db
        .select({ value: settings.value })
        .from(settings)
        .where(eq(settings.key, pinsKey(viewer)));
      expect(record.value).toEqual({ pins: pinned });
      viewer = operator.id;
      expect(await request()).toEqual([]);
      for (const page of ["credentials", "users", "operations", "terminals", "audit"])
        await choose([page], 403);
      expect(await choose(["scheduler", "jobs", "groups", "backups", "devices"])).toEqual([
        "scheduler",
        "jobs",
        "groups",
        "backups",
        "devices",
      ]);
      await db
        .insert(accessRules)
        .values({ userId: viewer, grants: [{ type: "device", id: device.id, operations: ["view", "run"] }] });
      expect(await request()).toEqual(["jobs", "devices"]);
      await choose(["groups"], 403);
      await choose(["firmware", "devices", "jobs", "topology"]);
      await db
        .update(accessRules)
        .set({ grants: [{ type: "device", id: device.id, operations: ["view"] }] })
        .where(eq(accessRules.userId, viewer));
      expect(await request()).toEqual(["firmware", "devices", "topology"]);
      await choose(["jobs"], 403);
      await db.update(accessRules).set({ grants: [] }).where(eq(accessRules.userId, viewer));
      expect(await request()).toEqual([]);
      await choose(["devices"], 403);
      viewer = admin.id;
      expect(await request()).toEqual(pinned);
      await db.update(users).set({ role: "operator" }).where(eq(users.id, viewer));
      expect(await request()).toEqual(["jobs", "devices", "firmware"]);
      await choose(["users"], 403);
      await db
        .update(settings)
        .set({ value: { pins: ["jobs", "removed", "/users", "jobs", "credentials"] } })
        .where(eq(settings.key, pinsKey(viewer)));
      expect(await request()).toEqual(["jobs"]);
      await choose([]);
      expect(await request()).toEqual([]);
      viewer = other.id;
      await request(200, undefined, `users/${operator.id}`, "DELETE");
      expect(await db.select().from(settings)).toHaveLength(0);
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
