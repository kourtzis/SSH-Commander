// ─── Config backup routes ───────────────────────────────────────────
// Reading backups and running them is open to every authenticated user
// (operators already run arbitrary scripts via jobs — a config export is
// strictly less powerful). Deleting history and changing the automatic
// schedule are admin actions.

import { Router, type IRouter } from "express";
import { db, configBackupsTable, routersTable } from "@workspace/db";
import { and, desc, eq, count, inArray, or, sql, type SQL } from "drizzle-orm";
import { ListBackupsQueryParams, RunBackupsBody, UpdateBackupSettingsBody } from "@workspace/api-zod";
import { requireAuth, requireAdminAuth, getCurrentUser } from "../lib/auth.js";
import { parsePagination } from "../lib/pagination.js";
import { fold } from "../lib/text-search.js";
import { resolveRouterIds } from "../lib/resolve-routers.js";
import {queueBackups} from "../lib/operations/queue.js";
import { normalizeForCompare, computeConfigDiff } from "../lib/config-normalize.js";
import { getBackupSchedule, setSetting, BACKUP_SCHEDULE_KEY } from "../lib/app-settings.js";
import { logAudit } from "../lib/audit.js";
import { z } from "zod/v4";
import rateLimit from "express-rate-limit";
import { backupCoverage, openBackupList } from "../lib/backup-coverage.js";
import { childLogger } from "../lib/logger.js";

const router: IRouter = Router();
const log = childLogger("backup-coverage");
const coverageQuery = z.strictObject({
  group: z.string().regex(/^(all|ungrouped|[1-9]\d{0,9})$/)
    .refine(g => g === "all" || g === "ungrouped" || Number(g) <= 2147483647).default("all"),
  status: z.enum(["all", "current", "overdue", "never", "failed", "repeated"]).default("all"),
  page: z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).refine(p => p <= 2147483647).default(1),
  zone: z.string().max(100).regex(/^[A-Za-z][\w.+/-]*$/).refine(zone => {
    try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; }
    catch { return false; }
  }).default("UTC"),
});

// Each fleet-wide read has its own limit per account.
const readLimit = (error: string) => rateLimit({
  limit: 45, windowMs: 60_000, keyGenerator: async req => String((await getCurrentUser(req))?.id ?? "guest"),
  message: {error},
});

// Like history and individual backups, this fleet-wide read is behind
// scopedGuard. Do not expose aggregate counts to restricted identities.
router.get("/backups/coverage", readLimit("Wait a minute before refreshing backup coverage."), async (req,res) => {
  requireAuth(req);
  res.set("Cache-Control","private, no-store");
  const parsed = coverageQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({error:"Invalid coverage filters."});
    return;
  }
  try {
    const page = await backupCoverage(parsed.data);
    if (!page) res.status(404).json({error:"Group unavailable."});
    else res.json(page);
  } catch {
    log.warn("Could not read a complete backup coverage snapshot");
    res.status(503).json({error:"Backup coverage unavailable. Try again."});
  }
});

// The same fleet-wide read for the Run Backup window, which has no page of
// devices. An unreadable queue is an error, never an empty list.
router.get("/backups/open", readLimit("Wait a minute before checking the backup queue again."), async (req,res) => {
  requireAuth(req);
  res.set("Cache-Control","private, no-store");
  try {
    res.json(await openBackupList());
  } catch {
    log.warn("Could not read which devices have a backup waiting or running");
    res.status(503).json({error:"Backup queue unavailable. Try again."});
  }
});

const metaColumns = {
  id: configBackupsTable.id,
  routerId: configBackupsTable.routerId,
  routerName: configBackupsTable.routerName,
  routerIp: configBackupsTable.routerIp,
  kind: configBackupsTable.kind,
  status: configBackupsTable.status,
  sizeBytes: configBackupsTable.sizeBytes,
  contentHash: configBackupsTable.contentHash,
  errorMessage: configBackupsTable.errorMessage,
  createdBy: configBackupsTable.createdBy,
  createdAt: configBackupsTable.createdAt,
  lastSeenAt: configBackupsTable.lastSeenAt,
};

