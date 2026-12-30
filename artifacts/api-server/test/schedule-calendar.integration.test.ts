import { expect, it, vi } from "vitest";
import express from "express";
import { inArray } from "drizzle-orm";
import type { AddressInfo } from "node:net";

// Deliberately import only the schedules router, not the server, queue or dispatcher.
it.skipIf(!process.env.CALENDAR_TEST_DB)(
  "scopes calendar counts, titles, windows and pages before projection",
  async () => {
    const url = new URL(process.env.CALENDAR_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/calendar_test" ||
      !/^\/tmp\/calendar\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Requires isolated local calendar_test database");
    vi.stubEnv("DATABASE_URL", url.toString());
    const { db, pool, usersTable, batchJobsTable, schedulesTable } = await import("@workspace/db");
    const router = (await import("../src/routes/schedules.js")).default;
    const app = express();
    let who: number | undefined;
    app.use((req, _res, next) => {
      (req as any).session = { userId: who };
      next();
    });
    app.use(router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    try {
      const [owner, other, admin] = await db
        .insert(usersTable)
        .values(
          ["owner", "other", "admin"].map((username) => ({
            username,
            role: username === "admin" ? ("admin" as const) : ("operator" as const),
            passwordHash: "unused",
          })),
        )
        .returning();
      const window = { days: [1, 2, 3, 4, 5, 6, 0], start: "00:00", end: "01:00", zone: "UTC" };
      const [owned, hidden] = await db
        .insert(batchJobsTable)
        .values(
          [owner, other].map((user) => ({
            name: `${user.username} job`,
            scriptCode: "internal script",
            createdBy: user.id,
            status: "scheduled" as const,
            rollout: { settings: { window }, private: "internal plan" },
          })),
        )
        .returning();
      const base = {
        name: "First",
        createdBy: owner.id,
        jobId: owned.id,
        type: "interval" as const,
        intervalMinutes: 5,
        nextRunAt: new Date("2090-01-01T00:00Z"),
      };
      await db
        .insert(schedulesTable)
        .values([
          base,
          { ...base, name: "Paused", enabled: false },
          { ...base, name: "No next", nextRunAt: null },
          { ...base, name: "Wrong owner", jobId: hidden.id },
          { ...base, name: "Other schedule", jobId: hidden.id, createdBy: other.id },
        ]);
      const get = async (q: string, status = 200) => {
        const result = await fetch(
          `http://127.0.0.1:${(server.address() as AddressInfo).port}/schedules/calendar?${q}`,
        );
        expect(result.status).toBe(status);
        if (status === 200) expect(result.headers.get("cache-control")).toContain("no-store");
        return result.json();
      };
      const month = "year=2090&month=1&zone=UTC";
      const first = month + "&day=31";
      who = owner.id;
      expect(await get(month)).toMatchObject({ entries: [], total: 8928 });
      const page = await get(first);
      expect(page).toMatchObject({ dayTotal: 288, total: 8928, page: 1, pages: 10 });
      expect(page.entries[0]).toMatchObject({ jobName: "owner job", window, windowOpen: true });
      expect(page.entries[12].windowOpen).toBe(false);
      expect(JSON.stringify(page)).not.toMatch(/other|internal|Paused|Wrong owner|No next/i);
      const last = await get(first + "&page=9999");
      expect(last.page).toBe(10);
      expect(last.entries.at(-1).datetime).toBe("2090-01-31T23:55:00.000Z");
      for (const q of [
        "year=2090&month=2&day=29",
        "month=1",
        "year=2090&month=1&zone=bogus",
        ...["day=0", "page=1", "day=1&day=2", "day=1&page=-1", "day=1.5", "day=1e1", "id=1"].map(
          (s) => month + "&" + s,
        ),
      ])
        await get(q, 400);
      // A time picks the page from the same authorized runs.
      const at = await get(first + "&time=22%3A02");
      expect(at).toMatchObject({ page: 9, pages: 10, dayTotal: 288, jump: { clock: "once", index: 25 } });
      expect(at.entries[25].datetime).toBe("2090-01-31T22:05:00.000Z");
      const late = await get(first + "&time=23%3A56");
      expect(late).toMatchObject({ page: 10, jump: { clock: "once" } });
      expect(late.jump).not.toHaveProperty("index");
      expect(await get(first)).not.toHaveProperty("jump");
      for (const q of ["time=24:00", "time=9:00", "time=09:60", "time=", "time=09:00&page=2", "time=09:00&time=10:00"])
        await get(`${first}&${q}`, 400);
      await get(`${month}&time=09:00`, 400);
      // Search authorized rows only, before anything is counted or paged.
      await db.insert(schedulesTable).values([
        { ...base, name: "Έλεγχος 50%_core (A+B)", intervalMinutes: 60 },
        { ...base, name: "Quarter hour \\ 'x'; --", intervalMinutes: 15 },
      ]);
      const search = (q: string, more = "") => get(`${first}${more}&q=${encodeURIComponent(q)}`);
      // The time counts only what the search left: 22 hourly starts come first.
      expect((await search("core", "&time=21%3A30")).jump).toMatchObject({ index: 22 });
      const everything = 8928 + 31 * 24 + 31 * 96;
      expect(await search("fIrS")).toMatchObject({ total: 8928, dayTotal: 288, pages: 10 });
      // A match that starts on a later page of the full day is on page one here.
      const special = await search(" 50%_CORE (a+b) ");
      expect(special).toMatchObject({ total: 744, dayTotal: 24, page: 1, pages: 1 });
      expect(special.counts).toEqual(Array(31).fill(24));
      expect(new Set(special.entries.map((e: any) => e.scheduleName))).toEqual(
        new Set(["Έλεγχος 50%_core (A+B)"]),
      );
      expect((await search("έλεγχος")).total).toBe(744);
      const beyond = await search("\\ 'x'; --", "&page=4");
      expect(beyond).toMatchObject({ dayTotal: 96, page: 4, pages: 4 });
      expect(beyond.entries).toHaveLength(6);
      expect(beyond.entries.at(-1).datetime).toBe("2090-01-31T23:45:00.000Z");
      expect((await search("owner job")).total).toBe(everything);
      expect((await search("   ")).total).toBe(everything);
      expect((await get(`${month}&q=first`)).total).toBe(8928);
      // Hidden, paused, unscheduled and unmatched names all look the same.
      const none = { total: 0, dayTotal: 0, page: 1, pages: 1, entries: [], counts: Array(31).fill(0) };
      for (const q of ["other", "Wrong owner", "Paused", "No next", "internal", "no such name", "%%", ".*"])
        expect(await search(q, "&page=9"), q).toMatchObject(none);
      for (const q of ["x".repeat(101), "a\u0000b", "a\nb"]) await get(`${first}&q=${encodeURIComponent(q)}`, 400);
      await get(`${first}&q=a&q=b`, 400);
      await db.delete(schedulesTable).where(inArray(schedulesTable.intervalMinutes, [15, 60]));
      who = other.id;
      expect((await search("first")).total).toBe(0);
      expect((await search("other")).total).toBe(8928);
      const otherPage = await get(first);
      expect(otherPage.total).toBe(8928);
      expect(JSON.stringify(otherPage)).not.toContain("owner job");
      who = admin.id;
      expect(await get(first)).toMatchObject({ total: 8928 * 3, dayTotal: 288 * 3 });
      // Three schedules share each start, so an administrator's page differs.
      const shared = await get(first + "&time=22%3A02");
      expect(shared).toMatchObject({ page: 27, jump: { index: 15 } });
      expect(shared.entries[14].datetime).toBe("2090-01-31T22:00:00.000Z");
      expect(new Set(shared.entries.slice(15, 18).map((e: any) => e.datetime))).toEqual(
        new Set(["2090-01-31T22:05:00.000Z"]),
      );
      expect(await search("OTHER JOB")).toMatchObject({ total: 8928 * 2, dayTotal: 288 * 2 });
      await db
        .insert(schedulesTable)
        .values(Array.from({ length: 501 }, () => ({ ...base, intervalMinutes: 1 })));
      const many = await get(first + "&page=99999999");
      expect(many.total).toBe(8928 * 3 + 501 * 44640);
      expect(many.entries.at(-1).datetime).toBe("2090-01-31T23:59:00.000Z");
      expect(many.entries.length).toBeLessThanOrEqual(30);
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  15000,
);
