import { Router, type IRouter, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { inArray, or, sql } from "drizzle-orm";
import {
  auditLogTable,
  db,
  groupRoutersTable as memberships,
  groupSubgroupsTable as links,
  routerGroupsTable as groups,
} from "@workspace/db";
import {
  ConfirmGroupRemovalBody,
  ConfirmGroupRemovalResponse,
  DeleteGroupBody,
  DeleteGroupParams,
  PreviewGroupRemovalBody,
} from "@workspace/api-zod";
import { getCurrentUser, requireAdminAuth } from "../lib/auth.js";
import { retireForGroup } from "../lib/baseline-history.js";
import { groupRemovalImpact } from "../lib/group-removal-impact.js";
import { liveAdmin } from "../lib/live-admin.js";
import { childLogger, safeErrorClass } from "../lib/logger.js";
import type { Tx } from "../lib/operations/queue.js";

const router: IRouter = Router();
const limit = rateLimit({
  windowMs: 60_000,
  limit: 30,
  keyGenerator: async (req) => String((await getCurrentUser(req))?.id ?? "guest"),
  message: { error: "Too many attempts. Wait a minute before reviewing again." },
});

// Hold the groups, their children and every row the deletion touches, in a
// stable order. A new membership, link, child or baseline needs a key-share
// lock on its group, so none can appear between the check and the deletion.
// Saved references have no foreign key. They are only checked again, because
// a job or rule can always be saved with an old group ID afterwards too.
async function lockSelection(tx: Tx, ids: number[]) {
  await tx
    .select({ id: groups.id })
    .from(groups)
    .where(or(inArray(groups.id, ids), inArray(groups.parentId, ids)))
    .orderBy(groups.id)
    .for("update");
  await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(inArray(memberships.groupId, ids))
    .orderBy(memberships.id)
    .for("update");
  await tx
    .select({ id: links.id })
    .from(links)
    .where(or(inArray(links.parentGroupId, ids), inArray(links.childGroupId, ids)))
    .orderBy(links.id)
    .for("update");
  await tx.execute(
    sql`select 1 from golden_configs where ${inArray(sql`group_id`, ids)} order by id for update`,
  );
}

// Same outcome as before the review existed: retire baselines into history,
// drop memberships and links, and let the parent_id foreign key move children
// to the top level. Devices and child groups are never deleted here.
async function remove(tx: Tx, ids: number[], actor: { id: number; username: string }) {
  for (const id of ids) await retireForGroup(tx, id, actor);
  await tx.delete(memberships).where(inArray(memberships.groupId, ids));
  await tx.delete(links).where(or(inArray(links.parentGroupId, ids), inArray(links.childGroupId, ids)));
  const removed = await tx.delete(groups).where(inArray(groups.id, ids)).returning({ id: groups.id });
  if (removed.length !== ids.length) throw new Error("Selection changed");
}

// The reviewed selection, or undefined for a malformed request. A preview has
// no revisions yet; every confirmation needs one per group.
function selection(mode: "preview" | "confirm" | "single", params: { id?: unknown }, input: unknown) {
  let reviewed: { id: number; revision?: string }[] | undefined;
  if (mode === "preview") {
    reviewed = PreviewGroupRemovalBody.strict().safeParse(input).data?.groupIds.map((id) => ({ id }));
  } else if (mode === "confirm") {
    reviewed = ConfirmGroupRemovalBody.strict().safeParse(input).data?.groups;
  } else {
    const id = DeleteGroupParams.safeParse(params).data?.id;
    const revision = DeleteGroupBody.strict().safeParse(input).data?.revision;
    if (id && revision && String(params.id) === String(id)) reviewed = [{ id, revision }];
  }
  const ids = new Set(reviewed?.map((g) => g.id));
  if (reviewed && ids.size === reviewed.length && [...ids].every(Number.isInteger)) return reviewed;
  return undefined;
}

function handle(mode: "preview" | "confirm" | "single"): RequestHandler {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    const admin = await requireAdminAuth(req);
    const reviewed = selection(mode, req.params, req.body);
    if (!reviewed) {
      res
        .status(400)
        .json({ error: "Review 1–50 distinct group IDs and supply each current revision to confirm." });
      return;
    }
    const ids = reviewed.map((g) => g.id);
    const confirm = mode !== "preview";
    try {
      const result = await db.transaction(
        async (tx) => {
          await tx.execute(sql`set local statement_timeout = '4s'`);
          await tx.execute(sql`set local lock_timeout = '1200ms'`);
          await tx.execute(sql`set local jit = off`);
          const actor = await liveAdmin(tx, req, admin.id, confirm);
          if (!actor) return { code: 403, data: { error: "Administrator permission required." } };
          if (confirm) await lockSelection(tx, ids);
          const impact = await groupRemovalImpact(tx, ids, actor.id);
          if (!confirm) return { code: 200, data: impact };
          const results = impact.groups.map((g, i) => ({
            id: g.id,
            status:
              g.status === "missing"
                ? ("missing" as const)
                : g.revision === reviewed[i].revision
                  ? ("not_deleted" as const)
                  : ("changed" as const),
          }));
          if (results.some((r) => r.status !== "not_deleted"))
            return {
              code: 409,
              data: ConfirmGroupRemovalResponse.parse({
                message: "Nothing deleted. Refresh the impact and confirm again.",
                results,
              }),
            };
          await remove(tx, ids, actor);
          // Commit the audit entries with the deletion. Counts only: no names,
          // descriptions, rules, baseline contents or examples.
          const count = (list: (typeof impact.groups)[number]["effects"], effect: string) =>
            list.filter((e) => e.effect === effect).reduce((n, e) => n + e.count, 0);
          await tx.insert(auditLogTable).values(
            impact.groups.map((g) => ({
              userId: actor.id,
              username: actor.username,
              action: "group.delete",
              resourceType: "group",
              resourceId: String(g.id),
              ip: req.ip ?? null,
              details: {
                selectionSize: ids.length,
                removedRelated: count(g.effects, "removed"),
                unresolvedReferences: count(g.effects, "unresolved"),
              },
            })),
          );
          return {
            code: 200,
            data: ConfirmGroupRemovalResponse.parse({
              message: ids.length === 1 ? "Group deleted" : "Groups deleted",
              results: ids.map((id) => ({ id, status: "deleted" })),
            }),
          };
        },
        confirm
          ? { isolationLevel: "read committed" }
          : { isolationLevel: "repeatable read", accessMode: "read only" },
      );
      res.status(result.code).json(result.data);
    } catch (err) {
      // Never relay a failed statement or its bound values.
      childLogger("group-removal").warn(
        { mode, count: ids.length, errorClass: safeErrorClass(err) },
        "Group removal could not be verified",
      );
      res.status(503).json({ error: "Unable to verify the selection. Refresh the groups and review again." });
    }
  };
}

router.post("/groups/delete-preview", limit, handle("preview"));
router.post("/groups/delete-confirm", limit, handle("confirm"));
router.delete("/groups/:id", limit, handle("single"));
export default router;
