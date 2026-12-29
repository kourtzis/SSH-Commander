import { expect, it, vi } from "vitest";
import express from "express";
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
      who = other.id;
      const otherPage = await get(first);
      expect(otherPage.total).toBe(8928);
      expect(JSON.stringify(otherPage)).not.toContain("owner job");
      who = admin.id;
      expect(await get(first)).toMatchObject({ total: 8928 * 3, dayTotal: 288 * 3 });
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
