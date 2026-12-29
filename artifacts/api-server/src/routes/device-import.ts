import { Router, type IRouter, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { sql } from "drizzle-orm";
import { db, routersTable as devices, encryptSecret, auditLogTable } from "@workspace/db";
import { ImportRoutersResponse } from "@workspace/api-zod";
import { getCurrentUser, requireAdminAuth } from "../lib/auth.js";
import { parseImport, compareImport } from "../lib/device-import.js";
import { childLogger } from "../lib/logger.js";

const log = childLogger("device-import");
const router: IRouter = Router();
const limit = rateLimit({
  limit: 20,
  windowMs: 60_000,
  keyGenerator: async (req) => String((await getCurrentUser(req))?.id ?? "guest"),
  message: { error: "Wait a minute before comparing more devices." },
});
function handle(commit: boolean): RequestHandler {
  return async (req, res) => {
    const actor = await requireAdminAuth(req);
    res.set("Cache-Control", "private, no-store");
    const rows = req.is("application/json") && parseImport(req.body, commit);
    if (!rows) {
      res.status(400).json({ error: "Provide 1–10,000 rows with distinct, valid source row numbers." });
      return;
    }
    try {
      const report = await db.transaction(
        async (tx) => {
          await tx.execute(sql`set local statement_timeout = '8s'`);
          if (commit) {
            // Serialize inventory writers before the fresh READ COMMITTED
            // comparison. Normal readers continue. No migration of old duplicates.
            await tx.execute(sql`set local lock_timeout = '4s'`);
            await tx.execute(sql`lock table routers in share row exclusive mode`);
          }
          const inventory = await tx
            .select({ name: devices.name, ipAddress: devices.ipAddress, sshPort: devices.sshPort })
            .from(devices);
          const eligible = compareImport(rows, inventory);
          if (commit) {
            for (let start = 0; start < eligible.length; start += 250) {
              const batch = eligible.slice(start, start + 250);
              const inserted = await tx
                .insert(devices)
                .values(
                  batch.map(({ device }) => ({
                    ...device,
                    sshPassword: encryptSecret(device.sshPassword),
                  })),
                )
                .onConflictDoNothing()
                .returning({ name: devices.name });
              const created = new Set(inserted.map((d) => d.name));
              for (const { device, result } of batch) {
                if (created.has(device.name)) result.status = "created";
                else {
                  result.status = "error";
                  result.error = "Inventory conflict. Review this row again.";
                }
              }
            }
          }
          const results = rows.map((r) => r.result);
          const totals = {
            total: rows.length,
            created: results.filter((r) => r.status === "created").length,
            failed: results.filter((r) => r.status === "invalid" || r.status === "error").length,
            skipped: results.filter((r) => ["existing", "duplicate", "name_conflict"].includes(r.status))
              .length,
          };
          if (commit)
            await tx.insert(auditLogTable).values({
              action: "router.import",
              userId: actor.id,
              username: actor.username,
              ip: req.ip,
              resourceType: "router",
              details: totals,
            });
          return ImportRoutersResponse.parse({ ...totals, results });
        },
        { isolationLevel: "read committed", accessMode: commit ? "read write" : "read only" },
      );
      res.json(report);
    } catch {
      // Drizzle errors can contain the entire parameter list. Do not log
      // them or send them to the generic error middleware.
      log.warn({ commit, rowCount: rows.length }, "Device import unavailable");
      res
        .status(503)
        .json({
          error: commit
            ? "Could not confirm import. Compare the file again."
            : "Could not compare the file. Try again.",
        });
    }
  };
}
router.post("/routers/import-preview", limit, handle(false));
router.post("/routers/import", limit, handle(true));
export default router;
