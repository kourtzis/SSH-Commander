import { Router, type IRouter, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { eq, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { appSettingsTable as settings, db, usersTable } from "@workspace/db";
import { SaveSidebarPinsBody, type SidebarPage } from "@workspace/api-zod";
import { getCurrentUser, requireAuth } from "../lib/auth.js";
import { access, denied, type Access } from "../lib/governance/access.js";
import { childLogger } from "../lib/logger.js";

const router: IRouter = Router();
const log = childLogger("sidebar-pins");
export const pinsKey = (viewerId: number) => `sidebar.pins:${viewerId}`;

// Validate identifiers, not URLs. Fixed links are not in this contract.
// Scoped identities use the same effective operation sets as /auth/me.
const visibility: Record<SidebarPage, "fleet" | "admin" | "view" | "run"> = {
  devices: "view",
  topology: "view",
  firmware: "view",
  jobs: "run",
  groups: "fleet",
  changes: "fleet",
  scheduler: "fleet",
  snippets: "fleet",
  backups: "fleet",
  drift: "fleet",
  upgrades: "fleet",
  credentials: "admin",
  users: "admin",
  audit: "admin",
  operations: "admin",
  terminals: "admin",
};
function choices(permission: Access) {
  const view = permission.ids("view").length > 0,
    run = permission.ids("run").length > 0;
  return new Set(
    (Object.keys(visibility) as SidebarPage[]).filter((id) => {
      if (permission.user.role === "admin") return true;
      if (!permission.grants) return visibility[id] !== "admin";
      return (visibility[id] === "view" && view) || (visibility[id] === "run" && run);
    }),
  );
}
const body = SaveSidebarPinsBody.strict().refine((value) => new Set(value.pins).size === value.pins.length);
const stored = z.object({ pins: z.array(z.string()).max(5) });
// Authorize the browser session independently of the fleet-wide APIs; this
// is also available to scoped accounts with no other personal list access.
export const personalMenu = (): RequestHandler[] => [
  rateLimit({
    windowMs: 60000,
    limit: 60,
    keyGenerator: async (req) => String((await getCurrentUser(req))?.id ?? "guest"),
  }),
  async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    requireAuth(req);
    if ((req as any).apiTokenAuth) throw denied();
    if (Object.keys(req.query).length) {
      res.status(400).json({ error: "Unexpected menu selection." });
      return;
    }
    next();
  },
];
router
  .route("/sidebar-pins")
  .all(...personalMenu())
  .get(async (req, res) => {
    const user = await getCurrentUser(req);
    if (!user) throw denied();
    try {
      const [row] = await db
        .select({ value: settings.value })
        .from(settings)
        .where(eq(settings.key, pinsKey(user.id)));
      const ids = row ? stored.parse(row.value).pins : [];
      const allowed = ids.length ? choices(await access(user)) : new Set<SidebarPage>();
      const pins = [...new Set(ids)].filter((id) => allowed.has(id as SidebarPage));
      res.json({ viewerId: user.id, pins });
    } catch {
      log.warn("Could not read personal sidebar pins");
      res.status(503).json({ error: "Pinned pages unavailable." });
    }
  })
  .put(async (req, res) => {
    const user = await getCurrentUser(req);
    if (!user) throw denied();
    const parsed = body.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Choose up to five different pages." });
      return;
    }
    if (parsed.data.viewerId !== user.id) throw denied();
    const { pins } = parsed.data;
    try {
      const allowed = choices(await access(user));
      if (pins.some((id) => !allowed.has(id))) {
        res.status(403).json({ error: "Page unavailable." });
        return;
      }
      const saved = await db.transaction(async (tx) => {
        await tx.execute(sql`set local statement_timeout='3s'`);
        const [current] = await tx
          .select({ role: usersTable.role })
          .from(usersTable)
          .where(eq(usersTable.id, user.id))
          .for("share");
        if (current?.role !== user.role) return false;
        const key = pinsKey(user.id);
        if (!pins.length) await tx.delete(settings).where(eq(settings.key, key));
        else
          await tx
            .insert(settings)
            .values({ key, value: { pins } })
            .onConflictDoUpdate({
              target: settings.key,
              set: { value: { pins }, updatedAt: new Date() },
            });
        return true;
      });
      if (!saved) {
        res.status(403).json({ error: "Account changed." });
        return;
      }
      res.json({ viewerId: user.id, pins });
    } catch {
      log.warn("Could not save personal sidebar pins");
      res.status(503).json({ error: "Could not save pinned pages." });
    }
  });
export default router;
