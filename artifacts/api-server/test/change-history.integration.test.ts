import { expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";

// Saved records only: no queue entries, jobs or device activity.
it.skipIf(!process.env.CHANGE_TEST_DB)(
  "searches every visible change before paging, without revealing hidden ones",
  async () => {
    const url = new URL(process.env.CHANGE_TEST_DB!);
    if (
      url.pathname !== "/change_test" ||
      url.hostname !== "localhost" ||
      !url.searchParams.get("host")?.startsWith("/tmp/")
    )
      throw Error("Use a disposable socket-only change_test database");
    vi.stubEnv("DATABASE_URL", url.toString());
    const { db, pool, usersTable: users, changes, runbooks, accessRules } = await import("@workspace/db");
    const mark = "history" + Date.now();
    const [owner, other, admin] = await db
      .insert(users)
      .values(
        (["operator", "operator", "admin"] as const).map((role, i) => ({
          role,
          username: mark + i,
          passwordHash: "unused",
        })),
      )
      .returning();
    const row = (title: string, user = owner) => ({
      owner: user.id,
      bookId: 1,
      state: "completed",
      requestKey: crypto.randomUUID(),
      due: new Date("2031-05-01T00:00:00Z"),
      snapshots: [],
      history: [],
      plan: { version: 1, definition: { title }, preview: { devices: [{ id: 7 }] } },
    });
    const inserted = await db
      .insert(changes)
      .values([
        // The oldest two are far beyond the first page of 30.
        row(`${mark} Night % shift`),
        row(`${mark} ΣΥΝΤΗΡΗΣΗ Αθήνα`),
        row(`${mark} Private request`, other),
        ...Array.from({ length: 65 }, () => row(`${mark} Evening`)),
        // Exactly one full page, plus a hidden change with the same title.
        ...Array.from({ length: 30 }, () => row(`${mark} Weekly`)),
        row(`${mark} Weekly`, other),
      ])
      .returning({ id: changes.id, owner: changes.owner });
    await db.insert(runbooks).values({
      owner: owner.id,
      series: crypto.randomUUID(),
      revision: 1,
      definition: { title: "Library entry" },
    });
    const ids = inserted.map((r) => r.id);
    const evening = ids.slice(3, 68).reverse();
    const weekly = ids.slice(68, 98).reverse();

    let who = owner.id;
    const app = express();
    app.use((req, _res, next) => {
      (req as any).session = { userId: who };
      next();
    });
    app.use((await import("../src/routes/orchestration.js")).default);
    app.use(((_e, _req, res, _next) => {
      res.status(500).json({ error: "failed" });
    }) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const get = async (query: Record<string, string | number> | string, status = 200) => {
      const { port } = server.address() as AddressInfo;
      const search =
        typeof query === "string"
          ? query
          : new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]));
      const res = await fetch(`http://127.0.0.1:${port}/orchestration?${search}`);
      const data = (await res.json()) as any;
      expect(res.status, JSON.stringify(data)).toBe(status);
      return data;
    };
    const found = async (query: Record<string, string | number>) => {
      const { changes, more } = await get(query);
      return { ids: changes.map((c: { id: number }) => c.id), more };
    };
    const only = (...ids: number[]) => ({ ids, more: false });

    try {
      // Unfiltered history is unchanged, and doesn't reach the oldest records.
      const first = await found({ page: 1 });
      expect(first).toEqual({ ids: weekly, more: true });
      expect(await found({ q: "   " })).toEqual(first);

      // Beyond 30 records, in any letter case. % and _ are ordinary text.
      expect(await found({ q: "  NIGHT % sh " })).toEqual(only(ids[0]));
      expect(await found({ q: "night_%" })).toEqual(only());
      expect(await found({ q: "%" })).toEqual(only(ids[0]));
      // Including part of a word ending in the Greek capital sigma.
      for (const q of ["συντηρησ", "ΣΥΝΤΗΡΗΣ", "συντηρηση", "αθήνα"])
        expect(await found({ q }), q).toEqual(only(ids[1]));
      expect((await found({ q: "#" + ids[0] + " " + mark })).ids).toEqual([ids[0]]);
      // A number without # also finds longer numbers that end the same way.
      const own = inserted.filter((r) => r.owner === owner.id).map((r) => r.id);
      expect(await found({ q: `${ids[1]} ${mark}` })).toEqual(
        only(...own.filter((id) => String(id).endsWith(String(ids[1]))).reverse()),
      );

      // Newest first, at most 30 per page, without repeats or gaps.
      const q = mark + " evening";
      expect(await found({ q })).toEqual({ ids: evening.slice(0, 30), more: true });
      expect(await found({ q, page: 2 })).toEqual({ ids: evening.slice(30, 60), more: true });
      expect(await found({ q, page: 3 })).toEqual(only(...evening.slice(60)));
      expect(await found({ q, page: 4 })).toEqual(only());

      // Another operator's match adds no row and no further page. Its title and
      // number give the same answer as text that exists nowhere.
      expect(await found({ q: mark + " weekly" })).toEqual(only(...weekly));
      const nothing = await get({ q: "no such change" });
      expect(nothing).toMatchObject({ changes: [], more: false });
      expect(await get({ q: "private request" })).toEqual(nothing);
      expect(await get({ q: `#${ids[2]} ` + mark })).toEqual(nothing);
      // The search never filters the library.
      expect(nothing.books.map((b: any) => b.definition.title)).toEqual(["Library entry"]);

      // A linked change keeps its own request.
      expect((await found({ focus: ids[0] })).ids[0]).toBe(ids[0]);
      expect(await get({ focus: ids[2] }, 403)).toEqual(await get({ focus: 2147483647 }, 403));
      for (const invalid of [
        { focus: ids[0], q: "night" },
        { q: "a".repeat(101) },
        "q=night&q=shift",
        { q: "night", page: 0 },
      ])
        await get(invalid, 400);

      // Losing access answers with a refusal, never an empty result.
      await db.insert(accessRules).values({ userId: owner.id, grants: [] });
      expect(await get({ q: "night" }, 403)).not.toHaveProperty("changes");
      await db.delete(accessRules).where(eq(accessRules.userId, owner.id));
      expect(await found({ q: "night %" })).toEqual(only(ids[0]));
      // So does a failed read.
      const read = vi.spyOn(db, "transaction").mockRejectedValueOnce(new Error("Connection lost"));
      expect(await get({ q: "night" }, 500)).toEqual({ error: "failed" });
      read.mockRestore();

      // Administrators find everyone's changes until their role changes.
      who = admin.id;
      expect(await found({ q: mark + " private" })).toEqual(only(ids[2]));
      expect(await found({ q: mark + " weekly" })).toEqual({ ids: [ids[98], ...weekly.slice(0, 29)], more: true });
      expect(await found({ q: mark + " weekly", page: 2 })).toEqual(only(weekly[29]));
      await db.update(users).set({ role: "operator" }).where(eq(users.id, admin.id));
      expect(await found({ q: mark })).toEqual(only());
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  60000,
);
