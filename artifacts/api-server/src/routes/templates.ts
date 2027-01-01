import { Router, type Request, type ErrorRequestHandler, type IRouter } from "express";
import rateLimit from "express-rate-limit";
import { and, eq, isNull } from "drizzle-orm";
import { db, jobTemplatesTable as table } from "@workspace/db";
import {
  SaveJobTemplateBody,
  PreviewTemplateRunBody,
  StartTemplateRunBody,
  ControlRolloutBody,
  GetTemplateImpactQueryParams,
  GetTemplateImpactResponse,
} from "@workspace/api-zod";
import { getCurrentUser, requireAuth } from "../lib/auth.js";
import { logAudit } from "../lib/audit.js";
import { denied, grantList } from "../lib/governance/access.js";
import { childLogger } from "../lib/logger.js";
import { templateImpact } from "../lib/orchestration/template-impact.js";
import { PolicyError, validateDefinition } from "../lib/rollout-policy.js";
import { command } from "../lib/rollouts.js";
import { launch, preview } from "../lib/template-launch.js";

const router: IRouter = Router();
router.use(
  ["/job-templates", "/jobs/:id/rollout"],
  rateLimit({ windowMs: 60000, limit: 90, standardHeaders: true, legacyHeaders: false }),
);
async function user(req: Request) {
  requireAuth(req);
  const actor = await getCurrentUser(req);
  if (!actor) throw new PolicyError("Sign in required.", 401);
  return actor;
}
function id(raw: unknown) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new PolicyError("Invalid ID.", 400);
  return n;
}
const active = (owner: number) => and(eq(table.createdBy, owner), isNull(table.retiredAt));
router.get("/job-templates", async (req, res) => {
  const actor = await user(req);
  res.json(
    await db
      .select({ id: table.id, revision: table.revision, definition: table.definition })
      .from(table)
      .where(active(actor.id))
      .orderBy(table.id),
  );
});
// Runbooks need a full browser session, so this read does too, even though
// tokens can list templates. It never blocks or performs a save or retirement.
router.get("/job-templates/impact", async (req, res): Promise<void> => {
  res.set("Cache-Control", "private, no-store");
  const actor = await user(req);
  if ((req as any).apiTokenAuth || (await grantList(actor))) throw denied();
  const parsed = GetTemplateImpactQueryParams.strict().safeParse(req.query);
  if (
    !parsed.success ||
    !Object.values(req.query).every((v) => typeof v === "string" && /^[1-9]\d{0,9}$/.test(v))
  )
    throw new PolicyError("Choose a valid template revision and page.", 400);
  const { templateId, revision, page } = parsed.data;
  try {
    res.json(GetTemplateImpactResponse.parse(await templateImpact(actor.id, templateId, revision, page)));
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    // Database errors can include query parameters. Log only the type.
    childLogger("template-impact").warn(
      { type: error instanceof Error ? error.name : "unknown" },
      "Template impact unavailable",
    );
    res.status(503).json({ error: "Could not check which runbooks use this template." });
  }
});
router.post("/job-templates", async (req, res) => {
  const actor = await user(req),
    parsed = SaveJobTemplateBody.safeParse(req.body);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    throw new PolicyError(
      issue.code === "invalid_type" && issue.expected === "int"
        ? "Use whole numbers within the allowed range."
        : `Check ${issue.path.join(" → ")}: ${issue.message}`,
      400,
    );
  }
  const { id: key, definition, revision } = parsed.data;
  validateDefinition(definition);
  const [row] = key
    ? await db
        .update(table)
        .set({ definition, revision: id(revision) + 1 })
        .where(and(active(actor.id), eq(table.id, id(key)), eq(table.revision, id(revision))))
        .returning()
    : await db.insert(table).values({ createdBy: actor.id, definition }).returning();
  if (!row) throw new PolicyError("Template unavailable or changed. Reload to see its latest revision.");
  void logAudit(req, key ? "template.edit" : "template.create", {
    resourceType: "template",
    resourceId: row.id,
    details: { revision: row.revision },
  });
  res.json({ id: row.id, definition, revision: row.revision });
});
router.delete("/job-templates/:id", async (req, res) => {
  const actor = await user(req),
    key = id(req.params.id);
  const [row] = await db
    .update(table)
    .set({ retiredAt: new Date() })
    .where(and(active(actor.id), eq(table.id, key)))
    .returning();
  if (!row) throw new PolicyError("Template unavailable.", 404);
  void logAudit(req, "template.retire", { resourceType: "template", resourceId: key });
  res.json({ id: key });
});
router.post("/job-templates/:id/preview", async (req, res) => {
  const actor = await user(req),
    input = PreviewTemplateRunBody.safeParse(req.body);
  if (!input.success) throw new PolicyError("Check inputs and revision.", 400);
  res.json((await preview(id(req.params.id), actor.id, input.data)).review);
});
router.post("/job-templates/:id/start", rateLimit({ windowMs: 60000, limit: 12 }), async (req, res) => {
  const actor = await user(req),
    input = StartTemplateRunBody.safeParse(req.body);
  if (!input.success) throw new PolicyError("Review inputs and scheduling options.", 400);
  const receipt = await launch(id(req.params.id), actor.id, input.data,(req as any).apiTokenAuth?.tokenId);
  void logAudit(req, receipt.scheduleId ? "template.schedule" : "template.start", {
    resourceType: "job",
    resourceId: receipt.id,
    details: { templateId: id(req.params.id), revision: input.data.revision },
  });
  res.json(receipt);
});
router.post("/jobs/:id/rollout", async (req, res) => {
  const actor = await user(req),
    key = id(req.params.id),
    input = ControlRolloutBody.safeParse(req.body);
  if (!input.success) throw new PolicyError("Invalid rollout action.", 400);
  await command(key, actor, input.data);
  void logAudit(req, `rollout.${input.data.action}`, {
    resourceType: "job",
    resourceId: key,
    details: { batch: input.data.batch },
  });
  res.json({ id: key });
});
router.use(((err, _req, res, next) => {
  if (err instanceof PolicyError) res.status(err.status).json({ error: err.message });
  else next(err);
}) as ErrorRequestHandler);
export default router;
