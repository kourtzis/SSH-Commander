// ─── Golden config + drift routes ───────────────────────────────────
// A golden config is the intended baseline for every router in a group.
// Checks compare each member's LATEST successful backup against the
// baseline (both sides normalized + ignore patterns applied) — no SSH
// happens here; operators run backups first if they want fresh data.

import { Router, type IRouter, type Request, type ErrorRequestHandler } from "express";
import { z } from "zod/v4";
import rateLimit from "express-rate-limit";
import { db, goldenConfigsTable, driftResultsTable, routerGroupsTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import {
  PreviewBaselineResponse,
  GetBaselineHistoryResponse,
  CompareBaselinesResponse,
  GetBaselineEvidenceResponse,
  ListGoldenConfigsResponse,
  ListGoldenConfigsResponseItem,
  CheckGoldenConfigResponse,
  GetGoldenConfigResultsResponse,
} from "@workspace/api-zod";
import { getCurrentUser, requireAdminAuth } from "../lib/auth.js";
import {
  compareRevisions,
  evidence,
  history,
  propose,
  publicResult,
  retire,
} from "../lib/baseline-history.js";
import { createInput, editInput, previewInput, queryId, retireInput } from "../lib/baseline-comparison.js";
import { PolicyError } from "../lib/rollout-policy.js";
import { childLogger } from "../lib/logger.js";
import { resolveRouterIds } from "../lib/resolve-routers.js";
import { runDriftCheckForGolden } from "../lib/drift-check.js";
import { logAudit } from "../lib/audit.js";

const router: IRouter = Router();

const admin = async (req: Request) => {
  const user = await requireAdminAuth(req);
  if ((req as any).apiTokenAuth || !req.session?.userId)
    throw new PolicyError("Administrator session required.", 403);
  return user;
};
const read = <T>(schema: z.ZodType<T>, value: unknown) => {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new PolicyError(
      "Invalid selection, revision, configuration, rules or reason. Do not paste credentials in a reason.",
      400,
    );
  return parsed.data;
};
const page = queryId.pipe(z.number().max(1_000_000)).optional();
router.use(
  "/golden-configs",
  async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!(await getCurrentUser(req))) throw new PolicyError("Sign in required.", 401);
    next();
  },
  rateLimit({
    windowMs: 60000,
    limit: 80,
    keyGenerator: async (req) => String((await getCurrentUser(req))?.id),
  }),
);

router.post("/golden-configs/preview", async (req, res) => {
  const actor = await admin(req);
  const input = read(previewInput, req.body);
  res.json(
    PreviewBaselineResponse.parse(
      (await propose("baselineId" in input ? input.baselineId : undefined, input, actor, false)).preview,
    ),
  );
});
router.get("/golden-configs/history", async (req, res) => {
  await admin(req);
  const q = read(z.strictObject({ baselineId: queryId.optional(), page }), req.query);
  res.json(GetBaselineHistoryResponse.parse(await history(q.baselineId, q.page ?? 1)));
});
router.get("/golden-configs/comparison", async (req, res) => {
  await admin(req);
  const q = read(z.strictObject({ baselineId: queryId, from: queryId, to: queryId }), req.query);
  res.json(CompareBaselinesResponse.parse(await compareRevisions(q.baselineId, q.from, q.to)));
});
router.get("/golden-configs/evidence", async (req, res) => {
  await admin(req);
  const q = read(
    z.strictObject({
      baselineId: queryId,
      revision: z.union([queryId, z.literal("0").transform(() => 0)]),
      page,
    }),
    req.query,
  );
  res.json(GetBaselineEvidenceResponse.parse(await evidence(q.baselineId, q.revision, q.page ?? 1)));
});

