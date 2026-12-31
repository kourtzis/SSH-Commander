import { Router, type IRouter, type ErrorRequestHandler, type Request } from "express";
import rateLimit from "express-rate-limit";
import {
  SaveRunbookBody,
  PreviewRunbookBody,
  SubmitRunbookBody,
  ControlFleetChangeBody,
  EditTopologyBody,
  GetChangeCalendarResponse,
  CompareRunbooksQueryParams,
  CompareRunbooksResponse,
  ListRunbooksQueryParams,
} from "@workspace/api-zod";
import type { z } from "zod";
import { access, denied } from "../lib/governance/access.js";
import { getCurrentUser } from "../lib/auth.js";
import { logAudit } from "../lib/audit.js";
import { PolicyError } from "../lib/rollout-policy.js";
import { childLogger } from "../lib/logger.js";
import { checkId, previewChange, save } from "../lib/orchestration/plan.js";
import { detail, list, report } from "../lib/orchestration/records.js";
import { changeCalendar } from "../lib/orchestration/calendar.js";
import { compareSaved } from "../lib/orchestration/comparison.js";
import { instruction, submit } from "../lib/orchestration/engine.js";
import { document, topology } from "../lib/orchestration/inventory.js";
const router: IRouter = Router(),
  routes: IRouter = Router();
router.use("/orchestration", routes);
const user = async (req: Request) => {
  const u = await getCurrentUser(req);
  if (!u) throw new PolicyError("Sign in required.", 401);
  return u;
};
const parse = <T>(schema: z.ZodType<T>, input: unknown) => {
  const p = schema.safeParse(input);
  if (!p.success) throw new PolicyError("Check fields and step order.", 400);
  return p.data;
};
routes.use(
  rateLimit({
    limit: 100,
    windowMs: 60000,
    keyGenerator: async (req) => String((await getCurrentUser(req))?.id ?? "anonymous"),
  }),
  async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    await user(req);
    if ((req as any).apiTokenAuth) throw denied();
    if (Number(req.headers["content-length"]) > 50000) throw new PolicyError("Request too large.", 413);
    next();
  },
);
routes.get("/topology", async (req, res) => {
  res.json(await topology(await access(await user(req))));
});
routes.post("/topology", async (req, res) => {
  const x = parse(EditTopologyBody, req.body);
  const result = await document(await access(await user(req)), x);
  await logAudit(req, "topology." + x.action, {
    resourceType: "router",
    resourceId: x.a,
    details: { peer: x.b },
  });
  res.json(result);
});
// Templates and saved backups require the full operator workspace. Delegated
// review is served by the separately scoped governance projection only.
routes.use(async (req, _res, next) => {
  if ((await access(await user(req))).grants) throw denied();
  next();
});
routes.get("/comparison", async (req,res): Promise<void> => {
  const parsed = CompareRunbooksQueryParams.strict().safeParse(req.query);
  if (!parsed.success || !Object.values(req.query).every(v => typeof v === "string" && /^[1-9]\d{0,9}$/.test(v)))
    throw new PolicyError("Choose two valid runbook versions.",400);
  const { from, to } = parsed.data;
  try {
    res.json(CompareRunbooksResponse.parse(await compareSaved((await user(req)).id,from,to)));
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    childLogger("runbook-comparison").warn(
      { type: error instanceof Error ? error.name : "unknown" }, "Comparison unavailable",
    );
    res.status(503).json({error:"Could not compare the selected versions."});
  }
});
routes.get("/calendar", async (req, res): Promise<void> => {
  try {
    res.json(GetChangeCalendarResponse.parse(await changeCalendar(await user(req), req.query)));
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    // Database exceptions may include SQL parameters, including the search text.
    childLogger("change-calendar").error(
      { type: error instanceof Error ? error.name : "unknown" },
      "Calendar read failed",
    );
    res.status(500).json({ error: "Could not load the change calendar. Try again." });
  }
});
routes.get("/", async (req, res) => {
  const { page, focus } = req.query;
  // A repeated search arrives as an array, which the generated parser would join.
  const search = ListRunbooksQueryParams.shape.q.safeParse(req.query.q);
  if (!search.success || Array.isArray(req.query.q))
    throw new PolicyError("Search by a title or change number of up to 100 characters.", 400);
  const q = search.data?.trim();
  if (q && focus !== undefined) throw new PolicyError("Search or open a linked change, not both.", 400);
  res.json(
    await list(
      await user(req),
      checkId(Number(page ?? 1)),
      focus === undefined ? undefined : checkId(Number(focus)),
      q,
    ),
  );
});
routes.post("/books", async (req, res) => {
  const x = parse(SaveRunbookBody, req.body);
  const r = await save((await user(req)).id, x);
  await logAudit(req, "runbook.save", {
    resourceType: "runbook",
    resourceId: r.id,
    details: { version: r.version },
  });
  res.json(r);
});
routes.post("/preview", async (req, res) => {
  res.json(await previewChange((await user(req)).id, parse(PreviewRunbookBody, req.body)));
});
routes.post("/submit", async (req, res) => {
  res.json(await submit(await user(req), parse(SubmitRunbookBody, req.body)));
});
routes.get("/changes/:id", async (req, res) => {
  res.json(await detail(await user(req), checkId(+req.params.id)));
});
routes.post("/changes/:id", async (req, res) => {
  res.json(
    await instruction(await user(req), checkId(+req.params.id), parse(ControlFleetChangeBody, req.body)),
  );
});
routes.get("/changes/:id/report", async (req, res) => {
  const id = checkId(+req.params.id);
  const data = report(await detail(await user(req), id));
  await logAudit(req, "change.export", {
    resourceType: "change",
    resourceName: `Change #${id}`,
    resourceId: id,
  });
  res.attachment(`change-${id}.json`).json(data);
});
routes.use(((err, _req, res, next) => {
  if (err instanceof PolicyError) res.status(err.status).json({ error: err.message });
  else next(err);
}) as ErrorRequestHandler);
export default router;