// GET /backups — paged metadata (content deliberately excluded: exports can be large).
router.get("/backups", async (req, res) => {
  requireAuth(req);
  const page = parsePagination(req) ?? { limit: 50, offset: 0 };
  const conditions: SQL[] = [];
  const routerId = parseInt(String(req.query.routerId ?? ""), 10);
  if (!Number.isNaN(routerId)) conditions.push(eq(configBackupsTable.routerId, routerId));
  const kind = String(req.query.kind ?? "");
  if (kind === "manual" || kind === "scheduled" || kind === "pre_upgrade") {
    conditions.push(eq(configBackupsTable.kind, kind));
  }
  // A repeated search arrives as an array, which the generated parser would join.
  const search = ListBackupsQueryParams.shape.q.safeParse(req.query.q);
  if (!search.success || Array.isArray(req.query.q)) {
    res.status(400).json({ error: "Search by a device name, address or record number of up to 100 characters." });
    return;
  }
  const text = fold(search.data?.trim() ?? "");

  // Read the page and its total from one snapshot, so a backup finishing or a
  // deletion in between cannot make them disagree. The ID settles equal times:
  // without it, a record could appear on two pages or on none.
  const result = await db.transaction(async tx => {
    let where = and(...conditions);
    if (text) {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      // Compare the few distinct names and addresses here, not every record.
      // They are the ones saved with the backup, so removed devices count too.
      const { routerName, routerIp, id } = configBackupsTable;
      const devices = await tx.selectDistinct({ name: routerName, ip: routerIp }).from(configBackupsTable).where(where);
      const matching = (values: string[]) => sql.param([...new Set(values)].filter(value => fold(value).includes(text)));
      // Only a complete number names a record. Part of one would match many.
      const record = /^#?([1-9]\d{0,9})$/.exec(text)?.[1];
      where = and(where, or(
        sql`${routerName} = any(${matching(devices.map(d => d.name))}::text[])`,
        sql`${routerIp} = any(${matching(devices.map(d => d.ip))}::text[])`,
        record && Number(record) <= 2147483647 ? eq(id, Number(record)) : undefined,
      ));
    }
    const items = await tx.select(metaColumns).from(configBackupsTable).where(where)
      .orderBy(desc(configBackupsTable.createdAt), desc(configBackupsTable.id))
      .limit(page.limit).offset(page.offset);
    const [{ value: total }] = await tx.select({ value: count() }).from(configBackupsTable).where(where);
    return { items, total };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
  res.json(result);
});

// POST /backups/run — kick off backups in the background; rows appear as devices finish.
router.post("/backups/run", async (req, res) => {
  requireAuth(req);
  const user = await getCurrentUser(req);
  const parsed = RunBackupsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }
  const routerIds = parsed.data.routerIds ?? [];
  const groupIds = parsed.data.groupIds ?? [];
  const targets = await resolveRouterIds(routerIds, groupIds);
  if (targets.length === 0) {
    res.status(400).json({ error: "No routers targeted — pick at least one router or a non-empty group" });
    return;
  }
  const available = await db.select({ id: routersTable.id }).from(routersTable).where(inArray(routersTable.id, targets));
  if (available.length !== targets.length) {
    res.status(409).json({ error: "A selected device is no longer available. Review your targets." });
    return;
  }
  if(!user){res.sendStatus(401);return;}
  await queueBackups(targets,user.id,(req as any).apiTokenAuth?.tokenId);
  void logAudit(req, "backup.run", {
    resourceType: "backup",
    details: { targeted: targets.length, routerIds, groupIds },
  });

  res.status(202).json({ message: `Backing up ${targets.length} device(s) in the background`, targeted: targets.length });
});

// GET /backups/diff?fromId=&toId= — normalized unified diff between two backups.
router.get("/backups/diff", async (req, res) => {
  requireAuth(req);
  const fromId = parseInt(String(req.query.fromId ?? ""), 10);
  const toId = parseInt(String(req.query.toId ?? ""), 10);
  if (Number.isNaN(fromId) || Number.isNaN(toId)) {
    res.status(400).json({ error: "fromId and toId query parameters are required" });
    return;
  }
  const rows = await db.select().from(configBackupsTable)
    .where(and()) // placeholder to satisfy types; filtered below
    .then(() => Promise.all([
      db.select().from(configBackupsTable).where(eq(configBackupsTable.id, fromId)).limit(1),
      db.select().from(configBackupsTable).where(eq(configBackupsTable.id, toId)).limit(1),
    ]));
  const [[fromRow], [toRow]] = rows;
  if (!fromRow || !toRow) {
    res.status(404).json({ error: "One of the backups was not found" });
    return;
  }
  const fromNorm = normalizeForCompare(fromRow.content);
  const toNorm = normalizeForCompare(toRow.content);
  const result = computeConfigDiff(fromNorm, toNorm, {
    expected: `${fromRow.routerName} @ ${fromRow.createdAt.toISOString()}`,
    actual: `${toRow.routerName} @ ${toRow.createdAt.toISOString()}`,
  });
  res.json({
    fromId,
    toId,
    routerName: fromRow.routerId === toRow.routerId ? fromRow.routerName : null,
    addedLines: result.addedLines,
    removedLines: result.removedLines,
    identical: result.inSync,
    diff: result.diff,
  });
});

// GET /backups/settings — automatic backup schedule.
router.get("/backups/settings", async (req, res) => {
  requireAuth(req);
  res.json(await getBackupSchedule());
});

// PUT /backups/settings — admin: update schedule + retention.
router.put("/backups/settings", async (req, res) => {
  await requireAdminAuth(req);
  const parsed = UpdateBackupSettingsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }
  const { enabled, timeOfDay, retentionPerRouter } = parsed.data;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(timeOfDay)) {
    res.status(400).json({ error: "timeOfDay must be HH:MM (24h)" });
    return;
  }
  const retention = Math.max(1, Math.min(365, retentionPerRouter));
  const value = { enabled, timeOfDay, retentionPerRouter: retention };
  await setSetting(BACKUP_SCHEDULE_KEY, value);
  void logAudit(req, "settings.backup_update", { resourceType: "settings", details: value });
  res.json(value);
});

// GET /backups/:id — full backup including content.
router.get("/backups/:id", async (req, res) => {
  requireAuth(req);
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [row] = await db.select().from(configBackupsTable).where(eq(configBackupsTable.id, id)).limit(1);
  if (!row) {
    res.status(404).json({ error: "Backup not found" });
    return;
  }
  res.json(row);
});

// DELETE /backups/:id — admin.
router.delete("/backups/:id", async (req, res) => {
  await requireAdminAuth(req);
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [row] = await db.delete(configBackupsTable).where(eq(configBackupsTable.id, id))
    .returning({ id: configBackupsTable.id, routerName: configBackupsTable.routerName });
  if (!row) {
    res.status(404).json({ error: "Backup not found" });
    return;
  }
  void logAudit(req, "backup.delete", { resourceType: "backup", resourceId: id, resourceName: row.routerName });
  res.json({ message: "Backup deleted" });
});

export default router;
