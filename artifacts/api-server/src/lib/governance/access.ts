import { z } from "zod/v4";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  accessRules,
  usersTable,
  routersTable,
  routerGroupsTable,
  apiTokensTable,
  type User,
} from "@workspace/db";
import { resolveRouterIds } from "../resolve-routers.js";
import { getSetting } from "../app-settings.js";
import { PolicyError } from "../rollout-policy.js";

export const positive = z.number().int().min(1).max(2147483647);
export const operations = ["view", "health", "run", "export", "terminal", "review", "compliance"] as const;
export type Op = (typeof operations)[number];
export const grantsSchema = z
  .array(
    z.strictObject({
      type: z.enum(["device", "group"]),
      id: positive,
      operations: z.array(z.enum(operations)).min(1).max(operations.length),
    }),
  )
  .max(64);
export type Grants = z.infer<typeof grantsSchema>;
export const settingsSchema = z.strictObject({
  jobs: z.boolean(),
  upgrades: z.boolean(),
  hours: z.number().int().min(1).max(168),
});
export const rules = (source?: Pick<typeof db, "select">) =>
  getSetting("review_requirements", { jobs: false, upgrades: false, hours: 24 }, source);
export type Actor = Pick<User, "id" | "role" | "canTerminal" | "username">;
export const denied = () =>
  new PolicyError("This operation is not available for your account or targets.", 403);
export async function actor(id: number) {
  const [u] = await db
    .select({
      id: usersTable.id,
      role: usersTable.role,
      canTerminal: usersTable.canTerminal,
      username: usersTable.username,
    })
    .from(usersTable)
    .where(eq(usersTable.id, id));
  if (!u) throw denied();
  return u;
}
export async function grantList(u: Actor) {
  if (u.role === "admin") return null;
  const [row] = await db.select().from(accessRules).where(eq(accessRules.userId, u.id));
  return row ? grantsSchema.parse(row.grants) : null;
}
// Explicit grants replace legacy fleet access, never add to it. Matching
// grants union their operations. Every non-view right requires view too.
export async function access(
  u: Actor,
  provided?: Grants | null,
  // Metadata reports can reuse group expansion from the same read snapshot
  // as their grants. Other callers keep live resolution.
  snapshotGroups?: ReadonlyMap<number, readonly number[]>,
) {
  const grants = u.role === "admin" ? null : provided === undefined ? await grantList(u) : provided;
  const allowed = new Map<number, Set<Op>>();
  if (grants)
    for (const grant of grants) {
      const ids = grant.type === "device" ? [grant.id] : snapshotGroups
        ? snapshotGroups.get(grant.id) ?? []
        : await resolveRouterIds([], [grant.id]);
      for (const id of ids) {
        const set = allowed.get(id) ?? new Set<Op>();
        grant.operations.forEach((op) => set.add(op));
        allowed.set(id, set);
      }
    }
  function can(op: Op, id: number) {
    if (u.role === "admin") return true;
    if (op === "terminal" && !u.canTerminal) return false;
    if (!grants) return op !== "review";
    const set = allowed.get(id);
    return !!set?.has("view") && set.has(op) && (op !== "export" || set.has("run"));
  }
  const permits = (op: Op, ids: number[]) => ids.length > 0 && ids.every((id) => can(op, id));
  return { user: u, grants, can, permits, ids: (op: Op) => [...allowed.keys()].filter((id) => can(op, id)) };
}
export type Access = Awaited<ReturnType<typeof access>>;
// The account evaluator handles grant prerequisites; approval policy also
// blocks interactive terminals for all roles, including administrators.
export const effectiveOperations = (a: Access, device: number, jobsRequireApproval: boolean) =>
  operations.filter((op) => a.can(op, device) && (op !== "terminal" || !jobsRequireApproval));

export async function previewAccess(userId: number, grants?: Grants | null) {
  const user = await actor(userId);
  if (user.role === "admin" && grants) throw denied();
  const [devices, groups, settings] = await Promise.all([
    db.select({ id: routersTable.id, name: routersTable.name }).from(routersTable).orderBy(routersTable.name),
    db
      .select({ id: routerGroupsTable.id, name: routerGroupsTable.name })
      .from(routerGroupsTable)
      .orderBy(routerGroupsTable.name),
    rules(),
  ]);
  if (grants?.some((g) => !(g.type === "device" ? devices : groups).some((r) => r.id === g.id)))
    throw new PolicyError("Remove missing groups or devices first.", 400);
  const a = await access(user, grants);
  return {
    grants: a.grants,
    groups,
    devices: devices.map((d) => ({
      ...d,
      operations: effectiveOperations(a, d.id, settings.jobs),
    })),
  };
}
export async function tokenValid(id: number | undefined, owner: number, write = true) {
  if (!id) return true;
  const [token] = await db
    .select({ scope: apiTokensTable.scope })
    .from(apiTokensTable)
    .where(
      and(
        eq(apiTokensTable.id, id),
        eq(apiTokensTable.userId, owner),
        sql`revoked_at is null and (expires_at is null or expires_at>now())`,
      ),
    );
  return !!token && (!write || token.scope === "write");
}
export function visibleJobs(a: Access, op: Op = "run") {
  const ids = JSON.stringify(a.ids(op));
  return sql`created_by=${a.user.id} and json_array_length(target_group_ids)=0 and json_array_length(target_router_ids)>0 and target_router_ids::jsonb <@ ${ids}::jsonb and not exists(select 1 from job_tasks t where t.job_id=batch_jobs.id and not (to_jsonb(t.router_id) <@ ${ids}::jsonb))`;
}
export async function scopedDevices(a: Access) {
  const rows = await db
    .select({
      id: routersTable.id,
      name: routersTable.name,
      ipAddress: routersTable.ipAddress,
      sshPort: routersTable.sshPort,
      vendor: routersTable.vendor,
      model: routersTable.model,
      osVersion: routersTable.osVersion,
      createdAt: routersTable.createdAt,
    })
    .from(routersTable)
    .where(inArray(routersTable.id, a.ids("view")))
    .orderBy(routersTable.name);
  const policy = await rules();
  return rows.map((r) => ({
    ...r,
    operations: effectiveOperations(a, r.id, policy.jobs),
  }));
}