async function goldenWithStats(golden: typeof goldenConfigsTable.$inferSelect, groupName: string) {
  const memberIds = await resolveRouterIds([], [golden.groupId]);
  const results = await db
    .select({
      inSync: driftResultsTable.inSync,
      checkedAt: driftResultsTable.checkedAt,
      routerId: driftResultsTable.routerId,
    })
    .from(driftResultsTable)
    .where(
      and(
        eq(driftResultsTable.goldenConfigId, golden.id),
        eq(driftResultsTable.baselineRevision, golden.revision),
      ),
    );
  const members = new Set(memberIds);
  const current = results.filter((r) => members.has(r.routerId));
  const drifted = current.filter((r) => !r.inSync).length;
  const lastCheckedAt = current.reduce<Date | null>(
    (acc, r) => (acc === null || r.checkedAt > acc ? r.checkedAt : acc),
    null,
  );
  return {
    id: golden.id,
    name: golden.name,
    groupId: golden.groupId,
    revision: golden.revision,
    createdAt: golden.createdAt,
    updatedAt: golden.updatedAt,
    ruleCount: golden.ignorePatterns.length,
    inSyncCount: current.length - drifted,
    groupName,
    routerCount: memberIds.length,
    driftedCount: drifted,
    lastCheckedAt,
  };
}

// GET /golden-configs — list with drift summaries.
router.get("/golden-configs", async (req, res) => {
  const rows = await db
    .select({ golden: goldenConfigsTable, groupName: routerGroupsTable.name })
    .from(goldenConfigsTable)
    .innerJoin(routerGroupsTable, eq(goldenConfigsTable.groupId, routerGroupsTable.id))
    .orderBy(goldenConfigsTable.name);
  const out = await Promise.all(rows.map((r) => goldenWithStats(r.golden, r.groupName)));
  res.json(ListGoldenConfigsResponse.parse(out));
});

// POST /golden-configs — admin.
router.post("/golden-configs", async (req, res) => {
  const user = await admin(req);
  const { row, groupName } = await propose(undefined, read(createInput, req.body), user, true);
  res.status(201).json(ListGoldenConfigsResponseItem.parse(await goldenWithStats(row!, groupName!)));
});

// PUT /golden-configs/:id — admin.
router.put("/golden-configs/:id", async (req, res) => {
  const user = await admin(req);
  const { row, groupName } = await propose(
    read(queryId, req.params.id),
    read(editInput, req.body),
    user,
    true,
  );
  res.json(ListGoldenConfigsResponseItem.parse(await goldenWithStats(row!, groupName!)));
});

// Retire the live projection only after its history and evidence are safe.
router.delete("/golden-configs/:id", async (req, res) => {
  const user = await admin(req);
  const input = read(retireInput, req.body);
  await retire(read(queryId, req.params.id), input.expectedRevision, user, input.reason);
  res.json({ message: "Golden config retired" });
});

// POST /golden-configs/:id/check — compare members' latest backups to the baseline.
router.post("/golden-configs/:id/check", async (req, res) => {
  const id = read(queryId, req.params.id);
  const [golden] = await db.select().from(goldenConfigsTable).where(eq(goldenConfigsTable.id, id)).limit(1);
  if (!golden) {
    res.status(404).json({ error: "Golden config not found" });
    return;
  }
  const summary = await runDriftCheckForGolden(golden);
  void logAudit(req, "golden.check", {
    resourceType: "golden_config",
    resourceId: id,
    resourceName: golden.name,
    details: {
      revision: golden.revision,
      checked: summary.checked,
      drifted: summary.drifted,
      skipped: summary.skipped,
    },
  });
  res.json(CheckGoldenConfigResponse.parse({ ...summary, results: summary.results.map(publicResult) }));
});

// GET /golden-configs/:id/results — latest verdicts (drifted first).
router.get("/golden-configs/:id/results", async (req, res) => {
  const id = read(queryId, req.params.id);
  const rows = await db
    .select()
    .from(driftResultsTable)
    .where(eq(driftResultsTable.goldenConfigId, id))
    .orderBy(driftResultsTable.inSync, driftResultsTable.routerName);
  res.json(GetGoldenConfigResultsResponse.parse(rows.map(publicResult)));
});

// Driver and validation errors can include the body or a full SQL statement.
const handleError: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof PolicyError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err?.status === 403 || err?.status === 401) {
    res.status(err.status).json({ error: "Not permitted." });
    return;
  }
  if ([err?.cause?.code, err?.code].some((code) => ["23505", "55P03", "40P01"].includes(code))) {
    res.status(409).json({ error: "Baseline or target changed. Refresh and preview again." });
    return;
  }
  childLogger("golden").error("Baseline request failed");
  res.status(503).json({ error: "Baseline request unavailable. Refresh to verify the current revision." });
};
router.use("/golden-configs", handleError);

export default router;
