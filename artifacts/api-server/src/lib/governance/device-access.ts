import { eq, sql } from "drizzle-orm";
import { accessRules, db, routersTable, usersTable as users } from "@workspace/db";
import type { DeviceAccessAccount, DeviceAccessSource } from "@workspace/api-zod";
import { inventoryMembership } from "../inventory-membership.js";
import { PolicyError } from "../rollout-policy.js";
import {
  access,
  denied,
  effectiveOperations,
  grantsSchema,
  rules,
  settingsSchema,
  type Actor,
  type Grants,
  type Op,
} from "./access.js";

const pageSize = 10;

// Describe the gap between assigned and effective rights. Never derive
// permission from a source label; only the shared evaluator decides that.
function restrictions(user: Actor, grants: Grants | null, allowed: Op[], approvals: boolean) {
  const notes: string[] = [];
  const assigned = (op: Op) => !grants || grants.some((g) => g.operations.includes(op));
  if (assigned("terminal") && user.role !== "admin" && !user.canTerminal)
    notes.push("Terminal is disabled on this account.");
  if (approvals && assigned("terminal")) notes.push("Job approval policy blocks terminal access.");
  if (approvals && allowed.includes("run")) notes.push("Jobs require independent approval and release.");
  if (assigned("export") && !allowed.includes("export")) notes.push("Export requires Run scripts.");
  if (user.role !== "admin" && allowed.includes("export"))
    notes.push("Only this account’s own runs can be exported.");
  if (!grants && user.role === "operator") notes.push("Legacy access does not include review.");
  if (user.role === "operator" && allowed.includes("review"))
    notes.push("Review is limited to jobs, not upgrades or fleet changes.");
  return notes;
}

export function deviceAccessReview(viewerId: number, deviceId: number, q: string, page: number) {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout = '6s'`);
      // Check the viewer again in the snapshot used for the report. Query only
      // the small account projection needed for evaluation, never account secrets.
      const [viewer] = await tx.select({ role: users.role }).from(users).where(eq(users.id, viewerId));
      if (viewer?.role !== "admin") throw denied();
      const [device] = await tx
        .select({ id: routersTable.id })
        .from(routersTable)
        .where(eq(routersTable.id, deviceId));
      if (!device) throw new PolicyError("Device unavailable.", 404);
      const policy = settingsSchema.parse(await rules(tx));
      const { definitions, immediate, groupsByDevice } = await inventoryMembership(
        tx,
        1,
        new Date(),
        deviceId,
      );
      const groupIds = groupsByDevice.get(deviceId) ?? new Set<number>();
      const membership = new Map([...groupIds].map((id) => [id, [deviceId]]));
      const groups = new Map(definitions.map((g) => [g.id, g]));
      const rows = await tx
        .select({
          id: users.id,
          username: users.username,
          role: users.role,
          canTerminal: users.canTerminal,
          ruleId: accessRules.userId,
          assigned: accessRules.grants,
        })
        .from(users)
        .leftJoin(accessRules, eq(accessRules.userId, users.id))
        .where(q ? sql`position(lower(${q}) in lower(${users.username})) > 0` : undefined)
        .orderBy(users.username, users.id)
        .limit(5001);
      if (rows.length > 5000) throw Error("Access review account limit");

      const matches: { user: Actor; grants: Grants | null; allowed: Op[] }[] = [];
      for (const { ruleId, assigned, ...user } of rows) {
        // An explicit empty list is revocation. Only an absent row allows
        // legacy access. Keep the union of every matching source, not just one.
        const grants =
          user.role === "admin" || ruleId === null
            ? null
            : grantsSchema
                .parse(assigned)
                .filter((g) => (g.type === "device" ? g.id === deviceId : membership.has(g.id)));
        const permission = await access(user, grants, membership);
        const allowed = effectiveOperations(permission, deviceId, policy.jobs);
        if (allowed.includes("view")) matches.push({ user, grants, allowed });
      }
      const total = matches.length;
      const pages = Math.max(1, Math.ceil(total / pageSize));
      page = Math.min(pages, page);
      const accounts: DeviceAccessAccount[] = matches
        .slice((page - 1) * pageSize, page * pageSize)
        .map(({ user, grants, allowed }) => {
          const sources: DeviceAccessSource[] = grants
            ? grants.map((g) => {
                if (g.type === "device") return { kind: "direct", operations: g.operations };
                const group = groups.get(g.id);
                if (!group) throw Error("Missing source group");
                return {
                  kind: !immediate.has(g.id) ? "nested" : group.rules !== null ? "smart" : "group",
                  groupName: group.name,
                  operations: g.operations,
                };
              })
            : [{ kind: user.role === "admin" ? "administrator" : "legacy", operations: [] }];
          return {
            id: user.id,
            username: user.username,
            role: user.role,
            operations: allowed,
            sources,
            restrictions: restrictions(user, grants, allowed, policy.jobs),
          };
        });
      return { deviceId, page, pages, total, accounts };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
