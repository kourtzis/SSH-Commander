// ─── User Management Routes ─────────────────────────────────────────
// Admin-only CRUD for managing application users. All endpoints except
// GET /users/:id require the admin role. Passwords are hashed with bcrypt.

import { Router, type IRouter } from "express";
import bcrypt from "bcryptjs";
import { db, usersTable,accessRules, appSettingsTable } from "@workspace/db";
import { setupKey } from "../lib/first-setup.js";
import { pinsKey } from "./sidebar-pins.js";
import { sectionsKey } from "./sidebar-sections.js";
import { eq, inArray, sql } from "drizzle-orm";
import { CreateUserBody, UpdateUserBody } from "@workspace/api-zod";
import { getCurrentUser, requireAuth, requireAdmin } from "../lib/auth.js";
import { parsePagination } from "../lib/pagination.js";
import { logAudit } from "../lib/audit.js";

const router: IRouter = Router();

// Strip password hash (and TOTP secret material) from user records before
// sending to the client. totpEnabled is exposed so admins can see who has
// 2FA and offer the reset action.
function sanitizeUser(user: typeof usersTable.$inferSelect) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    canTerminal: user.canTerminal,
    totpEnabled: user.totpEnabled ?? false,
    createdAt: user.createdAt,
  };
}

// GET /users — List all users (admin only)
router.get("/users", async (req, res) => {
  requireAuth(req);
  const user = await getCurrentUser(req);
  requireAdmin(user!);
  const page = parsePagination(req);
  if (page) {
    const [items, totalRow] = await Promise.all([
      db.select().from(usersTable).orderBy(usersTable.createdAt).limit(page.limit).offset(page.offset),
      db.select({ n: sql<number>`count(*)::int` }).from(usersTable),
    ]);
    res.json({
      items: items.map(sanitizeUser),
      total: totalRow[0]?.n ?? 0,
      limit: page.limit,
      offset: page.offset,
    });
    return;
  }
  const users = await db.select().from(usersTable).orderBy(usersTable.createdAt);
  res.json(users.map(sanitizeUser));
});

// POST /users — Create a new user (admin only). Password is bcrypt-hashed before storage.
router.post("/users", async (req, res) => {
  requireAuth(req);
  const currentUser = await getCurrentUser(req);
  requireAdmin(currentUser!);

  const parsed = CreateUserBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }

  const { username, email, password, role, canTerminal } = parsed.data as any;
  const passwordHash = await bcrypt.hash(password, 12);

  const newUser = await db.transaction(async tx=>{
    const [created] = await tx.insert(usersTable)
    .values({ username, email, passwordHash, role, canTerminal: Boolean(canTerminal) })
    .returning();
    if(created.role==='operator')await tx.insert(accessRules).values({userId:created.id,grants:[]});
    return created;
  });

  void logAudit(req, "user.create", {
    resourceType: "user",
    resourceId: newUser.id,
    resourceName: newUser.username,
    details: { role: newUser.role },
  });
  res.status(201).json(sanitizeUser(newUser));
});

// GET /users/:id — Get a single user by ID. Admin only — operators can only
// see their own record via /auth/me, not other users.
router.get("/users/:id", async (req, res) => {
  requireAuth(req);
  const currentUser = await getCurrentUser(req);
  requireAdmin(currentUser!);
  const id = parseInt(req.params.id);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid user id" }); return; }
  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, id))
    .limit(1);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  res.json(sanitizeUser(user));
});

// PUT /users/:id — Update user fields (admin only). If password is provided, it's re-hashed.
router.put("/users/:id", async (req, res) => {
  requireAuth(req);
  const currentUser = await getCurrentUser(req);
  requireAdmin(currentUser!);

  const id = parseInt(req.params.id);
  const parsed = UpdateUserBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }

  const { username, email, password, role, canTerminal } = parsed.data as any;
  const updates: Record<string, any> = {};
  if (username !== undefined) updates.username = username;
  if (email !== undefined) updates.email = email;
  if (role !== undefined) updates.role = role;
  if (canTerminal !== undefined) updates.canTerminal = Boolean(canTerminal);
  if (password !== undefined) updates.passwordHash = await bcrypt.hash(password, 12);

  if(id===currentUser.id&&role==='operator'){res.status(409).json({error:'An administrator cannot demote their own account.'});return;}
  const updated=await db.transaction(async tx=>{
    // Serialize demotions and deletion even across two admin sessions.
    await tx.execute(sql`lock table users in share row exclusive mode`);
    const admins=await tx.select({id:usersTable.id}).from(usersTable).where(eq(usersTable.role,'admin'));
    if(!admins.some(u=>u.id===currentUser.id))throw Object.assign(Error('Admin access changed'),{status:403});
    if(role==='operator'&&admins.some(u=>u.id===id))await tx.insert(accessRules).values({userId:id,grants:[]}).onConflictDoUpdate({target:accessRules.userId,set:{grants:[],changedAt:new Date()}});
    const [row]=await tx.update(usersTable)
    .set(updates)
    .where(eq(usersTable.id, id))
    .returning();return row;
  });

  if (!updated) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  void logAudit(req, "user.update", {
    resourceType: "user",
    resourceId: id,
    resourceName: updated.username,
    details: { fields: Object.keys(updates).map((k) => (k === "passwordHash" ? "password" : k)) },
  });
  res.json(sanitizeUser(updated));
});

// DELETE /users/:id — Delete a user (admin only)
router.delete("/users/:id", async (req, res) => {
  requireAuth(req);
  const currentUser = await getCurrentUser(req);
  requireAdmin(currentUser!);

  const id = parseInt(req.params.id);
  if(id===currentUser.id){res.status(409).json({error:'An administrator cannot remove their own account.'});return;}
  const deleted=await db.transaction(async tx=>{
    await tx.execute(sql`lock table users in share row exclusive mode`);
    const [self]=await tx.select({role:usersTable.role}).from(usersTable).where(eq(usersTable.id,currentUser.id));
    if(self?.role!=='admin')throw Object.assign(Error('Admin access changed'),{status:403});
    const [row]=await tx.delete(usersTable).where(eq(usersTable.id,id)).returning({id:usersTable.id,username:usersTable.username});
    if(row) await tx.delete(appSettingsTable).where(inArray(appSettingsTable.key, [setupKey(row.id),pinsKey(row.id),sectionsKey(row.id)]));
    return row;
  });
  if (deleted) {
    void logAudit(req, "user.delete", { resourceType: "user", resourceId: id, resourceName: deleted.username });
  }
  res.json({ message: "User deleted" });
});

// POST /users/:id/reset-totp — Admin escape hatch for a locked-out user
// (lost phone AND lost recovery codes). Clears all 2FA state; the user can
// re-enroll from their Security page after logging in with their password.
router.post("/users/:id/reset-totp", async (req, res) => {
  requireAuth(req);
  const currentUser = await getCurrentUser(req);
  requireAdmin(currentUser!);

  const id = parseInt(req.params.id);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid user id" }); return; }
  const [updated] = await db
    .update(usersTable)
    .set({ totpSecret: null, totpEnabled: false, recoveryCodes: null })
    .where(eq(usersTable.id, id))
    .returning({ id: usersTable.id, username: usersTable.username });
  if (!updated) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  void logAudit(req, "user.reset_totp", { resourceType: "user", resourceId: id, resourceName: updated.username });
  res.json({ message: `Two-factor authentication reset for ${updated.username}` });
});

export default router;
