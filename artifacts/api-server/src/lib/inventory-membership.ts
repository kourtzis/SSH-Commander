import { eq } from "drizzle-orm";
import {
  routerGroupsTable as groups,
  groupRoutersTable as direct,
  groupSubgroupsTable as nested,
} from "@workspace/db";
import { inventoryFacts, members, validRules } from "./smart-groups.js";
import type { Tx } from "./operations/queue.js";

// Metadata only, in the caller’s read-only snapshot. Do not silently drop an
// unreadable Smart Group, or report partial memberships when bounds are hit.
function requireComplete(ok: boolean) {
  if (!ok) throw Error("Incomplete group membership");
}

export async function inventoryMembership(tx: Tx, deviceCount: number, asOf: Date, onlyDevice?: number) {
  const definitions = await tx
    .select({ id: groups.id, name: groups.name, rules: groups.smartRules })
    .from(groups)
    .orderBy(groups.name, groups.id)
    .limit(1001);
  const links = await tx
    .select({ device: direct.routerId, group: direct.groupId })
    .from(direct)
    .where(onlyDevice === undefined ? undefined : eq(direct.routerId, onlyDevice))
    .limit(200001);
  const edges = await tx
    .select({ child: nested.childGroupId, parent: nested.parentGroupId })
    .from(nested)
    .limit(200001);
  const smart = definitions.filter((g) => g.rules !== null);
  requireComplete(
    definitions.length <= 1000 &&
      links.length + edges.length <= 200000 &&
      smart.length * deviceCount <= 2000000,
  );
  const groupsByDevice = new Map<number, Set<number>>();
  // A device access review needs to distinguish an immediate membership
  // from one inherited through a child, without loading other device facts.
  const immediate = new Set<number>();
  const parents = new Map<number, number[]>();
  for (const { parent, child } of edges) {
    const ids = parents.get(child) ?? [];
    ids.push(parent);
    parents.set(child, ids);
  }
  let visits = 0;
  function assign(device: number, group: number) {
    if (onlyDevice === device) immediate.add(group);
    const ids = groupsByDevice.get(device) ?? new Set<number>();
    const pending = [group];
    while (pending.length) {
      requireComplete(++visits <= 2000000);
      const id = pending.pop()!;
      if (ids.has(id)) continue;
      ids.add(id);
      pending.push(...(parents.get(id) ?? []));
    }
    groupsByDevice.set(device, ids);
  }
  for (const { device, group } of links) assign(device, group);
  if (smart.length) {
    const facts = await inventoryFacts(tx, onlyDevice === undefined ? undefined : [onlyDevice]);
    requireComplete(facts.length === deviceCount);
    for (const { id, rules } of smart) {
      requireComplete(validRules(rules));
      for (const device of members(rules, facts, +asOf)) assign(device.id, id);
    }
  }
  return { groupsByDevice, definitions, immediate };
}
