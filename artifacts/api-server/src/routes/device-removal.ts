import { Router, type IRouter, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { and, eq, inArray, sql } from "drizzle-orm";
import { auditLogTable, db, routersTable, usersTable } from "@workspace/db";
import {
  ConfirmDeviceRemovalBody,
  ConfirmDeviceRemovalResponse,
  DeleteRouterBody,
  DeleteRouterParams,
  PreviewDeviceRemovalBody,
} from "@workspace/api-zod";
import { getCurrentUser, requireAdminAuth } from "../lib/auth.js";
import type { ApiTokenAuthInfo } from "../lib/api-token-auth.js";
import { removalImpact } from "../lib/device-removal-impact.js";
import { mutex, type Tx } from "../lib/operations/queue.js";
import { childLogger } from "../lib/logger.js";

const log = childLogger("device-removal");
const router: IRouter = Router();
const limit = rateLimit({
  windowMs: 60_000,
  limit: 30,
  keyGenerator: async (req) => String((await getCurrentUser(req))?.id ?? "guest"),
  message: { error: "Too many attempts. Wait a minute before reviewing again." },
});

// Lock just the selected devices, in stable order. Existing FK rows can be
// updated/deleted without taking another lock on their parent. Lock those
// too so a review cannot approve a different cascade. A new FK insert needs
// a key-share lock on the parent. Queue writers take a share lock or mutex.
async function lockSelection(tx: Tx, ids: number[]) {
  await mutex(tx);
  await tx
    .select({ id: routersTable.id })
    .from(routersTable)
    .where(inArray(routersTable.id, ids))
    .orderBy(routersTable.id)
    .for("update");
  const selected = sql`select id from routers where ${inArray(routersTable.id, ids)}`;
  await tx.execute(sql`
    with targets as (${selected}),
      memberships as (select 1 from group_routers where router_id in (select id from targets) for update),
      monitors as (select 1 from health_monitors where router_id in (select id from targets) for update),
      samples as (select 1 from health_samples where router_id in (select id from targets) for update),
      outages as (select 1 from device_outages where router_id in (select id from targets) for update),
      uptime as (select 1 from device_reachability where router_id in (select id from targets) for update),
      sites as (select 1 from device_sites where router_id in (select id from targets) for update),
      links as (select 1 from device_links where a in (select id from targets) or b in (select id from targets) for update)
    select (select count(*) from memberships), (select count(*) from monitors),
      (select count(*) from samples), (select count(*) from outages), (select count(*) from uptime),
      (select count(*) from sites), (select count(*) from links)
  `);
}

function handle(mode: "preview" | "confirm" | "single"): RequestHandler {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    const admin = await requireAdminAuth(req);
    const token: ApiTokenAuthInfo | undefined = (req as { apiTokenAuth?: ApiTokenAuthInfo }).apiTokenAuth;
    const params = mode === "single" && DeleteRouterParams.safeParse(req.params);
    const body =
      mode === "single"
        ? DeleteRouterBody.strict().safeParse(req.body)
        : mode === "preview"
          ? PreviewDeviceRemovalBody.strict().safeParse(req.body)
          : ConfirmDeviceRemovalBody.strict().safeParse(req.body);
    const ids =
      params && params.success && /^[1-9]\d*$/.test(String(req.params.id))
        ? [params.data.id]
        : body.success && "routerIds" in body.data
          ? body.data.routerIds
          : [];
    if (!body.success || !ids.length || !ids.every(Number.isInteger) || new Set(ids).size !== ids.length) {
      res
        .status(400)
        .json({ error: "Review 1–50 distinct device IDs and supply the current revision to confirm." });
      return;
    }
    const confirm = mode !== "preview";
    try {
      const result = await db.transaction(
        async (tx) => {
          await tx.execute(sql`set local statement_timeout = '4s'`);
          await tx.execute(sql`set local lock_timeout = '1200ms'`);
          await tx.execute(sql`set local jit = off`);
          const actorQuery = tx
            .select({ id: usersTable.id, username: usersTable.username })
            .from(usersTable)
            .where(and(eq(usersTable.id, admin.id), eq(usersTable.role, "admin")));
          const [actor] = await (confirm ? actorQuery.for("share") : actorQuery);
          if (
            !actor ||
            (token &&
              !(
                await tx.execute(sql`
          select 1 from api_tokens where id=${token.tokenId} and user_id=${admin.id} and scope='write'
            and revoked_at is null and (expires_at is null or expires_at>now())
          ${confirm ? sql`for share` : sql``}
        `)
              ).rowCount)
          ) {
            return { code: 403, data: { error: "Administrator permission required." } };
          }
          if (confirm) await lockSelection(tx, ids);
          const impact = await removalImpact(tx, ids, actor.id);
          if (!confirm) return { code: 200, data: impact };
          if (
            !("revision" in body.data) ||
            impact.revision !== body.data.revision ||
            impact.devices.some((d) => d.status !== "ready")
          ) {
            return {
              code: 409,
              data: ConfirmDeviceRemovalResponse.parse({
                message: "Nothing deleted. Refresh the impact and confirm again.",
                results: impact.devices.map(({ id, status }) => ({
                  id,
                  status: status === "ready" ? "not_deleted" : status,
                })),
              }),
            };
          }
          const removed = await tx
            .delete(routersTable)
            .where(inArray(routersTable.id, ids))
            .returning({ id: routersTable.id });
          if (removed.length !== ids.length) throw new Error("Selection changed");
          // Audit and removal commit together. No addresses, device names,
          // credentials, examples, review tokens or command data in the summary.
          await tx.insert(auditLogTable).values(
            impact.devices.map((d) => ({
              userId: actor.id,
              username: actor.username,
              action: "router.delete",
              resourceType: "router",
              resourceId: String(d.id),
              details: {
                selectionSize: ids.length,
                removedRelated: d.effects
                  .filter((e) => e.effect === "removed")
                  .reduce((n, e) => n + e.count, 0),
                reviewReferences: d.effects
                  .filter((e) => e.effect === "review")
                  .reduce((n, e) => n + e.count, 0),
              },
            })),
          );
          return {
            code: 200,
            data: ConfirmDeviceRemovalResponse.parse({
              message: ids.length === 1 ? "Router deleted" : "Devices deleted",
              results: ids.map((id) => ({ id, status: "deleted" })),
            }),
          };
        },
        confirm
          ? { isolationLevel: "read committed" }
          : { isolationLevel: "repeatable read", accessMode: "read only" },
      );
      res.status(result.code).json(result.data);
    } catch {
      log.warn({ mode, count: ids.length }, "Device removal could not be verified");
      res
        .status(503)
        .json({ error: "Unable to verify the selection. Refresh the inventory and review again." });
    }
  };
}

router.post("/routers/delete-preview", limit, handle("preview"));
router.post("/routers/delete-confirm", limit, handle("confirm"));
router.delete("/routers/:id", limit, handle("single"));
export default router;
