import { Router, type IRouter } from "express";
import { statfs } from "node:fs/promises";
import rateLimit from "express-rate-limit";
import { and, eq, inArray, desc, asc, sql } from "drizzle-orm";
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
import { limitsKey, defaults, waiting, wake, mutex, log } from "../lib/operations/queue.js";
import { observe, reasonFilter } from "../lib/operations/observation.js";
import { handover } from "../lib/operations/handover.js";
import { shiftWindow } from "../lib/operations/shift-window.js";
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
async function queueCounts(source: Pick<typeof db, "select">) {
  const rows = await source
    .select({ state: q.state, n: sql<number>`count(*)::int` })
    .from(q)
    .groupBy(q.state);
  return Object.fromEntries(states.map((s) => [s, rows.find((r) => r.state === s)?.n ?? 0]));
}
async function diagnostics(counts: Record<string, number>) {
  const fs = await statfs(process.cwd()).catch(() => null);
  const [stats] = (
    await db.execute<{ size: number; latency: number }>(
      sql`select round(pg_database_size(current_database())/1048576.0)::int as size`,
    )
  ).rows;
  // Strict allowlist. No queue rows, usernames, environment, paths or error logs.
  return {
    generatedAt: new Date().toISOString(),
    worker: pulse(health, 20000),
    scheduler: pulse(schedulerHealth, 90000),
    database: "Connected",
    databaseMiB: stats.size,
    freeMiB: fs ? Math.floor((fs.bavail * fs.bsize) / 1048576) : -1,
    counts,
  };
}
router.get("/operations/support", async (_req, res) => {
  res.attachment("ssh-commander-support.json").json(await diagnostics(await queueCounts(db)));
});
router.get("/operations/handover", rateLimit({
  limit: 12, windowMs: 60000,
  keyGenerator: async req => String((await requireAdminAuth(req)).id),
  message: {error:"Wait a minute before generating another report."},
}), async (req, res) => {
  const range = shiftWindow(req.query);
  if (!range) {
    res.status(400).json({error:"Select a past shift up to 48 hours. Use UTC for skipped or repeated local times."});
    return;
  }
  try {
    res.json(await handover(range));
  } catch {
    log.warn({section:"handover"}, "Handover snapshot unavailable");
    res.status(503).json({error:"Could not read the handover. Try again."});
  }
});
router.get("/operations", async (req, res) => {
  const input = z
    .strictObject({
      state: z.enum([...states, "all", "archives"]).default("all"),
      page: z.coerce.number().int().min(1).max(100000).default(1),
      reason: reasonFilter.optional(),
    })
    .refine(({ reason, state }) => !reason || state === "all")
    .safeParse(req.query);
  if (!input.success) {
    res.status(400).json({ error: "Invalid queue filters" });
    return;
  }
  const { state, reason } = input.data;
  try {
    // State counts, resource use, memberships, decisions and the displayed page
    // must agree even if the worker claims a device while this request runs.
    const { counts, ...snapshot } = await db.transaction(
      async (tx) => {
        await tx.execute(sql`set local statement_timeout='4s'`);
        // The worker and response timestamps use the application clock.
        // Queue ages and lease checks use the database clock exclusively.
        const observedAt = new Date();
        const [{ now }] = (
          await tx.execute<{ now: string }>(sql`select extract(epoch from now())*1000 as now`)
        ).rows;
        const counts = await queueCounts(tx);
        const limits = await getSetting(limitsKey, defaults, tx);
        const options = await tx
          .select({ id: groups.id, name: groups.name })
          .from(groups)
          .orderBy(groups.name, groups.id);
        const { observation, byId, matches } = await observe(
          tx,
          counts,
          limits,
          options,
          observedAt,
          Number(now),
          reason,
        );
        const total = reason
          ? matches.length
          : state === "all"
            ? Object.values(counts).reduce((sum, n) => sum + n, 0)
            : counts[state];
        const page =
          state === "archives"
            ? input.data.page
            : Math.min(input.data.page, Math.max(1, Math.ceil(total / 25)));
        const offset = (page - 1) * 25;
        // Filter before paging. Ascending ticket ID keeps later arrivals from
        // pushing a matching row onto a second page during navigation.
        const items =
          state === "archives"
            ? await tx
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
            : await tx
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
                .where(
                  reason
                    ? inArray(q.id, matches.slice(offset, offset + 26))
                    : state === "all"
                      ? undefined
                      : eq(q.state, state),
                )
                .orderBy(reason ? asc(q.id) : desc(q.id))
                .limit(26)
                .offset(reason ? 0 : offset);
        const rows = items.slice(0, 25).map((row) => {
          if (!waiting.includes(row.state)) return row;
          const current = byId.get(row.id);
          const blocker = current
            ? [current.label, current.resource].filter(Boolean).join(" · ")
            : "Observation unavailable";
          return { ...row, blocker };
        });
        return { counts, limits, groups: options, page, observation, items: rows, more: items.length > 25 };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
    const [status, retentionPolicy] = await Promise.all([diagnostics(counts), getPolicy()]);
    res.json({ ...snapshot, status, retentionPolicy });
  } catch (error) {
    // Never include SQL, parameters or driver error messages in diagnostics.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    const code = (cause as { code?: unknown } | null)?.code;
    log.warn(
      {
        errorType: cause instanceof Error ? cause.name : "Unknown",
        code: typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : undefined,
      },
      "Operations snapshot unavailable",
    );
    res.status(503).json({ error: "Could not refresh the operations snapshot." });
  }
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
        await tx.insert(audit).values({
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
