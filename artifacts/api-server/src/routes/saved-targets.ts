import { Router, type IRouter } from "express";
import rateLimit from "express-rate-limit";
import { ListUnresolvedTargetsQueryParams } from "@workspace/api-zod";
import { getCurrentUser, requireAdminAuth } from "../lib/auth.js";
import { denied } from "../lib/governance/access.js";
import { childLogger } from "../lib/logger.js";
import { PolicyError } from "../lib/rollout-policy.js";
import { unresolvedTargets } from "../lib/unresolved-targets.js";

const log = childLogger("saved-targets");
const router: IRouter = Router();
const limit = rateLimit({
  windowMs: 60_000,
  limit: 60,
  keyGenerator: async (req) => String((await getCurrentUser(req))?.id ?? "guest"),
  message: { error: "Wait a minute before checking saved targets again." },
});

// Spans every account's jobs and schedules, so it needs an administrator's
// own browser session. Authorize before parsing: a denied caller learns nothing.
router.get("/saved-targets/unresolved", limit, async (req, res): Promise<void> => {
  res.set("Cache-Control", "private, no-store");
  const admin = await requireAdminAuth(req);
  if ((req as { apiTokenAuth?: unknown }).apiTokenAuth) throw denied();
  const parsed = ListUnresolvedTargetsQueryParams.strict().safeParse(req.query);
  if (!parsed.success || (req.query.page !== undefined && !/^[1-9]\d{0,6}$/.test(String(req.query.page)))) {
    res.status(400).json({ error: "Choose a valid view and page." });
    return;
  }
  const { view = "removed", page = 1 } = parsed.data;
  try {
    res.json(await unresolvedTargets(admin.id, view, page));
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    // Database errors can include query parameters. Log only the type.
    log.warn({ type: error instanceof Error ? error.name : "unknown" }, "Saved targets could not be checked");
    res.status(503).json({ error: "Could not check every saved target. Try again." });
  }
});
export default router;
