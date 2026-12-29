import { expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import express from "express";
import type { AddressInfo } from "node:net";
import type { RunbookComparison } from "@workspace/api-zod";

it.skipIf(!process.env.COMPARISON_TEST_DB)(
  "compares only saved fields of authorized revisions without previews, current settings or raw text",
  async () => {
    const url = new URL(process.env.COMPARISON_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      !url.searchParams.get("host")?.startsWith("/tmp/") ||
      url.pathname !== "/comparison_test"
    )
      throw Error("Requires a disposable comparison_test database");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable,
      runbooks,
      jobTemplatesTable: templates,
      changes,
      changeReviews,
      workQueue,
      accessRules,
      auditLogTable,
    } = await import("@workspace/db");
    const [owner, admin] = await db
      .insert(usersTable)
      .values([
        { username: "owner", role: "operator", passwordHash: "unused" },
        { username: "administrator", role: "admin", passwordHash: "unused" },
      ])
      .returning();
    const [source] = await db
      .insert(templates)
      .values({
        createdBy: owner.id,
        revision: 2,
        definition: { settings: { batchSize: 99, validateContains: "PRIVATE_CURRENT" } },
      })
      .returning();
    const settings = {
      batchSize: 2,
      canary: 1,
      strategy: "staged",
      requireContinue: true,
      preBackup: false,
      stopAt: 2,
      delaySeconds: 0,
      notify: "none",
      validateContains: "PRIVATE_TEXT",
      window: { days: [3, 1], zone: "Europe/Athens", start: "06:20", end: "08:00" },
    };
    const configuration = {
      name: "PRIVATE_TITLE",
      scriptCode: "PRIVATE_COMMANDS",
      targetRouterIds: [6, 8],
      targetGroupIds: [],
      inputs: [
        { name: "node", kind: "text" },
        { name: "suffix", kind: "text" },
        { name: "apiToken", kind: "text" },
      ],
      timeoutSeconds: 60,
      autoConfirm: true,
      retryCount: 1,
      retryBackoffSeconds: 2,
      settings,
    };
    const draft = {
      title: "PRIVATE_TITLE",
      revision: 1,
      templateId: source.id,
      bindings: [
        { name: "node", source: "name" },
        { name: "suffix", source: "input" },
        { name: "apiToken", source: "input", value: "PRIVATE_VALUE" },
      ],
      steps: ["health", "backup", "review", "change", "validate"],
      age: 15,
      verifyBackup: false,
      checkPolicy: false,
      failure: "hold",
      configuration,
    };
    const revised = {
      ...draft,
      revision: 2,
      failure: "stop",
      checkPolicy: true,
      age: 30,
      steps: ["backup", "health", "review", "change", "validate", "notify"],
      bindings: [
        { name: "node", source: "site" },
        { name: "count", source: "input" },
      ],
      configuration: {
        ...configuration,
        inputs: [
          { name: "node", kind: "text" },
          { name: "count", kind: "number" },
        ],
        targetRouterIds: [8, 6],
        settings: { ...settings, batchSize: 3, window: { ...settings.window, days: [1, 3] } },
      },
    };
    const [a, b, legacy, other, foreign] = await db
      .insert(runbooks)
      .values([
        { owner: owner.id, series: "alpha", revision: 1, definition: draft },
        { owner: owner.id, series: "alpha", revision: 2, definition: revised },
        {
          owner: owner.id,
          series: "alpha",
          revision: 3,
          definition: { ...draft, templateId: 900, configuration: undefined },
        },
        { owner: owner.id, series: "beta", revision: 1, definition: draft },
        { owner: admin.id, series: "other", revision: 1, definition: draft },
      ])
      .returning();
    let userId = owner.id,
      token = false;
    const app = express();
    app.use((req, _res, next) => {
      if (token) Object.assign(req, { apiTokenAuth: { userId } });
      else req.session = { userId } as typeof req.session;
      next();
    });
    app.use((await import("../src/routes/orchestration.js")).default);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    async function read(query: string, status = 200) {
      const response = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/orchestration/comparison?${query}`,
      );
      expect(response.status).toBe(status);
      expect(response.headers.get("cache-control")).toContain("no-store");
      const content = await response.text();
      expect(content).not.toMatch(
        /PRIVATE_|apiToken|scriptCode|validateContains|credential|password|digest|address":|username/i,
      );
      return JSON.parse(content) as RunbookComparison;
    }
    try {
      const query = `from=${a.id}&to=${b.id}`;
      const result = await read(query);
      expect(result).toEqual(await read(query));
      expect(result.from).toMatchObject({ id: a.id, source: "changed", snapshot: true });
      expect(result.to).toMatchObject({ id: b.id, source: "current", snapshot: true });
      const field = (label: string, comparison = result) => comparison.rows.find((r) => r.label === label);
      expect(field("Batch size")).toMatchObject({ before: "2", after: "3", change: "modified" });
      expect(field("Template revision")?.change).toBe("modified");
      expect(field("Direct devices")?.change).toBe("modified");
      expect(field("Check reachability")).toMatchObject({
        before: "Step 1",
        after: "Step 2",
        change: "modified",
      });
      expect(field("Notify")?.change).toBe("added");
      expect(field("Require compliance")?.change).toBe("modified");
      expect(field("On pre-check failure")?.change).toBe("modified");
      expect(field("Maintenance window")?.change).toBe("unchanged");
      expect(field("Output match")?.before).toContain("masked");
      expect(field("Masked input 1 · type")?.change).toBe("removed");
      expect(field("count · type")?.change).toBe("added");
      expect(field("suffix · binding")?.change).toBe("removed");
      expect(field("node · binding")?.after).toContain("Site");
      expect(field("suffix · binding", await read(`from=${b.id}&to=${a.id}`))?.change).toBe("added");
      expect((await read(`from=${a.id}&to=${a.id}`)).rows.every((r) => r.change === "unchanged")).toBe(true);
      const old = await read(`from=${legacy.id}&to=${b.id}`);
      expect(old.from).toMatchObject({ snapshot: false, source: "unavailable" });
      expect(field("Batch size", old)).toMatchObject({ change: "unknown", before: "Not saved" });
      expect(field("Template ID", old)?.change).toBe("modified");
      await db.update(templates).set({ retiredAt: new Date() }).where(eq(templates.id, source.id));
      const retired = await read(query);
      expect(retired.to.source).toBe("unavailable");
      expect(retired.rows).toEqual(result.rows);
      for (const id of [other.id, foreign.id, 900]) await read(`from=${a.id}&to=${id}`, 404);
      for (const malformed of [
        "",
        "from=0&to=1",
        "from=-1&to=1",
        "from=1e1&to=2",
        "from=1.5&to=2",
        query + "&from=1",
        query + "&owner=8",
      ])
        await read(malformed, 400);
      userId = admin.id;
      await read(query, 404);
      userId = 0;
      await read(query, 401);
      userId = owner.id;
      token = true;
      await read(query, 403);
      token = false;
      await db.insert(accessRules).values({ userId, grants: [] });
      await read(query, 403);
      expect(await db.select().from(runbooks).orderBy(runbooks.id)).toEqual([a, b, legacy, other, foreign]);
      for (const table of [changes, changeReviews, workQueue, auditLogTable])
        expect(await db.select().from(table)).toHaveLength(0);
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
