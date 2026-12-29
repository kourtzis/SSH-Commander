import { expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import express from "express";
import type { AddressInfo } from "node:net";

const contact = vi.hoisted(() =>
  vi.fn(() => {
    throw Error("Device contact not permitted");
  }),
);
vi.mock("../src/lib/ssh.js", () => ({ executeSSH: contact, connectSSH: contact }));

it.skipIf(!process.env.SETUP_TEST_DB)(
  "derives setup evidence without operational actions and keeps each administrator's choice separate",
  async () => {
    const url = new URL(process.env.SETUP_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/setup_test" ||
      !/^\/tmp\/setup\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Requires temporary socket-only setup_test");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable: users,
      routersTable: devices,
      configBackupsTable: backups,
      routerGroupsTable: groups,
      groupRoutersTable: links,
      appSettingsTable: settings,
      accessRules,
    } = await import("@workspace/db");
    const app = express();
    let viewer = 0,
      token = false;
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
    const request = globalThis.fetch;
    vi.stubGlobal("fetch", contact);
    const call = async (
      status = 200,
      body?: unknown,
      path = "fleet/setup",
      method = body ? "PUT" : "GET",
    ) => {
      const response = await request(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      expect(response.status).toBe(status);
      if (path === "fleet/setup" && status === 200)
        expect(response.headers.get("Cache-Control")).toContain("no-store");
      const value = await response.json();
      expect(JSON.stringify(value)).not.toMatch(/password|totp|recoveryCodes/i);
      if (path === "fleet/setup") expect(JSON.stringify(value)).not.toMatch(/private-fixture/i);
      if (status !== 200) expect(Object.keys(value)).toEqual(["error"]);
      return value;
    };
    try {
      const [first, second, operator] = await db
        .insert(users)
        .values([
          { username: "first", role: "admin", passwordHash: "private-fixture" },
          { username: "second", role: "admin", passwordHash: "private-fixture", totpEnabled: true },
          { username: "operator", role: "operator", passwordHash: "private-fixture" },
        ])
        .returning({ id: users.id });
      await call(401);
      viewer = operator.id;
      await call(403);
      await call(403, { viewerId: operator.id, visible: true });
      expect(await call(200, undefined, "fleet/summary")).not.toHaveProperty("protectedAccount");
      await db.insert(accessRules).values({ userId: viewer, grants: [] });
      await call(403);
      viewer = first.id;
      token = true;
      await call(403);
      await call(403, { viewerId: viewer, visible: true });
      token = false;
      const empty = {
        viewerId: first.id,
        visible: true,
        protectedAccount: false,
        device: false,
        grouped: false,
        backup: false,
      };
      expect(await call()).toEqual(empty);
      expect(await db.select().from(settings)).toHaveLength(0);
      await call(403, { viewerId: second.id, visible: false });
      await call(400, { viewerId: viewer, visible: "false" });
      await call(400, { viewerId: viewer, visible: true, device: true });
      await call(200, { viewerId: viewer, visible: false });
      await call(200, { days: 14, widgets: ["activity"] }, "fleet/preferences");
      expect(await call()).toEqual({ ...empty, visible: false });
      viewer = second.id;
      expect(await call()).toEqual({ ...empty, viewerId: second.id, protectedAccount: true });
      const [group] = await db.insert(groups).values({ name: "Private-fixture" }).returning();
      const [device] = await db
        .insert(devices)
        .values({
          name: "Private-fixture",
          ipAddress: "192.0.2.55",
          sshUsername: "private-fixture",
          model: "Model 1",
        })
        .returning({ id: devices.id });
      const attempt = {
        routerId: device.id,
        routerName: "Private-fixture",
        routerIp: "192.0.2.55",
        kind: "manual" as const,
      };
      await db.insert(backups).values({ ...attempt, status: "failed" });
      expect(await call()).toMatchObject({ visible: true, device: true, grouped: false, backup: false });
      await db.insert(links).values({ routerId: device.id, groupId: group.id });
      expect(await call()).toMatchObject({ grouped: true, backup: false, visible: true });
      await db.delete(links).where(eq(links.groupId, group.id));
      await db
        .update(groups)
        .set({ smartRules: { match: "all", rules: [{ field: "model", value: "model 1" }] } })
        .where(eq(groups.id, group.id));
      expect(await call()).toMatchObject({ grouped: true });
      const [success] = await db
        .insert(backups)
        .values({
          ...attempt,
          status: "success",
          content: "private-fixture",
          createdAt: new Date(Date.now() - 864000000),
        })
        .returning({ id: backups.id });
      expect(await call()).toMatchObject({ visible: false, device: true, grouped: true, backup: true });
      await db.delete(backups).where(eq(backups.id, success.id));
      await db
        .update(groups)
        .set({ smartRules: { rules: [] } })
        .where(eq(groups.id, group.id));
      expect(await call()).toMatchObject({ grouped: null, backup: false });
      await db
        .update(devices)
        .set({ createdAt: new Date(Date.now() - 864000000) })
        .where(eq(devices.id, device.id));
      expect(await call()).toMatchObject({ visible: false });
      viewer = first.id;
      await call(200, { viewerId: viewer, visible: true });
      await db.update(users).set({ totpEnabled: true }).where(eq(users.id, viewer));
      expect(await call()).toMatchObject({ protectedAccount: true, visible: true });
      expect((await call(200, undefined, "fleet/summary")).preferences).toEqual({
        days: 14,
        widgets: ["activity"],
      });
      await db.insert(backups).values({ ...attempt, status: "success", content: "private-fixture" });
      await db.delete(devices).where(eq(devices.id, device.id));
      expect(await call()).toEqual({ ...empty, protectedAccount: true });
      await db.update(users).set({ role: "operator" }).where(eq(users.id, viewer));
      await call(403);
      await call(403, { viewerId: viewer, visible: false });
      viewer = second.id;
      await call(200, undefined, `users/${first.id}`, "DELETE");
      expect(await db.select().from(settings)).toHaveLength(0);
      expect(contact).not.toHaveBeenCalled();
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  },
  30000,
);
