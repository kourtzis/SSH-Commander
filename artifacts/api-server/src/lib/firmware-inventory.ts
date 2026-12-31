import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, routersTable as routers, usersTable as users, accessRules } from "@workspace/db";
import {
  GetFirmwareInventoryResponse,
  type FirmwareInventoryBucket,
  type FirmwareInventoryDevice,
  type FirmwareInventoryPage,
} from "@workspace/api-zod";
import { access, grantsSchema, denied } from "./governance/access.js";
import { inventoryMembership } from "./inventory-membership.js";
import { PolicyError } from "./rollout-policy.js";

type Filters = Pick<FirmwareInventoryPage, "group" | "mixed" | "observed" | "days" | "page"> & {
  bucket?: string;
};
// `total` counts every permitted device in the group with this combination.
// `devices` holds only those that match the observation filter.
type Combination = Pick<FirmwareInventoryBucket, "vendor" | "model" | "version"> & {
  total: number;
  devices: FirmwareInventoryDevice[];
};
const unknownLast = (left: string | null, right: string | null) =>
  left === right ? 0 : left === null ? 1 : right === null ? -1 : left < right ? -1 : 1;
const modelKey = (c: Combination) => JSON.stringify([c.vendor, c.model]);

// Identifies an exact tuple and the sorted, permitted device IDs that were
// counted, so a device that stops matching the observation filter changes it.
// Not an access token: always reauthorize before matching.
function identity(group: string, c: Combination) {
  return createHash("sha256")
    .update(JSON.stringify([group, c.vendor, c.model, c.version, c.devices.map((d) => d.id)]))
    .digest("hex");
}

