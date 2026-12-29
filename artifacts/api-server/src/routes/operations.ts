import { Router, type IRouter } from "express";
import { statfs } from "node:fs/promises";
import rateLimit from "express-rate-limit";
import { and, eq, inArray, desc, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  workQueue as q,
  routersTable as routers,
  routerGroupsTable as groups,
  outputArchive as archive,
  appSettingsTable as settings,
  auditLogTable as audit,
} from "@workspace/db";
import { getCurrentUser, requireAdminAuth } from "../lib/auth.js";
import { getSetting } from "../lib/app-settings.js";
import { PolicyError } from "../lib/rollout-policy.js";
import { limitsKey, defaults, waiting, wake, mutex } from "../lib/operations/queue.js";
import { health } from "../lib/operations/worker.js";
import { schedulerHealth } from "../lib/scheduler.js";
import { getPolicy, policy, restore, retention } from "../lib/operations/retention.js";
const router: IRouter = Router();
const id = z.number().int().positive().max(2147483647),
  n = z.number().int().min(1).max(32);
const action = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("limits"),
    global: n,
    paused: z.boolean(),
    groups: z.array(z.strictObject({ id, limit: n })).max(16),
  }),
  z.strictObject({ action: z.enum(["acknowledge", "cancel", "restore"]), id, confirm: z.string().max(12) }),
  z.strictObject({ action: z.literal("preview"), policy }),
  z.strictObject({
    action: z.literal("apply"),
    policy,
    revision: z.string().length(64),
    confirm: z.string().max(12),
  }),
]);
router.use(
  "/operations",
  rateLimit({
    limit: 60,
    windowMs: 60000,
    keyGenerator: async (req) => String((await getCurrentUser(req))?.id ?? "guest"),
  }),
  async (req, res, next) => {
    if ((req as any).apiTokenAuth) {
      res.status(403).json({ error: "Sign in as an administrator" });
      return;
    }
    await requireAdminAuth(req);
    res.set("Cache-Control", "no-store");
    next();
  },
);
const states = ["queued", "active", "delayed", "blocked", "interrupted", "completed"] as const;
function pulse(h: typeof health, age: number) {
  return !h.lastSweep
    ? "Starting"
    : h.lastError > h.lastSweep || Date.now() - h.lastSweep > age
      ? "Check required"
      : "Healthy";
}
async function diagnostics() {
  const fs = await statfs(process.cwd()).catch(() => null);
  const [stats] = (
    await db.execute<{ size: number; latency: number }>(
      sql`select round(pg_database_size(current_database())/1048576.0)::int as size`,
    )
  ).rows;
  const rows = await db
    .select({ state: q.state, n: sql<number>`count(*)::int` })
    .from(q)
    .groupBy(q.state);
  // Strict allowlist. No queue rows, usernames, environment, paths or error logs.
  return {
    generatedAt: new Date().toISOString(),
    worker: pulse(health, 20000),
    scheduler: pulse(schedulerHealth, 90000),
    database: "Connected",
    databaseMiB: stats.size,
    freeMiB: fs ? Math.floor((fs.bavail * fs.bsize) / 1048576) : -1,
    counts: Object.fromEntries(states.map((s) => [s, rows.find((r) => r.state === s)?.n ?? 0])),
  };
}
router.get("/operations/support", async (_req, res) => {
  res.attachment("ssh-commander-support.json").json(await diagnostics());
});
router.get("/operations", async (req, res) => {
  const input = z
    .strictObject({
      state: z.enum([...states, "all", "archives"]).default("all"),
      page: z.coerce.number().int().min(1).max(100000).default(1),
    })
    .safeParse(req.query);
  if (!input.success) {
    res.status(400).json({ error: "Invalid queue filters" });
    return;
  }
  const { state, page } = input.data,
    offset = (page - 1) * 25;
  const [status, limits, retentionPolicy, options, items] = await Promise.all([
    diagnostics(),
    getSetting(limitsKey, defaults),
    getPolicy(),
    db.select({ id: groups.id, name: groups.name }).from(groups).orderBy(groups.name),
    state === "archives"
      ? db
          .select({
            id: archive.taskId,
            runKey: sql<string>`${archive.jobId}::text`,
            updatedAt: archive.archivedAt,
            kind: sql<string>`'archive'`,
            state: sql<string>`'archived'`,
            note: sql<string>`'Stored output'`,
          })
          .from(archive)
          .orderBy(desc(archive.archivedAt), desc(archive.taskId))
          .limit(26)
          .offset(offset)
      : db
          .select({
            id: q.id,
            kind: q.kind,
            runKey: q.runKey,
            taskId: q.taskId,
            device: routers.name,
            routerId: q.routerId,
            batch: q.batch,
            state: q.state,
            note: q.note,
            updatedAt: q.updatedAt,
          })
          .from(q)
          .leftJoin(routers, eq(q.routerId, routers.id))
          .where(state === "all" ? undefined : eq(q.state, state))
          .orderBy(desc(q.id))
          .limit(26)
          .offset(offset),
  ]);
  res.json({
    status,
    limits,
    retentionPolicy,
    groups: options,
    items: items.slice(0, 25),
    more: items.length > 25,
  });
});
router.post("/operations", async (req, res) => {
  const u = await requireAdminAuth(req);
  const parsed = action.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the operation settings." });
    return;
  }
  const p = parsed.data;
  try {
    if (p.action === "preview" || p.action === "apply") {
      res.json(
        await retention(
          p.policy,
          u,
          p.action === "apply" ? p.revision : undefined,
          p.action === "apply" ? p.confirm : undefined,
        ),
      );
      return;
    }
    if (p.action === "restore") {
      if (p.confirm !== "RESTORE") throw new PolicyError("Confirm restoration");
      await restore(p.id, u);
    } else
      await db.transaction(async (tx) => {
        await mutex(tx);
        if (p.action === "limits") {
          const { action, ...value } = p;
          if (
            p.groups.length !==
            (
              await tx
                .select({ id: groups.id })
                .from(groups)
                .where(
                  inArray(
                    groups.id,
                    p.groups.map((g) => g.id),
                  ),
                )
            ).length
          )
            throw new PolicyError("Choose distinct existing groups");
          await tx
            .insert(settings)
            .values({ key: limitsKey, value })
            .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
        } else {
          const ack = p.action === "acknowledge";
          if (p.confirm !== (ack ? "VERIFIED" : "CANCEL")) throw new PolicyError("Confirmation required");
          const [item] = await tx
            .update(q)
            .set({
              state: "completed",
              note: ack ? "Operator verified; not replayed" : "Cancelled",
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(q.id, p.id),
                ack ? eq(q.state, "interrupted") : and(eq(q.kind, "backup"), inArray(q.state, waiting)),
              ),
            )
            .returning({ id: q.id });
          if (!item) throw new PolicyError("Queue changed; refresh first.");
        }
        await tx
          .insert(audit)
          .values({
            userId: u.id,
            username: u.username,
            action: `work.${p.action}`,
            resourceType: "work",
            resourceId: "id" in p ? String(p.id) : undefined,
            details: p.action === "limits" ? { ...p } : {},
          });
      });
    wake();
    res.json({ ok: true });
  } catch (err) {
    if (!(err instanceof PolicyError)) throw err;
    res.status(err.status).json({ error: err.message });
  }
});
export default router;
