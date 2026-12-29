import { expect, it, vi } from "vitest";
import express from "express";
import { eq } from "drizzle-orm";
import type { AddressInfo } from "node:net";
import type { FirmwareInventoryPage } from "@workspace/api-zod";

const contact = vi.hoisted(() =>
  vi.fn(() => {
    throw Error("Device contact not permitted");
  }),
);
vi.mock("../src/lib/ssh.js", () => ({ executeSSH: contact, connectSSH: contact }));
vi.mock("../src/lib/logger.js", () => ({ childLogger: () => ({ warn: vi.fn() }) }));

it.skipIf(!process.env.FIRMWARE_TEST_DB)(
  "pages exact stored observations after live group and permission filtering",
  async () => {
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
    let who: number | undefined;
    app.use((req, _res, next) => {
      (req as any).session = { userId: who };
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
    try {
      const [admin, operator] = await db
        .insert(usersTable)
        .values([
          { username: "admin", role: "admin", passwordHash: "unused" },
          { username: "test", role: "operator", passwordHash: "unused" },
        ])
        .returning();
      await read("", 401);
      who = admin.id;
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
      who = operator.id;
      expect((await read()).totalDevices).toBe(61);
      const grant = { type: "group", id: parent.id, operations: ["view"] };
      await db
        .insert(accessRules)
        .values({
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
        fleet.slice(0, 28).reverse().map((d) => d.id),
      );
      await db.update(devices).set({ osVersion: "2.2" }).where(eq(devices.id, fleet[1].id));
      await read(query, 409);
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
      who = admin.id;
      for (const query of ["page=-1", "page=1.1", "group=x", "bucket=unknown", "group=1&group=2", "vendor=X"])
        await read("?" + query, 400);
      await db.insert(groups).values({ name: "Malformed", smartRules: { rules: [] } });
      await read("", 503);
      expect(contact).not.toHaveBeenCalled();
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  },
  30000,
);
