import { expect } from "vitest";
import { eq, inArray } from "drizzle-orm";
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
  await api(`/calendar?zone=UTC&month=2030-01`, undefined, 403);
  await api(`/calendar?zone=UTC&focus=${id}`, undefined, 403);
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
  // Keep the read-only calendar scenario on its own account, independent
  // of the rollout test's per-operator request budget.
  const [viewer] = await db
    .insert(users)
    .values({
      role: "operator",
      username: `calendar${owner}`,
      passwordHash: "unused",
    })
    .returning({ id: users.id });
  use(viewer.id);
  try {
    await checkCalendarPages(api, use, viewer.id, admin, id);
  } finally {
    use(owner);
    await db.delete(users).where(eq(users.id, viewer.id));
  }
  expect(await db.select({ id: q.id }).from(q)).toHaveLength(startingWork.length);
}

// Synthetic starts only: no queue entries, jobs or device activity.
async function checkCalendarPages(
  api: (path: string, body?: unknown, status?: number) => Promise<any>,
  use: (id: number) => void,
  owner: number,
  admin: number,
  originalId: number,
) {
  const { db, changes } = await import("@workspace/db");
  const [original] = await db.select().from(changes).where(eq(changes.id, originalId));
  const row = (due: string, title: string, user = owner) => ({
    owner: user,
    bookId: original.bookId,
    state: "scheduled",
    requestKey: crypto.randomUUID(),
    due: new Date(due),
    snapshots: [],
    history: [],
    plan: { ...(original.plan as object), definition: { title } },
  });
  const inserted = await db
    .insert(changes)
    .values([
      // Athens changes from +02 to +03 on March 31, 2030. Ties cross pages.
      ...Array.from({ length: 32 }, (_, i) =>
        row("2030-03-30T22:00:00Z", i === 31 ? "Night % shift" : "Evening"),
      ),
      row("2030-03-31T20:59:59.999Z", "Closing"),
      row("2030-02-28T22:00:00Z", "March opening"),
      row("2030-02-28T21:59:59.999Z", "February closing"),
      row("2030-03-31T21:00:00Z", "April opening"),
      row("2030-03-31T12:00:00Z", "Private request", admin),
      // Both occurrences of 03:30 are on the same 25-hour local day.
      row("2030-10-26T21:00:00Z", "Midnight"),
      row("2030-10-27T00:30:00Z", "Summer"),
      row("2030-10-27T01:30:00Z", "Winter"),
      row("2030-10-27T21:59:59Z", "End"),
      row("2030-10-27T22:00:00Z", "Tomorrow"),
    ])
    .returning({ id: changes.id });
  const ids = inserted.map((r) => r.id);
  const calendar = "/calendar?zone=Europe%2FAthens";
  const march = calendar + "&month=2030-03";
  const day = march + "&day=31";
  const idsOn = (data: { changes: { id: number }[] }) => data.changes.map((r) => r.id);
  try {
    const month = await api(march);
    expect(month).toMatchObject({ month: "2030-03", page: 1, pages: 2, total: 34 });
    expect(month.counts).toEqual([1, ...Array(29).fill(0), 33]);
    expect(idsOn(month)).toEqual([ids[33], ...ids.slice(0, 29)]);
    expect(idsOn(await api(march + "&page=2"))).toEqual(ids.slice(29, 33));
    expect(idsOn(await api(day))).toEqual(ids.slice(0, 30));
    const second = await api(day + "&page=2");
    expect(second.counts).toEqual(month.counts);
    expect(idsOn(second)).toEqual(ids.slice(30, 33));
    expect(second.changes[0]).toMatchObject({ deviceCount: 1, title: "Evening" });
    expect(second.changes[0]).not.toHaveProperty("ids");
    expect(await api(calendar + "&focus=" + ids[31])).toEqual(second);
    expect(idsOn(await api(march + "&q=NIGHT%20%25"))).toEqual([ids[31]]);
    expect(idsOn(await api(day + "&q=%23" + ids[32]))).toEqual([ids[32]]);
    expect(await api(march + "&q=private")).toMatchObject({
      total: 0,
      changes: [],
      counts: Array(31).fill(0),
    });
    expect(await api(march + "&day=2&page=500")).toMatchObject({ total: 0, page: 1, changes: [] });
    expect(idsOn(await api(calendar + "&month=2030-02"))).toEqual([ids[34]]);
    expect(idsOn(await api(calendar + "&month=2030-04"))).toEqual([ids[35]]);
    expect(idsOn(await api(calendar + "&month=2030-10&day=27"))).toEqual(ids.slice(37, 41));
    expect((await api("/calendar?zone=UTC&month=2030-03")).counts[29]).toBe(32);
    const hidden = await api(calendar + "&focus=" + ids[36], undefined, 403);
    expect(hidden).toEqual(await api(calendar + "&focus=2147483647", undefined, 403));
    for (const invalid of [
      calendar,
      calendar + "&month=2030-02&day=29",
      march + "&day=0",
      march + "&day=32",
      march + "&focus=" + ids[31],
      march + "&q=" + "a".repeat(101),
      march + "&page=1.5",
      march + "&day=2&day=3",
      "/calendar?month=2030-03&zone=Invalid/Zone",
    ])
      await api(invalid, undefined, 400);
    use(admin);
    expect((await api(march)).counts[30]).toBe(34);
    expect(idsOn(await api(calendar + "&focus=" + ids[36]))).toContain(ids[36]);
  } finally {
    await db.delete(changes).where(inArray(changes.id, ids));
  }
}
