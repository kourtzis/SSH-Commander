import { expect } from "vitest";
import { eq } from "drizzle-orm";
import type { DeviceAccessPage } from "@workspace/api-zod";

// Called only inside the disposable governance database. Compare the inverse
// read to the normal live resolver and account evaluator, not a second mock.
export async function checkDeviceAccess(
  api: (
    path: string,
    body?: unknown,
    method?: string,
    bearer?: string,
  ) => Promise<{ status: number; data: any }>,
  signIn: (id: number) => void,
  admin: number,
) {
  const {
    db,
    usersTable: users,
    routersTable: devices,
    routerGroupsTable: groups,
    groupRoutersTable: links,
    groupSubgroupsTable: edges,
    accessRules,
    apiTokensTable: tokens,
  } = await import("@workspace/db");
  const { access, actor, operations, rules } = await import("../src/lib/governance/access.js");
  const { generateApiToken } = await import("../src/lib/api-token-auth.js");
  const [device, other] = await db
    .insert(devices)
    .values(
      [1, 2].map((i) => ({
        name: `Review device ${i}`,
        ipAddress: `192.0.2.${i + 20}`,
        sshUsername: "never-return",
        model: i === 1 ? "Alpha" : "Beta",
      })),
    )
    .returning();
  const [parent, child, smart, unrelated] = await db
    .insert(groups)
    .values([
      { name: "Operations" },
      { name: "Branch" },
      { name: "Alpha group", smartRules: { match: "all", rules: [{ field: "model", value: "alpha" }] } },
      { name: "Unrelated group" },
    ])
    .returning();
  await db.insert(edges).values({ parentGroupId: parent.id, childGroupId: child.id });
  await db.insert(links).values([
    { routerId: device.id, groupId: child.id },
    { routerId: other.id, groupId: unrelated.id },
  ]);
  const staff = await db
    .insert(users)
    .values(
      Array.from({ length: 16 }, (_, i) => ({
        username: `staff-${String(i).padStart(2, "0")}`,
        role: i === 0 ? ("admin" as const) : ("operator" as const),
        passwordHash: "never-return",
        email: `never-return-${i}@example.invalid`,
        canTerminal: i === 3,
      })),
    )
    .returning({ id: users.id });
  const [manager, legacy, combined, terminal, revoked, hidden, noView, smartOnly] = staff;
  const direct = (...ops: string[]) => ({ type: "device", id: device.id, operations: ops });
  const grant = (id: number, ...ops: string[]) => ({ type: "group", id, operations: ops });
  await db.insert(accessRules).values([
    {
      userId: combined.id,
      grants: [
        direct("view", "export", "terminal"),
        grant(child.id, "view", "compliance"),
        grant(parent.id, "view", "run"),
        grant(smart.id, "health", "review"),
        grant(unrelated.id, "view"),
      ],
    },
    { userId: terminal.id, grants: [direct("view", "terminal", "export")] },
    { userId: revoked.id, grants: [] },
    { userId: hidden.id, grants: [grant(unrelated.id, "view", "review")] },
    { userId: noView.id, grants: [grant(parent.id, "run")] },
    { userId: smartOnly.id, grants: [grant(smart.id, "view", "health")] },
  ]);
  const base = "governance/device-access?deviceId=";
  const url = base + device.id;
  const read = async (query = "q=STAFF-"): Promise<DeviceAccessPage> => {
    const result = await api(`${url}&${query}`);
    expect(result.status).toBe(200);
    expect(JSON.stringify(result.data)).not.toMatch(
      /never-return|unrelated group|password|totp|email|token|ssh|canTerminal|smartRules|assigned/i,
    );
    return result.data;
  };
  const accounts = async () => {
    const a = await read(),
      b = await read("q=staff-&page=2");
    expect(a.accounts).toHaveLength(10);
    expect(b.page).toBe(2);
    const list = [...a.accounts, ...b.accounts];
    expect(new Set(list.map((x) => x.id)).size).toBe(a.total);
    expect(list.map((x) => x.username)).toEqual(list.map((x) => x.username).sort());
    const policy = await rules();
    for (const person of staff) {
      const ordinary = await access(await actor(person.id));
      const expected = operations.filter(
        (op) => ordinary.can(op, device.id) && (op !== "terminal" || !policy.jobs),
      );
      expect(list.find((x) => x.id === person.id)?.operations ?? []).toEqual(expected);
    }
    return list;
  };

  signIn(0);
  expect((await api(url)).status).toBe(401);
  const token = generateApiToken();
  await db
    .insert(tokens)
    .values({
      userId: admin,
      name: "review-test",
      tokenHash: token.hash,
      prefix: token.prefix,
      scope: "read",
    });
  expect((await api(url, undefined, "GET", token.token)).status).toBe(403);
  for (const user of [combined, legacy, revoked]) {
    signIn(user.id);
    for (const path of [url, base + "2147483647", url + "&page=-1"]) {
      const denied = await api(path);
      expect(denied).toEqual({ status: 403, data: { error: 403 } });
    }
  }
  signIn(admin);
  for (const bad of ["0", "1.2", "2147483648", "1&page=2&page=3", "1&q=" + "x".repeat(101), "1&account=5"]) {
    expect((await api(base + bad)).status).toBe(400);
  }
  expect((await api(base + "2147483647")).status).toBe(404);
  expect(await read("q=%25")).toMatchObject({ accounts: [], total: 0, pages: 1 });
  expect(await read("q=staff-15&page=2")).toMatchObject({
    total: 1,
    page: 1,
    accounts: [{ username: "staff-15" }],
  });
  const policy = async (jobs: boolean) => {
    expect((await api("governance/settings", { jobs, upgrades: false, hours: 2 }, "PUT")).status).toBe(200);
  };
  await policy(false);
  const initial = await accounts();
  expect(initial).toHaveLength(13);
  expect(initial[0].sources[0].kind).toBe("administrator");
  expect(initial[1].sources[0].kind).toBe("legacy");
  expect(initial[2].sources).toMatchObject([
    { kind: "direct", operations: ["view", "export", "terminal"] },
    { kind: "group", groupName: "Branch" },
    { kind: "nested", groupName: "Operations" },
    { kind: "smart", groupName: "Alpha group" },
  ]);
  expect(initial[2].operations).toContain("export");
  expect(initial[2].restrictions.join(" ")).toMatch(/disabled on this account/);
  expect(initial[3].operations).toEqual(["view", "terminal"]);
  expect(initial[3].restrictions.join(" ")).toMatch(/Export requires/);
  await policy(true);
  const restricted = await accounts();
  for (const id of [manager.id, terminal.id]) {
    const account = restricted.find((x) => x.id === id)!;
    expect(account.operations).not.toContain("terminal");
    expect(account.restrictions.join(" ")).toContain("approval policy blocks terminal");
  }
  await db.delete(links).where(eq(links.groupId, child.id));
  await db.update(devices).set({ model: "Beta" }).where(eq(devices.id, device.id));
  const changed = await accounts();
  expect(changed.some((x) => x.id === smartOnly.id)).toBe(false);
  expect(changed.find((x) => x.id === combined.id)).toMatchObject({
    operations: ["view"],
    sources: [{ kind: "direct" }],
  });
  await db.update(accessRules).set({ grants: [] }).where(eq(accessRules.userId, combined.id));
  expect((await accounts()).some((x) => x.id === combined.id)).toBe(false);
  signIn(manager.id);
  expect((await read()).total).toBe(11);
  await db.update(users).set({ role: "operator" }).where(eq(users.id, manager.id));
  expect((await api(url)).status).toBe(403);
  signIn(admin);
  await db.insert(groups).values({ name: "Invalid", smartRules: { rules: [] } });
  expect(await api(url)).toEqual({ status: 503, data: { error: expect.any(String) } });
}
