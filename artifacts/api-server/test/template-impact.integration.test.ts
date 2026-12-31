import { expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import express from "express";
import type { AddressInfo } from "node:net";
import type { TemplateImpact } from "@workspace/api-zod";

it.skipIf(!process.env.IMPACT_TEST_DB)(
  "lists only the owner's runbook versions for the current template revision and never writes",
  async () => {
    const url = new URL(process.env.IMPACT_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      !url.searchParams.get("host")?.startsWith("/tmp/") ||
      url.pathname !== "/impact_test"
    )
      throw Error("Requires a disposable impact_test database");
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
    const definition = { name: "PRIVATE_NAME", scriptCode: "PRIVATE_COMMANDS" };
    const [source, unused, other, busy] = await db
      .insert(templates)
      .values([
        { createdBy: owner.id, revision: 3, definition },
        { createdBy: owner.id, revision: 1, definition },
        { createdBy: owner.id, revision: 3, definition },
        { createdBy: owner.id, revision: 3, definition },
      ])
      .returning();
    const saved = (title: unknown, revision?: unknown, templateId: unknown = source.id) => ({
      title,
      templateId,
      revision,
      bindings: [{ name: "PRIVATE_INPUT", source: "input", value: "PRIVATE_VALUE" }],
      steps: ["review", "change", "validate"],
      configuration: {
        ...definition,
        targetRouterIds: [6, 8],
        inputs: [{ name: "PRIVATE_INPUT", kind: "text" }],
        settings: { validateContains: "PRIVATE_TEXT" },
      },
    });
    const row = (series: string, revision: number, definition: unknown, by = owner.id) => ({
      owner: by,
      series,
      revision,
      definition,
    });
    const legacy = saved("Legacy", 3);
    const books = await db
      .insert(runbooks)
      .values([
        // Version 2 was never saved. The latest version now uses another template.
        row("moved", 1, saved("Moved", 3)),
        row("moved", 3, saved("Moved", 3, other.id)),
        row("edge", 1, saved("Edge", 2)),
        row("edge", 2, saved("Edge", 3)),
        row("legacy", 1, { ...legacy, configuration: undefined }),
        row("blank", 1, saved(undefined)),
        row("text", 1, saved("Text revision", "3")),
        // No readable template reference, another owner, and another template.
        row("unlinked", 1, { title: "Unlinked" }),
        row("quoted", 1, saved("Quoted", 3, String(source.id))),
        row("foreign", 1, saved("Foreign", 3), admin.id),
        row("elsewhere", 1, saved("Elsewhere", 3, other.id)),
      ])
      .returning();
    const [change] = await db
      .insert(changes)
      .values({
        owner: owner.id,
        bookId: books[3].id,
        state: "scheduled",
        plan: { definition: saved("Edge", 3), values: { PRIVATE_INPUT: "PRIVATE_VALUE" } },
        history: [],
        snapshots: [],
        requestKey: "pending-request",
      })
      .returning();
    let userId = owner.id,
      token = false;
    const app = express();
    app.use((req, _res, next) => {
      if (token) Object.assign(req, { apiTokenAuth: { userId } });
      else req.session = { userId } as typeof req.session;
      next();
    });
    app.use((await import("../src/routes/templates.js")).default);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    async function read(query: string, status = 200) {
      const response = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/job-templates/impact?${query}`,
      );
      const content = await response.text();
      expect(response.status, content).toBe(status);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(content).not.toMatch(
        /PRIVATE_|scriptCode|bindings|configuration|targetRouterIds|series|owner|Foreign|Elsewhere|Unlinked|Quoted/,
      );
      // The app's own error handler is not mounted here, so only read results.
      return (response.ok ? JSON.parse(content) : {}) as TemplateImpact;
    }
    const query = `templateId=${source.id}&revision=3`;
    try {
      const result = await read(query);
      expect(result).toMatchObject({ affected: 3, outdated: 1, unknown: 2, page: 1, pages: 1 });
      const [moved, , edgeOne, edgeTwo, old, blank, text] = books;
      expect(result.items).toEqual([
        { id: old.id, title: "Legacy", version: 1, latest: true, state: "affected", templateRevision: 3 },
        { id: edgeTwo.id, title: "Edge", version: 2, latest: true, state: "affected", templateRevision: 3 },
        { id: moved.id, title: "Moved", version: 1, latest: false, state: "affected", templateRevision: 3 },
        { id: edgeOne.id, title: "Edge", version: 1, latest: false, state: "outdated", templateRevision: 2 },
        { id: text.id, title: "Text revision", version: 1, latest: true, state: "unknown" },
        { id: blank.id, version: 1, latest: true, state: "unknown" },
      ]);
      expect(await read(`templateId=${unused.id}&revision=1`)).toEqual({
        templateId: unused.id,
        revision: 1,
        affected: 0,
        outdated: 0,
        unknown: 0,
        page: 1,
        pages: 1,
        items: [],
      });

      // A large library pages without gaps or repeats, affected versions first.
      await db
        .insert(runbooks)
        .values(
          Array.from({ length: 245 }, (_, i) =>
            row("large", i + 1, saved(`Large ${i + 1}`, i % 2 ? 1 : 3, busy.id)),
          ),
        );
      const large = `templateId=${busy.id}&revision=3`;
      const pages: TemplateImpact[] = [];
      for (let page = 1; page <= 25; page++) pages.push(await read(`${large}&page=${page}`));
      const items = pages.flatMap((page) => page.items);
      for (const page of pages)
        expect(page).toMatchObject({ affected: 123, outdated: 122, unknown: 0, pages: 25 });
      expect(pages.map((page) => page.items.length)).toEqual([...Array(24).fill(10), 5]);
      expect(new Set(items.map((item) => item.id)).size).toBe(245);
      expect(items.slice(0, 123).every((item) => item.state === "affected")).toBe(true);
      expect(items.slice(123).every((item) => item.state === "outdated")).toBe(true);
      expect(items.filter((item) => item.latest)).toEqual([items[0]]);
      expect(await read(`${large}&page=900`)).toEqual(pages[24]);

      const before = await db.select().from(runbooks).orderBy(runbooks.id);
      for (const malformed of [
        "",
        `templateId=${source.id}`,
        "templateId=0&revision=1",
        `templateId=${source.id}&revision=-3`,
        `templateId=${source.id}&revision=3e0`,
        "templateId=9999999999&revision=1",
        query + "&page=0",
        query + "&revision=3",
        query + "&owner=2",
      ])
        await read(malformed, 400);
      await read(`templateId=${source.id}&revision=2`, 409);
      await read("templateId=900&revision=1", 404);

      // Ownership, session and access are checked again on each request.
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
      await db.delete(accessRules);
      expect(await read(query)).toEqual(result);
      await db.update(templates).set({ retiredAt: new Date() }).where(eq(templates.id, source.id));
      await read(query, 404);

      expect(await db.select().from(runbooks).orderBy(runbooks.id)).toEqual(before);
      expect(await db.select().from(changes)).toEqual([change]);
      for (const table of [changeReviews, workQueue, auditLogTable])
        expect(await db.select().from(table)).toHaveLength(0);
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
