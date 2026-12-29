import { eq, isNotNull, sql } from "drizzle-orm";
import { appSettingsTable as settings, db, routerGroupsTable, routersTable, usersTable } from "@workspace/db";
import { GetFirstSetupResponse } from "@workspace/api-zod";
import type { Tx } from "./operations/queue.js";
import { inventoryFacts, members, validRules } from "./smart-groups.js";

// A personal, optional display setting. No setup status is ever persisted.
export const setupKey = (viewerId: number) => `dashboard.first-setup:${viewerId}`;

// Any non-empty nested group must ultimately have a direct or smart member.
// Check ordinary membership with EXISTS first. Avoid a fleet-wide evaluation
// on dashboard load; a bounded miss cannot prove a large Smart Group is empty.
async function smartMembership(tx: Tx): Promise<boolean | null> {
  const groups = await tx
    .select({ rules: routerGroupsTable.smartRules })
    .from(routerGroupsTable)
    .where(isNotNull(routerGroupsTable.smartRules))
    .limit(101);
  if (!groups.length) return false;
  const devices = await tx
    .select({ id: routersTable.id })
    .from(routersTable)
    .orderBy(routersTable.id)
    .limit(501);
  const ids = devices.slice(0, 500).map((d) => d.id);
  const facts = await inventoryFacts(tx, ids);
  const now = Date.now();
  let incomplete = groups.length > 100 || devices.length > 500 || facts.length !== ids.length;
  for (const { rules } of groups.slice(0, 100)) {
    if (!validRules(rules)) incomplete = true;
    else if (members(rules, facts, now).length) return true;
  }
  return incomplete ? null : false;
}

export function firstSetup(viewerId: number) {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout='2s'`);
      // Keep separate from fleet summary: restricted to the current admin,
      // independent of dashboard widgets and their reporting windows.
      const [row] = await tx
        .select({
          protectedAccount: usersTable.totpEnabled,
          preference: settings.value,
          device: sql<boolean>`exists(select 1 from routers)`,
          established: sql<boolean>`exists(select 1 from routers where created_at <= now() - interval '168 hours')`,
          grouped: sql<boolean>`exists(select 1 from group_routers m join routers r on r.id=m.router_id join router_groups g on g.id=m.group_id)`,
          backup: sql<boolean>`exists(select 1 from config_backups b join routers r on r.id=b.router_id where b.status='success')`,
        })
        .from(usersTable)
        .leftJoin(settings, eq(settings.key, setupKey(viewerId)))
        .where(sql`${usersTable.id}=${viewerId} and ${usersTable.role}='admin'`);
      if (!row) return null;
      const grouped = row.device && !row.grouped ? await smartMembership(tx) : row.grouped;
      const autoShow = !row.device || (!row.established && (grouped === false || !row.backup));
      return GetFirstSetupResponse.parse({
        viewerId,
        visible: row.preference?.visible ?? autoShow,
        protectedAccount: row.protectedAccount,
        device: row.device,
        grouped,
        backup: row.backup,
      });
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export function saveSetupVisibility(viewerId: number, visible: boolean) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local statement_timeout='2s'`);
    const [viewer] = await tx
      .select({ role: usersTable.role })
      .from(usersTable)
      .where(eq(usersTable.id, viewerId))
      .for("share");
    if (viewer?.role !== "admin") return false;
    await tx
      .insert(settings)
      .values({ key: setupKey(viewerId), value: { visible } })
      .onConflictDoUpdate({ target: settings.key, set: { value: { visible }, updatedAt: new Date() } });
    return true;
  });
}
