import { expect } from "vitest";
import { eq } from "drizzle-orm";
import type { BookDraft, JobBlueprint } from "@workspace/api-zod";

// Run against the same disposable test app as the rollout tests. Keep DB imports
// after that test's socket-only guard, and go through the normal HTTP checks.
export async function checkCalendar(
  api: (path: string, body?: unknown, status?: number) => Promise<any>,
  use: (id: number) => void,
  owner: number,
  admin: number,
  definition: JobBlueprint,
  draft: BookDraft,
  dry: { bookId: number; values: { prefix: string } },
) {
  const {
    db,
    routerGroupsTable: groups,
    routersTable: routers,
    usersTable: users,
    accessRules,
    jobTemplatesTable: templates,
    workQueue: q,
  } = await import("@workspace/db");
  const [first, second] = definition.targetRouterIds;
  const model = "overlap" + owner;
  const startingWork = await db.select({ id: q.id }).from(q);
  await db.update(routers).set({ model }).where(eq(routers.id, first));
  const [group] = await db
    .insert(groups)
    .values({ name: model, smartRules: { match: "all", rules: [{ field: "model", value: model }] } })
    .returning();
  const [template] = await db
    .insert(templates)
    .values({
      createdBy: owner,
      definition: {
        ...definition,
        targetRouterIds: [],
        targetGroupIds: [group.id],
        settings: {
          ...definition.settings,
          window: { start: "23:00", end: "02:00", zone: "Europe/Athens", days: [2] },
        },
      },
    })
    .returning();
  const { id: bookId } = await api("/books", {
    definition: { ...draft, templateId: template.id, title: "Overnight" },
  });
  const input = { ...dry, bookId, due: "2030-01-02T00:30:00+02:00" };
  const forecast = await api("/preview", input);
  expect(forecast.windowOpen).toBe(true);
  expect(forecast.plannedEnd).toBe("2030-01-02T00:00:00.000Z");
  expect(forecast.overlaps).toEqual([]);
  expect((await api("/preview", { ...input, due: forecast.plannedEnd })).windowOpen).toBe(false);
  await api("/preview", { ...dry, due: "2030-01-01T23:59:00" }, 400);
  const other = { ...dry, due: "2030-01-01T23:59:00Z" };
  const prior = await api("/preview", other);
  const request = {
    ...other,
    requestKey: crypto.randomUUID(),
    fingerprint: prior.fingerprint,
    overlapToken: prior.overlapToken,
  };
  const { id } = await api("/submit", {
    ...input,
    requestKey: crypto.randomUUID(),
    fingerprint: forecast.fingerprint,
    overlapToken: forecast.overlapToken,
  });
  const focus = `?focus=${id}`;
  expect((await api(focus)).changes[0].id).toBe(id);
  // A changed calendar needs a fresh acknowledgment; the warning isn't a lock.
  expect((await api("/submit", request, 409)).error).toContain("calendar changed");
  const refreshed = await api("/preview", other);
  expect(refreshed.overlaps).toEqual([
    {
      id,
      title: "Overnight",
      due: "2030-01-01T22:30:00.000Z",
      end: forecast.plannedEnd,
      deviceIds: [first],
      paused: false,
      estimated: false,
    },
  ]);
  expect((await api("/preview", { ...other, due: forecast.plannedEnd })).overlaps).toEqual([]);
  expect((await api("/preview", { ...other, due: "2030-01-01T21:30:00Z" })).overlaps).toEqual([]);
  const accepted = await api("/submit", { ...request, overlapToken: refreshed.overlapToken });
  await api(`/changes/${accepted.id}`, { action: "cancel" });
  // A new preview re-resolves membership; a scheduled request keeps its snapshot.
  await db.update(routers).set({ model: null }).where(eq(routers.id, first));
  await db.update(routers).set({ model }).where(eq(routers.id, second));
  const moved = await api("/preview", input);
  expect(moved.devices.map((d: { id: number }) => d.id)).toEqual([second]);
  expect(moved.overlaps).toEqual([]);
  expect((await api("/preview", other)).overlaps[0].deviceIds).toEqual([first]);
  await db.insert(accessRules).values({ userId: owner, grants: [] });
  await api("/preview", other, 403);
  await api(focus, undefined, 403);
  await api("/submit", { ...request, requestKey: crypto.randomUUID() }, 403);
  await db.delete(accessRules).where(eq(accessRules.userId, owner));
  use(admin);
  const [personal] = await db.insert(templates).values({ createdBy: admin, definition }).returning();
  const personalBook = await api("/books", { definition: { ...draft, templateId: personal.id } });
  const test = { ...other, bookId: personalBook.id };
  expect((await api("/preview", test)).overlaps).toHaveLength(1);
  await api(`/changes/${id}`, { action: "pause" });
  expect((await api("/preview", test)).overlaps[0].paused).toBe(true);
  await api(`/changes/${id}`, { action: "resume" }, 403);
  await db.update(users).set({ role: "operator" }).where(eq(users.id, admin));
  const restricted = await api("/preview", test);
  expect(restricted.overlaps).toEqual([]);
  expect(restricted.overlapMore).toBe(false);
  expect(JSON.stringify(restricted)).not.toContain("Overnight");
  await api(focus, undefined, 403);
  await api(`/changes/${id}`, { action: "cancel" }, 403);
  use(owner);
  await api(`/changes/${id}`, { action: "cancel" });
  use(admin);
  // Hidden changes must not even affect a token when they appear/disappear.
  expect((await api("/preview", test)).overlapToken).toBe(restricted.overlapToken);
  await db.update(users).set({ role: "admin" }).where(eq(users.id, admin));
  use(owner);
  expect((await api("/preview", other)).overlaps).toEqual([]);
  expect(await db.select({ id: q.id }).from(q)).toHaveLength(startingWork.length);
}
