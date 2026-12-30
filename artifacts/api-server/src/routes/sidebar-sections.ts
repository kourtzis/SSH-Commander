import { Router, type IRouter } from "express";
import { eq, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { appSettingsTable as settings, db, usersTable } from "@workspace/db";
import type { SidebarSectionChanges, SidebarSections } from "@workspace/api-zod";
import { getCurrentUser } from "../lib/auth.js";
import { access, denied } from "../lib/governance/access.js";
import { childLogger } from "../lib/logger.js";
import { personalMenu } from "./sidebar-pins.js";

const router: IRouter = Router();
const log = childLogger("sidebar-sections");
// Separate from the pins record, so neither save can overwrite the other.
export const sectionsKey = (viewerId: number) => `sidebar.sections:${viewerId}`;

const sections = ["fleet", "automation", "maintenance", "administration"] as const;
type Section = (typeof sections)[number];
type Choices = SidebarSections["sections"];

const change = z.boolean().nullable().optional();
const body: z.ZodType<SidebarSectionChanges> = z.strictObject({
  viewerId: z.int().positive().max(2147483647),
  sections: z
    .strictObject({ fleet: change, automation: change, maintenance: change, administration: change })
    .refine((value) => Object.keys(value).length > 0),
});

// Read known sections only. Anything else in the record means "use the default".
function choices(value: unknown, include: readonly Section[] = sections) {
  const saved = Object(Object(value).sections) as Record<string, unknown>;
  const result: Choices = {};
  for (const id of include) if (typeof saved[id] === "boolean") result[id] = saved[id];
  return result;
}

type Viewer = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;
// Accounts with explicit grants have a short menu without sections.
async function permitted(user: Viewer): Promise<readonly Section[]> {
  if (user.role === "admin") return sections;
  return (await access(user)).grants ? [] : sections.filter((id) => id !== "administration");
}

router
  .route("/sidebar-sections")
  .all(...personalMenu())
  .get(async (req, res) => {
    const user = await getCurrentUser(req);
    if (!user) throw denied();
    try {
      const [row] = await db
        .select({ value: settings.value })
        .from(settings)
        .where(eq(settings.key, sectionsKey(user.id)));
      res.json({ viewerId: user.id, sections: row ? choices(row.value, await permitted(user)) : {} });
    } catch {
      log.warn("Could not read personal menu sections");
      res.status(503).json({ error: "Menu sections unavailable." });
    }
  })
  .patch(async (req, res) => {
    const user = await getCurrentUser(req);
    if (!user) throw denied();
    const parsed = body.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Choose which menu sections to change." });
      return;
    }
    if (parsed.data.viewerId !== user.id) throw denied();
    const changes = parsed.data.sections;
    try {
      const allowed = await permitted(user);
      // Clearing a choice is harmless. Only a new choice needs the section.
      if (sections.some((id) => typeof changes[id] === "boolean" && !allowed.includes(id))) {
        res.status(403).json({ error: "Section unavailable." });
        return;
      }
      const saved = await db.transaction(async (tx) => {
        await tx.execute(sql`set local statement_timeout='3s'`);
        // One save at a time for this account: two browsers that change
        // different sections must both keep their choice.
        const [current] = await tx
          .select({ role: usersTable.role })
          .from(usersTable)
          .where(eq(usersTable.id, user.id))
          .for("no key update");
        if (current?.role !== user.role) return null;
        const key = sectionsKey(user.id);
        const [row] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
        const next = choices({ sections: { ...choices(row?.value), ...changes } });
        const value = { sections: next };
        if (!Object.keys(next).length) await tx.delete(settings).where(eq(settings.key, key));
        else
          await tx
            .insert(settings)
            .values({ key, value })
            .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
        return choices(value, allowed);
      });
      if (!saved) {
        res.status(403).json({ error: "Account changed." });
        return;
      }
      res.json({ viewerId: user.id, sections: saved });
    } catch {
      log.warn("Could not save personal menu sections");
      res.status(503).json({ error: "Could not save menu sections." });
    }
  });
export default router;