export function firmwareInventory(
  userId: number,
  { group, mixed, observed, days, page, bucket }: Filters,
) {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout='6s'`);
      // Read the current role and explicit grants in the same snapshot as all
      // membership data. A scoped user's direct grant must not reveal the
      // names or membership of other groups containing that device.
      const [actor] = await tx
        .select({ id: users.id, role: users.role, username: users.username, canTerminal: users.canTerminal })
        .from(users)
        .where(eq(users.id, userId));
      if (!actor) throw denied();
      const [rule] = await tx
        .select({ grants: accessRules.grants })
        .from(accessRules)
        .where(eq(accessRules.userId, userId));
      const grants = actor.role === "admin" || !rule ? null : grantsSchema.parse(rule.grants);
      if (grants && !grants.some((g) => g.operations.includes("view"))) throw denied();
      const rows = await tx
        .select({
          id: routers.id,
          name: routers.name,
          address: routers.ipAddress,
          vendor: routers.vendor,
          model: routers.model,
          version: routers.osVersion,
          observedAt: routers.lastFingerprintAt,
          // PostgreSQL compares to the microsecond, which JS dates would lose.
          // Hours keep a day at 24 hours when the database zone changes clocks.
          // A missing date has no age, so it is never older.
          older: sql<boolean>`coalesce(${routers.lastFingerprintAt} < now() - make_interval(hours => ${days * 24}), false)`,
        })
        .from(routers)
        .orderBy(routers.id)
        .limit(50001);
      if (rows.length > 50000) throw Error("Inventory limit");
      const clock = await tx.execute<{ stamp: string }>(sql`select now() stamp`);
      const asOf = new Date(clock.rows[0].stamp);
      const { groupsByDevice, definitions } = await inventoryMembership(tx, rows.length, asOf);
      const grantedGroups = new Map<number, number[]>();
      const visibleGroups = new Set<number>();
      for (const grant of grants ?? []) {
        if (grant.type !== "group") continue;
        grantedGroups.set(grant.id, []);
        if (grant.operations.includes("view")) visibleGroups.add(grant.id);
      }
      if (grantedGroups.size)
        for (const [device, ids] of groupsByDevice) for (const id of ids) grantedGroups.get(id)?.push(device);
      const permission = await access(actor, grants, grantedGroups);
      const groups = definitions
        .filter((g) => !grants || visibleGroups.has(g.id))
        .map((g) => ({ key: String(g.id), name: g.name }));
      if (!grants) groups.push({ key: "ungrouped", name: "Ungrouped" });
      if (group !== "all" && !groups.some((g) => g.key === group))
        throw new PolicyError("Group unavailable", 404);

      const combinations = new Map<string, Combination>();
      const versions = new Map<string, Set<string>>();
      let totalDevices = 0,
        missingVersion = 0,
        olderDevices = 0,
        undatedDevices = 0;
      for (const row of rows) {
        if (!permission.can("view", row.id)) continue;
        const ids = groupsByDevice.get(row.id);
        if (group !== "all" && !(group === "ungrouped" ? !ids : ids?.has(Number(group)))) continue;
        // Preserve recorded values, including case and literal "Unknown".
        // Structured keys prevent separator collisions with device metadata.
        const vendor = row.vendor?.trim() || null,
          model = row.model?.trim() || null,
          version = row.version?.trim() || null;
        totalDevices++;
        if (!version) missingVersion++;
        if (row.older) olderDevices++;
        if (!row.observedAt) undatedDevices++;
        const key = JSON.stringify([vendor, model, version]);
        let combination = combinations.get(key);
        if (!combination) {
          combination = { vendor, model, version, total: 0, devices: [] };
          combinations.set(key, combination);
          if (vendor && model && version) {
            const code = modelKey(combination);
            const values = versions.get(code) ?? new Set<string>();
            values.add(version);
            versions.set(code, values);
          }
        }
        combination.total++;
        if (observed === "older" ? !row.older : observed === "undated" && row.observedAt) continue;
        combination.devices.push({
          id: row.id,
          name: row.name,
          address: row.address,
          observedAt: row.observedAt,
        });
      }
      // A pair is mixed only by its known versions among these permitted
      // devices. Its devices without one belong to it but never make it mixed.
      // The observation filter must not change this, so it is applied later.
      const isMixed = (c: Combination) => (versions.get(modelKey(c))?.size ?? 0) > 1;
      const mixedModels = [...versions.values()].filter((set) => set.size > 1).length;
      let mixedDevices = 0,
        mixedMissingVersion = 0,
        listedDevices = 0;
      // Both paging and selection must use this same list: if a model stops
      // being mixed, even a previously valid count can become unavailable.
      const ordered: Combination[] = [];
      for (const c of combinations.values()) {
        if (isMixed(c)) {
          mixedDevices += c.total;
          if (c.version === null) mixedMissingVersion += c.total;
        } else if (mixed) continue;
        if (!c.devices.length) continue;
        listedDevices += c.devices.length;
        ordered.push(c);
      }
      const summary = (c: Combination): FirmwareInventoryBucket => ({
        key: identity(group, c),
        vendor: c.vendor,
        model: c.model,
        version: c.version,
        count: c.devices.length,
        mixed: isMixed(c),
      });
      ordered.sort(
        (a, b) =>
          unknownLast(a.vendor, b.vendor) ||
          unknownLast(a.model, b.model) ||
          unknownLast(a.version, b.version),
      );
      const chosen = bucket ? ordered.find((c) => identity(group, c) === bucket) : undefined;
      if (bucket && !chosen) throw new PolicyError("Selection unavailable", 409);
      const pages = Math.max(1, Math.ceil((chosen ? chosen.devices.length : ordered.length) / 25));
      page = Math.min(page, pages);
      const start = (page - 1) * 25;
      // Sort only the display copy. The count's identity relies on ID order.
      const devices = chosen
        ? [...chosen.devices]
            .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id)
            .slice(start, start + 25)
        : [];
      const buckets = chosen ? [summary(chosen)] : ordered.slice(start, start + 25).map(summary);
      return GetFirmwareInventoryResponse.parse({
        asOf,
        group,
        mixed,
        observed,
        days,
        groups,
        totalDevices,
        missingVersion,
        mixedModels,
        mixedDevices,
        mixedMissingVersion,
        olderDevices,
        undatedDevices,
        listedDevices,
        totalBuckets: ordered.length,
        page,
        pages,
        buckets,
        devices,
      });
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
