import { expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import express from "express";
import type { AddressInfo } from "node:net";

it.skipIf(!process.env.SECTIONS_TEST_DB)(
  "keeps each account's menu sections apart, and both of two simultaneous changes",
  async () => {
    const url = new URL(process.env.SECTIONS_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/sections_test" ||
      !/^\/tmp\/sections\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Requires temporary socket-only sections_test");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable: users,
      accessRules,
      appSettingsTable: settings,
    } = await import("@workspace/db");
    const { sectionsKey } = await import("../src/routes/sidebar-sections.js");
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
    const send = async (status: number, method: string, body?: unknown, path = "sidebar-sections") => {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      expect(res.status, JSON.stringify(body)).toBe(status);
      const data = await res.json();
      if (status !== 200) expect(Object.keys(data)).toEqual(["error"]);
      else if (path === "sidebar-sections") {
        expect(Object.keys(data).sort()).toEqual(["sections", "viewerId"]);
        expect(data.viewerId).toBe(viewer);
        expect(res.headers.get("cache-control")).toContain("no-store");
      }
      return data.sections;
    };
    const read = (status = 200) => send(status, "GET");
    const change = (sections: unknown, status = 200) =>
      send(status, "PATCH", { viewerId: viewer, sections });
    const record = async (id = viewer) =>
      (await db.select({ value: settings.value }).from(settings).where(eq(settings.key, sectionsKey(id))))[0]
        ?.value;
    try {
      const [admin, operator, other] = await db
        .insert(users)
        .values([
          { username: "manager", role: "admin", passwordHash: "unused" },
          { username: "operator", role: "operator", passwordHash: "unused" },
          { username: "other", role: "admin", passwordHash: "unused" },
        ])
        .returning({ id: users.id });
      await read(401);
      viewer = admin.id;
      token = true;
      await read(403);
      await change({ fleet: false }, 403);
      token = false;

      expect(await read()).toEqual({});
      expect(await change({ fleet: false })).toEqual({ fleet: false });
      expect(await change({ administration: true })).toEqual({ fleet: false, administration: true });
      expect(await read()).toEqual({ fleet: false, administration: true });
      for (const bad of [{}, [], { fleet: "closed" }, { fleet: 0 }, { Fleet: true }, { reports: true }, null])
        await change(bad, 400);
      await send(400, "PATCH", { viewerId: viewer, sections: { fleet: true }, pins: [] });
      await send(400, "PATCH", { sections: { fleet: true } });
      await send(400, "GET", undefined, `sidebar-sections?viewerId=${operator.id}`);
      await send(403, "PATCH", { viewerId: operator.id, sections: { fleet: true } });
      expect(await record()).toEqual({ sections: { fleet: false, administration: true } });
      expect(await record(operator.id)).toBeUndefined();

      // Two browsers change different sections at the same moment.
      for (let i = 0; i < 5; i++) {
        await change({ fleet: null, automation: null, maintenance: null, administration: null });
        expect(await record()).toBeUndefined();
        await Promise.all([change({ fleet: false }), change({ automation: false }), change({ maintenance: true })]);
        expect(await read()).toEqual({ fleet: false, automation: false, maintenance: true });
      }

      // Pins and sections are separate records.
      await send(200, "PUT", { viewerId: viewer, pins: ["jobs"] }, "sidebar-pins");
      await change({ fleet: null, automation: null });
      expect(await read()).toEqual({ maintenance: true });
      const [pins] = await db.select().from(settings).where(eq(settings.key, pinsKey(viewer)));
      expect(pins.value).toEqual({ pins: ["jobs"] });
      await send(200, "PUT", { viewerId: viewer, pins: [] }, "sidebar-pins");
      expect(await read()).toEqual({ maintenance: true });

      viewer = operator.id;
      expect(await read()).toEqual({});
      await change({ administration: true }, 403);
      await change({ administration: false, fleet: false }, 403);
      expect(await record()).toBeUndefined();
      expect(await change({ administration: null, fleet: false })).toEqual({ fleet: false });
      // Explicit grants bring a short menu that has no sections.
      await db.insert(accessRules).values({ userId: viewer, grants: [] });
      expect(await read()).toEqual({});
      await change({ fleet: true }, 403);
      expect(await change({ automation: null })).toEqual({});
      await db.delete(accessRules).where(eq(accessRules.userId, viewer));
      expect(await read()).toEqual({ fleet: false });

      // A former administrator keeps the choice, but no longer sees it.
      viewer = admin.id;
      await change({ administration: true });
      await db.update(users).set({ role: "operator" }).where(eq(users.id, viewer));
      expect(await read()).toEqual({ maintenance: true });
      expect(await change({ maintenance: null })).toEqual({});
      expect(await record()).toEqual({ sections: { administration: true } });
      for (const value of [{ sections: { fleet: "x", other: true, automation: false } }, { sections: [] }, {}]) {
        await db.update(settings).set({ value }).where(eq(settings.key, sectionsKey(viewer)));
        expect(await read()).toEqual("sections" in value && !Array.isArray(value.sections) ? { automation: false } : {});
      }
      expect(await change({ fleet: true })).toEqual({ fleet: true });

      viewer = other.id;
      for (const id of [operator.id, admin.id]) await send(200, "DELETE", undefined, `users/${id}`);
      expect(await db.select().from(settings)).toHaveLength(0);
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
