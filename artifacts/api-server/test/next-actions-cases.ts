import { expect } from "vitest";
import { eq, inArray } from "drizzle-orm";
import type { PersonalActionPage } from "@workspace/api-zod";

// Reuse the governance suite's socket-only database, signed-in route and
// three synthetic accounts. No jobs, task dispatch or live inspections.
export async function checkNextActions(
  api: (path: string) => Promise<{ status: number; data: any }>,
  use: (id: number) => void,
  admin: number,
  owner: number,
  checker: number,
  device: number,
  other: number,
) {
  const { db, accessRules, changeReviews, changes } = await import("@workspace/db");
  const path = "governance/actions";
  async function read(page = 1): Promise<PersonalActionPage> {
    const response = await api(`${path}?page=${page}`);
    expect(response.status, JSON.stringify(response.data)).toBe(200);
    return response.data;
  }
  use(owner);
  expect(await read()).toMatchObject({ items: [], total: 0, page: 1, pages: 1 });
  for (const bad of ["0", "1.5", "2&page=3", "-1"]) {
    expect((await api(`${path}?page=${bad}`)).status).toBe(400);
  }
  const now = Date.now();
  const request = (requester: number, minutes: number, ids = [device]) => ({
    requester,
    state: "pending",
    kind: "job",
    digest: "not-for-display",
    scope: { ids },
    expiresAt: new Date(now + minutes * 60000),
  });
  const approved = (requester: number, minutes: number) => ({
    ...request(requester, minutes),
    state: "approved",
    reviewer: admin,
  });
  const reviews = await db
    .insert(changeReviews)
    .values([
      request(owner, 2),
      approved(owner, 5),
      request(owner, -1),
      request(owner, 1, [device, other]),
      request(checker, 8),
      { ...request(owner, 3), kind: "upgrade" },
      approved(owner, -1),
      { ...request(admin, 4), state: "approved", reviewer: checker },
      { ...request(owner, 4), state: "released" },
      ...Array.from({ length: 33 }, () => request(owner, 30)),
    ])
    .returning();
  const change = (state: string, paused: boolean) => ({
    owner,
    bookId: 1,
    state,
    paused,
    requestKey: crypto.randomUUID(),
    plan: { title: "hidden plan" },
    history: [],
    snapshots: [],
  });
  const records = await db
    .insert(changes)
    .values([
      change("held", false),
      change("scheduled", true),
      change("completed", true),
      { ...change("running", true), reviewId: reviews[1].id },
      { ...change("held", true), owner: admin },
      ...Array.from({ length: 32 }, () => change("completed", false)),
    ])
    .returning({ id: changes.id });

  try {
    const full = await read();
    expect(full.total).toBe(3);
    expect(full.items.map((item) => [item.id, item.action])).toEqual([
      [reviews[1].id, "release"],
      [records[0].id, "held"],
      [records[1].id, "paused"],
    ]);
    expect(full.nextExpiry).toBe(reviews[1].expiresAt.toISOString());
    expect(JSON.stringify(full)).not.toMatch(/hidden plan|not-for-display|requester|scope|device/);
    use(admin);
    const all = await read();
    expect(all).toMatchObject({ total: 39, page: 1, pages: 8 });
    expect(all.items.map((row) => row.id)).toEqual([3, 0, 5, 7, 4].map((i) => reviews[i].id));
    expect(all.items[2]).toMatchObject({ subject: "upgrade", action: "review" });
    expect(all.items[3].action).toBe("release");
    expect((await read(100)).items.at(-1)).toEqual({ id: records[4].id, action: "held", subject: "change" });

    // A grant must cover every target, and review alone never authorizes
    // release. Scoped homes do not include even their own full change records.
    const grant = (userId: number, operations: string[]) => ({
      userId,
      grants: [{ type: "device", id: device, operations }],
    });
    await db.insert(accessRules).values([grant(checker, ["view", "review"]), grant(owner, ["view", "run"])]);
    use(checker);
    const first = await read();
    expect(first).toMatchObject({ total: 34, pages: 7, nextExpiry: reviews[0].expiresAt.toISOString() });
    const ids = [];
    for (let page = 1; page <= first.pages; page++) {
      const result = await read(page);
      expect(result.items.length).toBeLessThanOrEqual(5);
      ids.push(...result.items.map((item) => item.id));
    }
    expect(ids).toEqual([reviews[0].id, ...reviews.slice(9).map((r) => r.id)]);
    await db.update(accessRules).set({ grants: [] }).where(eq(accessRules.userId, checker));
    expect(await read()).toEqual({ total: 0, page: 1, pages: 1, items: [], checked: 0, attention: 0 });
    use(owner);
    expect((await read()).items).toMatchObject([{ id: reviews[1].id, action: "release" }]);
    await db
      .update(accessRules)
      .set(grant(owner, ["view", "review"]))
      .where(eq(accessRules.userId, owner));
    expect((await read()).items).toMatchObject([{ id: reviews[4].id, action: "review" }]);
    // Reading the dashboard never executes the inbox expiry sweep.
    const [past] = await db.select().from(changeReviews).where(eq(changeReviews.id, reviews[2].id));
    expect(past.state).toBe("pending");
  } finally {
    use(admin);
    await db.delete(accessRules).where(inArray(accessRules.userId, [checker, owner]));
    await db.delete(changes).where(
      inArray(
        changes.id,
        records.map((c) => c.id),
      ),
    );
    await db.delete(changeReviews).where(
      inArray(
        changeReviews.id,
        reviews.map((r) => r.id),
      ),
    );
  }
}
