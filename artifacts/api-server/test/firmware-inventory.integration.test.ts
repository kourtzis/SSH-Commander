import { expect, it, vi } from "vitest";
import express from "express";
import { eq, inArray, sql } from "drizzle-orm";
import type { AddressInfo } from "node:net";
import type { FirmwareInventoryPage } from "@workspace/api-zod";

const contact = vi.hoisted(() =>
  vi.fn(() => {
    throw Error("Device contact not permitted");
  }),
);
vi.mock("../src/lib/ssh.js", () => ({ executeSSH: contact, connectSSH: contact }));
vi.mock("../src/lib/logger.js", () => ({ childLogger: () => ({ warn: vi.fn() }) }));

// Each scenario gets its own app, so neither the rate limit nor the closed
// connection pool of one carries over to the next.
async function open() {
  vi.resetModules();
  const url = new URL(process.env.FIRMWARE_TEST_DB!);
  if (
    url.hostname !== "localhost" ||
    url.pathname !== "/firmware_test" ||
    !/^\/tmp\/firmware\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
  )
    throw Error("Requires socket-only firmware_test");
  vi.stubEnv("DATABASE_URL", url.toString());
  const {
    db,
    pool,
    usersTable,
    accessRules,
    routersTable: devices,
    routerGroupsTable: groups,
    groupRoutersTable: links,
    groupSubgroupsTable: edges,
  } = await import("@workspace/db");
  const api = (await import("../src/routes/firmware-inventory.js")).default;
  const app = express();
  const actor: { id?: number } = {};
  app.use((req, _res, next) => {
    (req as any).session = { userId: actor.id };
    next();
  });
  app.use(api);
  app.use(((err, _req, res, _next) =>
    res.status(err.status ?? 500).json({ error: "denied" })) as express.ErrorRequestHandler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const localFetch = globalThis.fetch;
  vi.stubGlobal("fetch", contact);
  const read = async (query = "", status = 200): Promise<FirmwareInventoryPage> => {
    const res = await localFetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/firmware-inventory${query}`,
    );
    expect(res.status).toBe(status);
    const data = await res.json();
    expect(JSON.stringify(data)).not.toMatch(
      /credentials-fixture|sshPassword|sshUsername|rules|description|fingerprint-fixture/i,
    );
    if (status !== 200) expect(data).not.toHaveProperty("groups");
    return data;
  };
  const close = async () => {
    server.close();
    await pool.end();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  };
  return { db, usersTable, accessRules, devices, groups, links, edges, actor, read, close };
}

it.skipIf(!process.env.FIRMWARE_TEST_DB)(
  "pages exact stored observations after live group and permission filtering",
  async () => {
    const { db, usersTable, accessRules, devices, groups, links, edges, actor, read, close } = await open();
    try {
      const [admin, operator] = await db
        .insert(usersTable)
        .values([
          { username: "admin", role: "admin", passwordHash: "unused" },
          { username: "test", role: "operator", passwordHash: "unused" },
        ])
        .returning();
      await read("", 401);
      actor.id = admin.id;
      expect((await read()).totalDevices).toBe(0);
      const lastFingerprintAt = new Date("2026-11-01T10:15:00.000Z");
      const row = (i: number) => ({
        name: `Device ${String(i).padStart(3, "0")}`,
        ipAddress: `192.0.2.${i + 1}`,
        sshUsername: "credentials-fixture",
        sshHostKeyFingerprint: "fingerprint-fixture",
        vendor: "North",
        model: "Series X",
        osVersion: "2.1",
      });
      const fleet = await db
        .insert(devices)
        .values([
          // Alphabetical order crosses the page boundary in reverse ID order.
          ...Array.from({ length: 28 }, (_, i) => ({
            ...row(27 - i),
            lastFingerprintAt: i === 0 ? lastFingerprintAt : null,
          })),
          { ...row(28), osVersion: "  2.0  " },
          { ...row(29), vendor: "South" },
          { ...row(30), vendor: "", model: null, osVersion: "   " },
          { ...row(31), vendor: null, model: " ", osVersion: null },
          { ...row(32), vendor: "North|South", model: "A" },
          { ...row(33), vendor: "North", model: "South|A" },
          { ...row(34), vendor: "Hidden", model: "private model", name: "Private device" },
          ...Array.from({ length: 26 }, (_, i) => ({ ...row(35 + i), model: `Type ${i}` })),
        ])
        .returning();
      const [parent, child, smart, hidden] = await db
        .insert(groups)
        .values([
          { name: "Parent" },
          { name: "Child" },
          {
            name: "Smart",
            smartRules: {
              match: "all",
              rules: [
                { field: "vendor", value: "north" },
                { field: "model", value: "series x" },
              ],
            },
          },
          { name: "Private group" },
        ])
        .returning();
      await db.insert(edges).values([
        { parentGroupId: parent.id, childGroupId: child.id },
        { parentGroupId: parent.id, childGroupId: smart.id },
      ]);
      await db.insert(links).values([
        { groupId: parent.id, routerId: fleet[0].id },
        { groupId: child.id, routerId: fleet[0].id },
        { groupId: child.id, routerId: fleet[29].id },
        { groupId: hidden.id, routerId: fleet[29].id },
        { groupId: hidden.id, routerId: fleet[34].id },
      ]);
      const full = await read(),
        page2 = await read("?page=2");
      expect(full).toMatchObject({
        totalDevices: 61,
        missingVersion: 2,
        mixedModels: 1,
        totalBuckets: 33,
        pages: 2,
      });
      expect(full.buckets).toHaveLength(25);
      const all = [...full.buckets, ...page2.buckets];
      expect(new Set(all.map((b) => b.key)).size).toBe(33);
      expect(all.reduce((n, b) => n + b.count, 0)).toBe(61);
      expect(all.find((b) => b.vendor === null)).toMatchObject({
        version: null,
        model: null,
        count: 2,
        mixed: false,
      });
      expect(all.find((b) => b.vendor === "South")).toMatchObject({
        model: "Series X",
        mixed: false,
        count: 1,
      });
      expect((await read("?group=ungrouped")).totalDevices).toBe(30);
      actor.id = operator.id;
      expect((await read()).totalDevices).toBe(61);
      const grant = { type: "group", id: parent.id, operations: ["view"] };
      await db.insert(accessRules).values({
        userId: operator.id,
        grants: [
          grant,
          { type: "device", id: fleet[0].id, operations: ["view"] },
          { type: "group", id: hidden.id, operations: ["health"] },
        ],
      });
      const permitted = await read();
      expect(permitted.totalDevices).toBe(30);
      expect(permitted.groups).toEqual([{ name: "Parent", key: String(parent.id) }]);
      expect(JSON.stringify(permitted)).not.toMatch(/Hidden|Private|Child|Smart/);
      await read("?group=ungrouped", 404);
      await read(`?group=${hidden.id}`, 404);
      await read(`?group=${child.id}`, 404);
      await read(`?bucket=${all.find((b) => b.vendor === "Hidden")!.key}`, 409);
      const group = `?group=${parent.id}`;
      const selected = await read(group);
      expect(selected.buckets.map((b) => [b.vendor, b.version, b.count])).toEqual([
        ["North", "2.0", 1],
        ["North", "2.1", 28],
        ["South", "2.1", 1],
      ]);
      const query = group + `&bucket=${selected.buckets[1].key}`;
      const match = await read(query);
      const rest = await read(query + "&page=2");
      expect(match.buckets[0].key).toBe(selected.buckets[1].key);
      expect(rest.buckets[0].key).toBe(selected.buckets[1].key);
      expect(rest.devices[2].observedAt).toBe(lastFingerprintAt.toISOString());
      expect(match.devices[1].observedAt).toBeNull();
      expect(match.devices).toHaveLength(25);
      expect(rest.devices).toHaveLength(3);
      expect([...match.devices, ...rest.devices].map((d) => d.id)).toEqual(
        fleet
          .slice(0, 28)
          .reverse()
          .map((d) => d.id),
      );
      const filteredRest = await read(query + "&mixed=true&page=2");
      expect(filteredRest).toMatchObject({
        mixed: true,
        totalBuckets: 2,
        mixedDevices: 29,
        page: 2,
        pages: 2,
        devices: rest.devices,
      });
      await db.update(devices).set({ osVersion: "2.2" }).where(eq(devices.id, fleet[1].id));
      await read(query, 409);
      await read(query + "&mixed=true&page=2", 409);
      const changed = await read(group);
      expect(changed.buckets.find((b) => b.count === 27)).toBeTruthy();
      await db
        .update(accessRules)
        .set({ grants: [{ type: "device", id: fleet[0].id, operations: ["view"] }] })
        .where(eq(accessRules.userId, operator.id));
      await read(group, 404);
      await read(`?bucket=${permitted.buckets.find((b) => b.count === 28)!.key}`, 409);
      expect((await read()).totalDevices).toBe(1);
      await db.update(accessRules).set({ grants: [] }).where(eq(accessRules.userId, operator.id));
      await read("", 403);
      actor.id = admin.id;
      for (const query of ["page=-1", "page=1.1", "group=x", "bucket=unknown", "group=1&group=2", "vendor=X"])
        await read("?" + query, 400);
      const [malformed] = await db
        .insert(groups)
        .values({ name: "Malformed", smartRules: { rules: [] } })
        .returning();
      await read("", 503);
      expect(contact).not.toHaveBeenCalled();
      // Remove only this scenario's inventory before the next full-fleet read.
      await db
        .delete(groups)
        .where(inArray(groups.id, [parent.id, child.id, smart.id, hidden.id, malformed.id]));
      await db.delete(devices).where(
        inArray(
          devices.id,
          fleet.map((d) => d.id),
        ),
      );
    } finally {
      await close();
    }
  },
  30000,
);

it.skipIf(!process.env.FIRMWARE_TEST_DB)(
  "limits every page to permitted models with more than one known version",
  async () => {
    const { db, usersTable, accessRules, devices, groups, links, actor, read, close } = await open();
    try {
      const [admin, operator] = await db
        .insert(usersTable)
        .values([
          { username: "filter-admin", role: "admin", passwordHash: "unused" },
          { username: "filter-operator", role: "operator", passwordHash: "unused" },
        ])
        .returning();
      const add = async (
        model: string | null,
        versions: (string | null)[],
        vendor: string | null = "North",
      ) =>
        (
          await db
            .insert(devices)
            .values(
              versions.map((osVersion, i) => ({
                name: `${vendor} ${model} ${i}`,
                ipAddress: "192.0.2.10",
                sshUsername: "credentials-fixture",
                vendor,
                model,
                osVersion,
              })),
            )
            .returning({ id: devices.id })
        ).map((d) => d.id);
      // 24 known versions and one unknown row fill a page on their own, so at
      // the site the next mixed model starts on page two.
      const wide = await add("Wide", [
        ...Array.from({ length: 24 }, (_, i) => `2.${String(i).padStart(2, "0")}`),
        null,
        "  ",
      ]);
      const pair = await add("Zone", ["1.0", "2.0", null]);
      const split = await add("Split", ["1.0", "2.0"]);
      const single = await add("Single", ["1.0", " 1.0 ", null]);
      const unknown = await add("Unlabelled", [null, ""]);
      const partial = [...(await add("Wide", ["1.0", "2.0"], null)), ...(await add(null, ["1.0", "2.0"]))];
      const [site, quiet] = await db
        .insert(groups)
        .values([{ name: "Site" }, { name: "Quiet" }])
        .returning();
      const member = (groupId: number, ids: number[]) => ids.map((routerId) => ({ groupId, routerId }));
      await db.insert(links).values([
        // Only one of the two Split versions is recorded at this site.
        ...member(site.id, [...wide, ...pair, split[0], ...single, ...unknown, ...partial]),
        ...member(quiet.id, [...single, ...unknown]),
      ]);
      const models = (page: FirmwareInventoryPage) => [...new Set(page.buckets.map((b) => b.model))];

      // The filter spans pages, keeps every total and matches the row flags.
      actor.id = admin.id;
      const full = await read();
      const first = await read("?mixed=true");
      const second = await read("?mixed=true&page=2");
      expect(await read("?mixed=false")).toEqual({ ...full, asOf: expect.any(String) });
      expect(full).toMatchObject({ mixed: false, totalDevices: 40, missingVersion: 6, totalBuckets: 37 });
      const totals = {
        mixed: true,
        totalDevices: 40,
        missingVersion: 6,
        mixedModels: 3,
        mixedDevices: 31,
        mixedMissingVersion: 3,
        totalBuckets: 30,
        pages: 2,
      };
      expect(first).toMatchObject({ ...totals, page: 1 });
      expect(second).toMatchObject({ ...totals, page: 2 });
      expect((await read("?mixed=true&page=99")).page).toBe(2);
      const listed = [...first.buckets, ...second.buckets];
      expect(listed).toEqual([...full.buckets, ...(await read("?page=2")).buckets].filter((b) => b.mixed));
      expect(listed.reduce((n, b) => n + b.count, 0)).toBe(31);
      expect(listed.filter((b) => b.version === null).map((b) => [b.model, b.count, b.mixed])).toEqual([
        ["Wide", 2, true],
        ["Zone", 1, true],
      ]);

      // A group counts only its own versions, so Split is not mixed there.
      const local = `?group=${site.id}&mixed=true`;
      expect(models(await read(local))).toEqual(["Wide"]);
      const last = await read(`${local}&page=2`);
      expect(last).toMatchObject({ mixedModels: 2, mixedDevices: 29, totalBuckets: 28 });
      expect(models(last)).toEqual(["Zone"]);

      // One known version plus unknown, or only unknown, is never a mix.
      expect(await read(`?group=${quiet.id}&mixed=true&page=3`)).toMatchObject({
        totalDevices: 5,
        missingVersion: 3,
        mixedModels: 0,
        mixedDevices: 0,
        mixedMissingVersion: 0,
        totalBuckets: 0,
        page: 1,
        pages: 1,
        buckets: [],
      });

      // Counts open the same devices with the filter on or off, but a
      // combination outside the filter is not a valid filtered selection.
      const noVersion = last.buckets.find((b) => b.version === null)!;
      const matching = await read(`${local}&bucket=${noVersion.key}`);
      expect(matching).toMatchObject({ mixed: true, page: 1, pages: 1, buckets: [noVersion] });
      expect(matching.devices.map((d) => d.id)).toEqual([pair[2]]);
      expect((await read(`?group=${site.id}&bucket=${noVersion.key}`)).devices).toEqual(matching.devices);
      const plain = (await read(`?group=${quiet.id}`)).buckets[0];
      await read(`?group=${quiet.id}&bucket=${plain.key}`);
      await read(`?group=${quiet.id}&mixed=true&bucket=${plain.key}`, 409);

      // Restricted grants decide what is mixed. A hidden second version must
      // not flag a model, change a count or reveal that it exists.
      actor.id = operator.id;
      const grant = (grants: { type: "group" | "device"; id: number; operations: "view"[] }[]) =>
        db
          .insert(accessRules)
          .values({ userId: operator.id, grants })
          .onConflictDoUpdate({ target: accessRules.userId, set: { grants } });
      await grant([{ type: "group", id: site.id, operations: ["view"] }]);
      expect(await read("?mixed=true&page=2")).toMatchObject({
        groups: [{ key: String(site.id), name: "Site" }],
        totalDevices: 39,
        mixedModels: 2,
        mixedDevices: 29,
        totalBuckets: 28,
      });
      expect(models(await read("?mixed=true"))).not.toContain("Split");
      await read(`?group=${quiet.id}&mixed=true`, 404);
      await read(`?mixed=true&bucket=${listed.find((b) => b.model === "Split")!.key}`, 409);
      await grant([pair[0], pair[2], split[1]].map((id) => ({ type: "device", id, operations: ["view"] })));
      expect(await read("?mixed=true")).toMatchObject({
        groups: [],
        totalDevices: 3,
        missingVersion: 1,
        mixedModels: 0,
        totalBuckets: 0,
        buckets: [],
      });
      await grant([]);
      await read("?mixed=true", 403);

      // The device set of the open count is unchanged, but its model is no
      // longer mixed, so only the filtered selection is out of date.
      actor.id = admin.id;
      const known = last.buckets.find((b) => b.version === "1.0")!;
      await read(`${local}&bucket=${known.key}`);
      await db.update(devices).set({ osVersion: null }).where(eq(devices.id, pair[1]));
      await read(`${local}&bucket=${known.key}`, 409);
      expect((await read(`?group=${site.id}&bucket=${known.key}`)).buckets[0].mixed).toBe(false);
      expect(await read(`${local}&page=2`)).toMatchObject({
        mixedModels: 1,
        totalBuckets: 25,
        page: 1,
        pages: 1,
      });

      for (const query of ["mixed=1", "mixed=", "mixed=TRUE", "mixed=true&mixed=true"])
        await read("?" + query, 400);
      expect(contact).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  },
  30000,
);

it.skipIf(!process.env.FIRMWARE_TEST_DB)(
  "finds old and undated observations by exact age after group and permission checks",
  async () => {
    const { db, usersTable, accessRules, devices, groups, links, edges, actor, read, close } = await open();
    const { firmwareInventory } = await import("../src/lib/firmware-inventory.js");
    try {
      // Start from an empty inventory, whatever earlier scenarios left behind.
      await db.delete(groups);
      await db.delete(devices);
      const [admin, operator] = await db
        .insert(usersTable)
        .values([
          { username: "age-admin", role: "admin", passwordHash: "unused" },
          { username: "age-operator", role: "operator", passwordHash: "unused" },
        ])
        .returning();
      type Observed = Date | ReturnType<typeof sql> | null;
      const add = async (model: string, list: [version: string | null, at: Observed][], vendor = "North") =>
        (
          await db
            .insert(devices)
            .values(
              list.map(([osVersion, lastFingerprintAt], i) => ({
                name: `${model} ${String(i).padStart(2, "0")}`,
                ipAddress: "192.0.2.10",
                sshUsername: "credentials-fixture",
                vendor,
                model,
                osVersion,
                lastFingerprintAt,
                // Far older than any limit, so using it by mistake would show.
                createdAt: new Date("2001-01-01T00:00:00Z"),
              })),
            )
            .returning({ id: devices.id })
        ).map((d) => d.id);
      const ago = (days: number, micros = 0) =>
        sql`now() - make_interval(hours => ${days * 24}) - ${micros} * interval '1 microsecond'`;
      const all = { group: "all", mixed: false, page: 1 };

      // now() is constant in a transaction. Running the real read inside this
      // one places observations exactly on, before and after each limit. The
      // zone changes its clocks, but a day of age must stay 24 hours.
      const [exact, past, inside, ahead, none] = await add(
        "Edge",
        Array.from({ length: 5 }, () => ["1.0", null]),
      );
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local time zone 'Europe/Athens'`);
        const outer = vi.spyOn(db, "transaction").mockImplementation(((fn: any) => fn(tx)) as any);
        try {
          for (const days of [1, 30, 120, 240, 3650]) {
            for (const [id, at] of [
              [exact, ago(days)],
              [past, ago(days, 1)],
              [inside, ago(days, -1)],
              [ahead, ago(-1)],
            ] as const)
              await tx.update(devices).set({ lastFingerprintAt: at }).where(eq(devices.id, id));
            const older = await firmwareInventory(admin.id, { ...all, observed: "older", days });
            expect(older).toMatchObject({
              observed: "older",
              days,
              totalDevices: 5,
              olderDevices: 1,
              undatedDevices: 1,
              listedDevices: 1,
              buckets: [{ count: 1 }],
            });
            const [{ stamp }] = (await tx.execute<{ stamp: string }>(sql`select now() stamp`)).rows;
            expect(older.asOf).toEqual(new Date(stamp));
            const ids = async (observed: "older" | "undated", bucket: string) =>
              (await firmwareInventory(admin.id, { ...all, observed, days, bucket })).devices.map((d) => d.id);
            expect(await ids("older", older.buckets[0].key)).toEqual([past]);
            const undated = await firmwareInventory(admin.id, { ...all, observed: "undated", days });
            expect(await ids("undated", undated.buckets[0].key)).toEqual([none]);
          }
        } finally {
          outer.mockRestore();
        }
      });
      await db.delete(devices);

      // 28 combinations hold one old device each, half of them a recent one
      // too. Bulk has 27 undated devices beside two old and three recent ones.
      const old = ago(60),
        fresh = ago(2);
      const wide = await add(
        "Wide",
        Array.from({ length: 42 }, (_, i) => [`2.${String(i % 28).padStart(2, "0")}`, i < 28 ? old : fresh]),
      );
      const bulk = await add(
        "Bulk",
        Array.from({ length: 32 }, (_, i) => ["1.0", i < 27 ? null : i < 29 ? old : fresh]),
      );
      // Only the recent version makes the old one part of a mixed model.
      const pair = await add("Zone", [
        ["1.0", old],
        ["2.0", fresh],
      ]);
      const hidden = await add("Private model", [["9.9", old], ["9.8", null]], "Hidden");
      const [parent, child, smart, quiet, secret] = await db
        .insert(groups)
        .values([
          { name: "Parent" },
          { name: "Child" },
          { name: "Smart", smartRules: { match: "all", rules: [{ field: "model", value: "Bulk" }] } },
          { name: "Quiet" },
          { name: "Private group" },
        ])
        .returning();
      await db.insert(edges).values([
        { parentGroupId: parent.id, childGroupId: child.id },
        { parentGroupId: parent.id, childGroupId: smart.id },
      ]);
      const member = (groupId: number, ids: number[]) => ids.map((routerId) => ({ groupId, routerId }));
      await db.insert(links).values([
        // Wide and Bulk devices reach Parent by more than one path.
        ...member(parent.id, [...wide, bulk[0], bulk[27]]),
        ...member(child.id, [...wide.slice(0, 10), ...bulk.slice(0, 5)]),
        ...member(quiet.id, [wide[28], bulk[29]]),
        ...member(secret.id, hidden),
      ]);
      const before = await db.select().from(devices).orderBy(devices.id);

      actor.id = admin.id;
      const full = await read();
      const fleet = { totalDevices: 78, olderDevices: 32, undatedDevices: 28 };
      expect(full).toMatchObject({ ...fleet, observed: "any", days: 30, listedDevices: 78 });
      expect(Math.abs(Date.now() - Date.parse(String(full.asOf)))).toBeLessThan(60_000);
      expect(await read("?observed=older&days=60")).toMatchObject({ olderDevices: 32, listedDevices: 32 });
      expect(await read("?observed=older&days=61")).toMatchObject({
        ...fleet,
        olderDevices: 0,
        listedDevices: 0,
        totalBuckets: 0,
        buckets: [],
      });

      // Overlapping, nested and Smart memberships count a device once. The
      // list spans pages, while the totals stay those of the whole group.
      const group = `?group=${parent.id}`;
      const totals = { totalDevices: 74, olderDevices: 30, undatedDevices: 27 };
      const older = `${group}&observed=older`;
      const first = await read(older);
      const second = await read(`${older}&page=2`);
      for (const [page, data] of [first, second].entries())
        expect(data).toMatchObject({ ...totals, page: page + 1, pages: 2, totalBuckets: 29, listedDevices: 30 });
      const listed = [...first.buckets, ...second.buckets];
      expect(new Set(listed.map((b) => b.key)).size).toBe(29);
      expect(listed.reduce((n, b) => n + b.count, 0)).toBe(30);
      expect(listed.map((b) => [b.model, b.count])).toEqual([
        ["Bulk", 2],
        ...Array.from({ length: 28 }, () => ["Wide", 1]),
      ]);
      expect((await read(`${older}&bucket=${listed[1].key}`)).devices.map((d) => d.id)).toEqual([wide[0]]);
      expect(await read(`?group=${quiet.id}&observed=older&page=3`)).toMatchObject({
        totalDevices: 2,
        olderDevices: 0,
        undatedDevices: 0,
        page: 1,
        buckets: [],
      });

      // Undated devices have their own list and are never given another date.
      const undated = `${group}&observed=undated`;
      const [blank, ...others] = (await read(undated)).buckets;
      expect(others).toEqual([]);
      expect(blank).toMatchObject({ model: "Bulk", version: "1.0", count: 27 });
      const pages = [
        await read(`${undated}&bucket=${blank.key}`),
        await read(`${undated}&bucket=${blank.key}&page=2`),
      ];
      expect(pages.map((p) => p.devices.length)).toEqual([25, 2]);
      expect(pages.flatMap((p) => p.devices.map((d) => d.id))).toEqual(bulk.slice(0, 27));
      expect(pages.flatMap((p) => p.devices).every((d) => d.observedAt === null)).toBe(true);
      expect(JSON.stringify(pages)).not.toContain("2001-01-01");
      // The same count does not open under a filter it was not made with.
      await read(`${older}&bucket=${blank.key}`, 409);
      await read(`${group}&bucket=${blank.key}`, 409);

      // Which models are mixed is decided before the age filter.
      const both = await read("?mixed=true&observed=older&page=2");
      expect(both).toMatchObject({ mixedModels: 3, mixedDevices: 46, listedDevices: 30, totalBuckets: 30 });
      expect(both.buckets.at(-1)).toMatchObject({ model: "Zone", version: "1.0", mixed: true, count: 1 });
      expect((await read("?mixed=true&observed=undated")).buckets).toEqual([
        expect.objectContaining({ vendor: "Hidden", version: "9.8", count: 1 }),
      ]);

      // A scoped operator's counts leave out devices they cannot view.
      actor.id = operator.id;
      const grant = (grants: { type: "group" | "device"; id: number; operations: "view"[] }[]) =>
        db
          .insert(accessRules)
          .values({ userId: operator.id, grants })
          .onConflictDoUpdate({ target: accessRules.userId, set: { grants } });
      await grant([
        { type: "group", id: parent.id, operations: ["view"] },
        { type: "device", id: pair[0], operations: ["view"] },
      ]);
      expect(await read("?observed=older")).toMatchObject({ totalDevices: 75, olderDevices: 31, undatedDevices: 27 });
      const mine = await read("?observed=undated");
      expect(mine.listedDevices).toBe(27);
      expect(JSON.stringify(mine)).not.toMatch(/Private|Hidden|Child|Smart|Quiet/);
      await read(`?group=${secret.id}&observed=undated`, 404);
      const open27 = `?observed=undated&bucket=${mine.buckets[0].key}`;
      expect((await read(open27)).pages).toBe(2);
      await grant([bulk[0], bulk[1], bulk[27], bulk[29]].map((id) => ({ type: "device", id, operations: ["view"] })));
      await read(`${open27}&page=2`, 409);
      expect(await read("?observed=undated")).toMatchObject({
        groups: [],
        totalDevices: 4,
        olderDevices: 1,
        undatedDevices: 2,
        listedDevices: 2,
      });
      await grant([]);
      await read("?observed=older", 403);

      // Nothing above wrote to the inventory. A new observation from elsewhere
      // moves one device out of the open list, so its old count is refused.
      expect(await db.select().from(devices).orderBy(devices.id)).toEqual(before);
      actor.id = admin.id;
      await db.update(devices).set({ lastFingerprintAt: new Date() }).where(eq(devices.id, bulk[0]));
      await read(`${undated}&bucket=${blank.key}`, 409);
      expect(await read(undated)).toMatchObject({ totalDevices: 74, olderDevices: 30, undatedDevices: 26 });

      for (const query of [
        "observed=old",
        "observed=",
        "observed=older&observed=older",
        "days=0",
        "days=-1",
        "days=1.5",
        "days=3651",
        "days=",
        "days=30&days=30",
      ])
        await read("?" + query, 400);
      expect(contact).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  },
  30000,
);
