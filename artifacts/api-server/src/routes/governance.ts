import { Router, type IRouter, type Request } from "express";
import { and, desc, eq, isNull } from "drizzle-orm";
import rateLimit from "express-rate-limit";
import { z } from "zod/v4";
import { db, accessRules, compliancePolicies as policies } from "@workspace/db";
import { getCurrentUser, requireAdminAuth } from "../lib/auth.js";
import {
  access,
  denied,
  grantsSchema,
  previewAccess,
  rules,
  settingsSchema,
  positive,
} from "../lib/governance/access.js";
import { setSetting } from "../lib/app-settings.js";
import { logAudit } from "../lib/audit.js";
import { inbox, decide, inspect } from "../lib/governance/reviews.js";
import { activePolicy, checkPolicy, definition, evaluate, results } from "../lib/governance/compliance.js";
import { PolicyError } from "../lib/rollout-policy.js";
import { GetMyNextActionsQueryParams, GetMyNextActionsResponse, GetDeviceAccessReviewResponse } from "@workspace/api-zod";
import { deviceAccessReview } from "../lib/governance/device-access.js";
import { childLogger } from "../lib/logger.js";
import { myNextActions } from "../lib/governance/next-actions.js";
import { GetExceptionDeadlinesResponse } from "@workspace/api-zod";
import { exceptionDeadlines, exceptionFilters } from "../lib/governance/exception-deadlines.js";
const router: IRouter = Router();
const parse = <T>(schema: z.ZodType<T>, body: unknown) => {
  const r = schema.safeParse(body);
  if (!r.success) throw new PolicyError("Check the form fields and try again.", 400);
  return r.data;
};
const signed = async (req: Request) => {
  const u = await getCurrentUser(req);
  if (!u) throw new PolicyError("Sign in required.", 401);
  return u;
};
router.use(
  "/governance",
  rateLimit({
    limit: 100,
    windowMs: 60000,
    keyGenerator: async (req) => String((await getCurrentUser(req))?.id ?? "guest"),
  }),
  async (req, res, next) => {
    await signed(req);
    res.set("Cache-Control", "private, no-store");
    // Human decisions and permission changes require a browser session.
    if ((req as any).apiTokenAuth && req.method !== "GET") throw denied();
    next();
  },
);
router.get("/governance", async (req, res) => {
  const user = await signed(req),
    a = await access(user);
  const [reviews, settings, findings] = await Promise.all([inbox(a), rules(), results(a)]);
  const definitions =
    user.role === "admin" ? await db.select().from(policies).orderBy(desc(policies.id)) : [];
  res.json({ reviews, settings, findings, policies: definitions });
});
router.get("/governance/actions", async (req, res): Promise<void> => {
  if ((req as any).apiTokenAuth) throw denied();
  const parsed = GetMyNextActionsQueryParams.strict().safeParse(req.query);
  if (
    !parsed.success ||
    (req.query.page !== undefined &&
      (typeof req.query.page !== "string" || !/^[1-9]\d{0,9}$/.test(req.query.page)))
  ) {
    throw new PolicyError("Invalid action page.", 400);
  }
  try {
    const data = await myNextActions(await access(await signed(req)), parsed.data.page ?? 1);
    res.json(GetMyNextActionsResponse.parse(data));
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    childLogger("next-actions").error(
      { type: error instanceof Error ? error.name : "unknown" },
      "Action summary failed",
    );
    res.status(500).json({ error: "Could not load your next actions. Try again." });
  }
});
// A read-only route: do not invoke the inbox expiry sweep or checkPolicy.
router.get("/governance/exceptions", async (req, res) => {
  if ((req as any).apiTokenAuth || !req.session?.userId) throw denied();
  const admin = await requireAdminAuth(req);
  const parsed = exceptionFilters.safeParse(req.query);
  if (!parsed.success) throw new PolicyError("Check the selected policy, dates and time zone.", 400);
  try {
    const result = await exceptionDeadlines(admin.id, parsed.data);
    res.json(GetExceptionDeadlinesResponse.parse(result));
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    childLogger("exception-deadlines").warn("Could not verify the complete deadline list");
    res.status(503).json({error:"Could not verify the exception list. Check policy and group limits or retry."});
  }
});
router.get("/governance/history", async (req, res) => {
  res.json(await results(await access(await signed(req)), true));
});
router.get("/governance/reviews/:id", async (req, res) => {
  res.json(await inspect(await access(await signed(req)), parse(positive, Number(req.params.id))));
});
router.post("/governance/decision", async (req, res) => {
  const p = parse(
    z
      .strictObject({
        id: positive,
        action: z.enum(["approve", "reject", "withdraw", "release"]),
        reason: z.string().trim().max(500),
      })
      .refine((x) => !["approve", "reject"].includes(x.action) || x.reason.length >= 3),
    req.body,
  );
  res.json(await decide(await signed(req), p.id, p.action, p.reason));
});
router.put("/governance/settings", async (req, res) => {
  await requireAdminAuth(req);
  const p = parse(settingsSchema, req.body);
  await setSetting("review_requirements", p);
  await logAudit(req, "review.settings", { details: p });
  res.json(p);
});
const reviewId = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(positive);
const accessFilters = z.strictObject({
  deviceId: reviewId,
  page: reviewId.default(1),
  q: z.string().max(100).regex(/^[^\p{Cc}]*$/u).trim().default(""),
});
// Authorize before parsing or looking up the device, so a denied caller
// cannot distinguish missing devices, account names or empty result sets.
router.get("/governance/device-access", async (req, res) => {
  if ((req as any).apiTokenAuth) throw denied();
  const viewer = await requireAdminAuth(req);
  const { deviceId, q, page } = parse(accessFilters, req.query);
  try {
    const report = await deviceAccessReview(viewer.id, deviceId, q, page);
    res.json(GetDeviceAccessReviewResponse.parse(report));
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    childLogger("device-access").warn("Could not verify a complete access review");
    res.status(503).json({ error: "Access review unavailable. Narrow your search or try again." });
  }
});
router.post("/governance/access", async (req, res) => {
  await requireAdminAuth(req);
  const { userId, grants, save } = parse(
    z.strictObject({ userId: positive, grants: grantsSchema.nullable().optional(), save: z.boolean() }),
    req.body,
  );
  const preview = await previewAccess(userId, grants);
  if (save) {
    if (!grants) throw new PolicyError("Use an empty grant list to revoke all fleet access.", 400);
    await db
      .insert(accessRules)
      .values({ userId, grants })
      .onConflictDoUpdate({ target: accessRules.userId, set: { grants, changedAt: new Date() } });
    await logAudit(req, "access.changed", { resourceType: "user", resourceId: userId, details: { grants } });
  }
  res.json(preview);
});
router.post("/governance/policies", async (req, res) => {
  const u = await requireAdminAuth(req);
  const p = parse(
    z.strictObject({
      action: z.enum(["preview", "save", "retire", "check"]),
      id: positive.optional(),
      revision: positive.optional(),
      definition: definition.optional(),
    }),
    req.body,
  );
  if (p.action === "preview") {
    res.json(await evaluate(parse(definition, p.definition), true));
    return;
  }
  if (p.action === "check") {
    res.json(await checkPolicy(await activePolicy(parse(positive, p.id)), u));
    return;
  }
  const retiring = p.action === "retire";
  if (retiring && !p.id) throw new PolicyError("Select a policy.", 400);
  if (!retiring) await evaluate(parse(definition, p.definition), true);
  const [policy] = p.id
    ? await db
        .update(policies)
        .set(
          retiring
            ? { retiredAt: new Date() }
            : {
                definition: p.definition,
                revision: parse(positive, p.revision) + 1,
                author: u.id,
                updatedAt: new Date(),
              },
        )
        .where(
          and(
            eq(policies.id, p.id),
            eq(policies.revision, parse(positive, p.revision)),
            isNull(policies.retiredAt),
          ),
        )
        .returning()
    : await db.insert(policies).values({ author: u.id, definition: p.definition }).returning();
  if (!policy) throw new PolicyError("Policy changed. Refresh before editing.");
  await logAudit(req, retiring ? "policy.retired" : p.id ? "policy.edited" : "policy.created", {
    resourceType: "policy",
    resourceId: policy.id,
    details: { revision: policy.revision },
  });
  res.json(retiring ? [] : await checkPolicy(policy, u));
});
export default router;
