import { Router, type IRouter, type Request } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { z } from "zod/v4";
import { getCurrentUser, requireAuth, requireAdminAuth } from "../lib/auth.js";
import { logAudit } from "../lib/audit.js";
import { summary, fleetPage, kinds, receipt, snooze, widgets, savePreferences } from "../lib/fleet-insights.js";
import { deviceHealth, setMonitor } from "../lib/health-monitor.js";
import { SetSetupVisibilityBody, SetInboxSnoozeBody } from "@workspace/api-zod";
import { firstSetup, saveSetupVisibility } from "../lib/first-setup.js";
import { childLogger } from "../lib/logger.js";
const router: IRouter = Router();
const days = z.coerce
  .number()
  .int()
  .refine((n) => [7, 14, 30].includes(n));
const offset = z.coerce.number().int().min(0).max(1000000).default(0);
const issueQuery = z.object({ kind: z.enum(kinds), days, offset });
const inboxQuery = z.object({
  kind: z.enum([...kinds, "alerts"]).optional(),
  filter: z.enum(["all", "unread", "acknowledged", "open", "snoozed"]).optional(),
  offset,
});
const preference = z.object({
  days,
  widgets: z
    .array(z.enum(widgets))
    .max(widgets.length)
    .refine((xs) => new Set(xs).size === xs.length),
});
const mark = z.object({
  key: z.string().min(1).max(180),
  action: z.enum(["read", "unread", "acknowledge", "reopen"]),
  viewerId: z.number().int().positive().optional(),
  occurrence: z.string().min(1).max(100).optional(),
});
const monitor = z.object({
  enabled: z.boolean(),
  intervalMinutes: z.union([z.literal(5), z.literal(15), z.literal(30), z.literal(60)]),
});
const id = z.coerce.number().int().min(1).max(2147483647);
async function viewer(req: Request) {
  requireAuth(req);
  const user = await getCurrentUser(req);
  if (!user) throw Object.assign(Error("Sign in required"), { status: 401 });
  return user;
}
router.use(
  "/fleet",
  rateLimit({
    limit: 120,
    windowMs: 60000,
    standardHeaders: true,
    legacyHeaders: false,
    // Share a polling budget across an operator's tabs, not their whole office.
    keyGenerator: async (req) => {
      const user = await getCurrentUser(req);
      return user ? `user:${user.id}` : `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
    },
  }),
  (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  },
);
// Do not expose an administrator's onboarding evidence in normal fleet
// responses or allow automation credentials to change personal preferences.
router
  .route("/fleet/setup")
  .all(async (req, res, next) => {
    await requireAdminAuth(req);
    if ((req as any).apiTokenAuth) {
      res.status(403).json({ error: "Administrator session required." });
      return;
    }
    next();
  })
  .get(async (req, res) => {
    const admin = await viewer(req);
    try {
      const evidence = await firstSetup(admin.id);
      if (!evidence) {
        res.status(403).json({ error: "Administrator session required." });
        return;
      }
      res.json(evidence);
    } catch {
      childLogger("first-setup").warn("Could not verify setup status");
      res.status(503).json({ error: "Setup status unavailable." });
    }
  })
  .put(async (req, res) => {
    const admin = await viewer(req);
    const body = SetSetupVisibilityBody.strict().safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Invalid checklist preference." });
      return;
    }
    if (body.data.viewerId !== admin.id) {
      res.status(403).json({ error: "Administrator session changed." });
      return;
    }
    try {
      if (!(await saveSetupVisibility(admin.id, body.data.visible))) {
        res.status(403).json({ error: "Administrator session required." });
        return;
      }
      res.json(body.data);
    } catch {
      childLogger("first-setup").warn("Could not save setup visibility");
      res.status(503).json({ error: "Checklist preference could not be saved." });
    }
  });
router.get("/fleet/summary", async (req, res) => {
  res.json(await summary(await viewer(req)));
});
router.put("/fleet/preferences", async (req, res) => {
  const actor = await viewer(req),
    p = preference.safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: "Invalid dashboard selection" });
    return;
  }
  await savePreferences(actor, p.data);
  res.json(p.data);
});
router.get("/fleet/issues", async (req, res) => {
  const actor = await viewer(req),
    p = issueQuery.safeParse(req.query);
  if (!p.success) {
    res.status(400).json({ error: "Invalid issue filter" });
    return;
  }
  res.json(await fleetPage(actor, false, p.data));
});
router.get("/fleet/inbox", async (req, res) => {
  const actor = await viewer(req),
    p = inboxQuery.safeParse(req.query);
  if (!p.success) {
    res.status(400).json({ error: "Invalid inbox filter" });
    return;
  }
  res.json(await fleetPage(actor, true, p.data));
});
router.put("/fleet/snooze", async (req, res) => {
  const actor = await viewer(req);
  const p = SetInboxSnoozeBody.strict().safeParse(req.body);
  if (!p.success || Object.keys(req.query).length) {
    res.status(400).json({ error: "Invalid reminder selection." });
    return;
  }
  if ((req as any).apiTokenAuth || p.data.viewerId !== actor.id) {
    res.status(403).json({ error: "Matching browser session required." });
    return;
  }
  try {
    const result = await snooze(actor, p.data);
    if (!result) {
      res.status(404).json({ error: "Notification no longer available for this action." });
      return;
    }
    res.json(result);
  } catch {
    childLogger("inbox").warn("Could not update personal reminder");
    res.status(503).json({ error: "Could not update this reminder." });
  }
});
router.put("/fleet/receipts", async (req, res) => {
  const actor = await viewer(req),
    p = mark.safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: "Invalid notification action" });
    return;
  }
  if (p.data.viewerId !== undefined && p.data.viewerId !== actor.id) {
    res.status(403).json({ error: "Account changed." });
    return;
  }
  if (!(await receipt(actor, p.data))) {
    res.status(404).json({ error: "Notification expired or unavailable" });
    return;
  }
  res.json(p.data);
});
router.get("/fleet/devices/:id", async (req, res) => {
  await viewer(req);
  const p = id.safeParse(req.params.id);
  const data = p.success ? await deviceHealth(p.data) : null;
  if (!data) {
    res.status(404).json({ error: "Device unavailable" });
    return;
  }
  res.json(data);
});
router.put("/fleet/devices/:id", async (req, res) => {
  await requireAdminAuth(req);
  const key = id.safeParse(req.params.id),
    p = monitor.safeParse(req.body);
  if (!key.success || !p.success) {
    res.status(400).json({ error: "Invalid monitoring options" });
    return;
  }
  const device = await deviceHealth(key.data);
  if (!device) {
    res.status(404).json({ error: "Device unavailable" });
    return;
  }
  if (p.data.enabled && !device.supported) {
    res.status(400).json({ error: "Only managed RouterOS devices support these readings" });
    return;
  }
  await setMonitor(key.data, p.data);
  void logAudit(req, "monitor.update", { resourceId: key.data, resourceType: "router", details: p.data });
  res.json(p.data);
});
export default router;
