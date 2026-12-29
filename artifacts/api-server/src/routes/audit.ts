// ─── Audit log routes (admin-only) ──────────────────────────────────

import { Router, type IRouter, type ErrorRequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { PreviewAuditExportResponse } from "@workspace/api-zod";
import { auditLogTable } from "@workspace/db";
import { count, isNotNull } from "drizzle-orm";
import { requireAdminAuth } from "../lib/auth.js";
import { parsePagination } from "../lib/pagination.js";
import { auditQuery, auditSelection, auditDownload, auditOrder, auditWhere } from "../lib/audit-selection.js";
import { readAudit, previewAudit, exportAudit } from "../lib/audit-export.js";
import { childLogger } from "../lib/logger.js";

const router: IRouter = Router();
const log = childLogger("audit-log");
const perAdmin = (limit: number) =>
  rateLimit({
    limit,
    windowMs: 60_000,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: async (req) => String((await requireAdminAuth(req)).id),
    message: { error: "Wait a minute before trying again." },
  });
router.use(
  "/audit",
  async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    await requireAdminAuth(req);
    next();
  },
  perAdmin(120),
);

// GET /audit — filterable, paged.
router.get("/audit", async (req, res) => {
  const parsed = auditQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the filters and time window." });
    return;
  }
  const page = parsePagination(req) ?? { limit: 50, offset: 0 };
  const where = auditWhere(parsed.data, parsed.data.cutoff);
  res.json(
    await readAudit(async (tx) => {
      const items = await tx
        .select()
        .from(auditLogTable)
        .where(where)
        .orderBy(...auditOrder)
        .limit(page.limit)
        .offset(page.offset);
      const [{ value: total }] = await tx.select({ value: count() }).from(auditLogTable).where(where);
      return { items, total };
    }),
  );
});

// GET /audit/actions — distinct action names for the filter dropdown.
for (const [path, column] of [
  ["actions", auditLogTable.action],
  ["resources", auditLogTable.resourceType],
] as const) {
  router.get(`/audit/${path}`, async (_req, res) => {
    const rows = await readAudit((tx) =>
      tx.selectDistinct({ value: column }).from(auditLogTable).where(isNotNull(column)).orderBy(column),
    );
    res.json(rows.map((r) => r.value).filter(Boolean));
  });
}

router.use("/audit/export", (req, res, next) => {
  if (!req.session?.userId || (req as any).apiTokenAuth) {
    res.status(403).json({ error: "Sign in as an administrator." });
    return;
  }
  if (!req.is("application/json") || Object.keys(req.query).length) {
    res.status(400).json({ error: "Send only the JSON selection." });
    return;
  }
  next();
});
router.post("/audit/export/preview", perAdmin(12), async (req, res) => {
  const filters = auditSelection.safeParse(req.body);
  if (!filters.success) {
    res.status(400).json({ error: "Check the filters and both time boundaries." });
    return;
  }
  const admin = await requireAdminAuth(req);
  res.json(PreviewAuditExportResponse.parse(await previewAudit(admin.id, filters.data)));
});
router.post("/audit/export", perAdmin(5), async (req, res) => {
  const selection = auditDownload.safeParse(req.body);
  if (!selection.success) {
    res.status(400).json({ error: "Check the selection and preview again." });
    return;
  }
  const admin = await requireAdminAuth(req);
  const result = await exportAudit(admin.id, selection.data);
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res
    .attachment("ssh-commander-audit.csv")
    .set({
      "Content-Type": "text/csv; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    })
    .send(result.csv);
});

// Query failures can include bound search text; never forward or log them.
const auditError: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.status === 401 || err.status === 403) {
    res.status(err.status).json({ error: "Administrator access required." });
    return;
  }
  log.warn({ operation: req.method, route: req.route?.path }, "Audit request failed");
  res.status(503).json({ error: "Audit log unavailable. Please try again." });
};
router.use("/audit", auditError);
export default router;
