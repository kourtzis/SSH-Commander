import {PolicyError} from "../lib/rollout-policy.js";
import {holdJob,canDispatch} from "../lib/governance/reviews.js";
// ─── Batch Job Routes ───────────────────────────────────────────────
// Create, monitor, rerun, and cancel batch SSH jobs. A job runs a script
// across multiple routers (resolved from direct IDs + group hierarchy).
// Supports two execution modes:
//   - Auto-confirm (default): runs in background, auto-answers y/n prompts
//   - Interactive: opens parallel SSH sessions with SSE live streaming,
//     pauses at prompts for user input via the /respond endpoint

import { Router, type IRouter } from "express";
import { logAudit } from "../lib/audit.js";
import {
  db,
  batchJobsTable,
  jobTasksTable,
  routersTable,
  routerGroupsTable,
  groupRoutersTable,
  groupSubgroupsTable,
  schedulesTable,
} from "@workspace/db";
import { eq, and, inArray, sql } from "drizzle-orm";
import { getCurrentUser, requireAuth } from "../lib/auth.js";
import type { Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { CreateJobBody, GetRetryPreviewParams, GetRetryPreviewResponse, RetryJobSubsetBody, RetryJobSubsetParams } from "@workspace/api-zod";
import { childLogger } from "../lib/logger.js";
import { previewRetry, createRetry, retryHistory, RetryConflict } from "../lib/job-retries.js";
import type { User } from "@workspace/db";
import { executeSSH, applyTagSubstitution } from "../lib/ssh.js";
import { resolveEffectiveCreds } from "../lib/effective-creds.js";
import { interactiveSessions, type LiveEvent } from "../lib/interactive-session.js";
import { stuckPrompts, type ParkedEvent } from "../lib/stuck-prompts.js";
import { parsePagination } from "../lib/pagination.js";
import { resolveRouterIds, buildExcelLookup, findExcelRow, runConcurrent } from "../lib/resolve-routers.js";
import { emitAlert } from "../lib/alerts.js";

// Authorization helper for /jobs/:id-style endpoints. Admins can access any
// job; non-admin (operator) accounts can only access jobs they created.
// Without this, a signed-in operator could read or mutate another operator's
// job by guessing/iterating ids: the per-job endpoints (GET /jobs/:id,
// /jobs/:id/live, /jobs/:id/export, PUT, DELETE, /rerun, /cancel,
// /respond, parked-task input/abort) would otherwise only check that the
// caller is logged in. Returns the resolved user and the row's createdBy
// so callers don't need to re-fetch.
async function requireJobAccess(req: Request, jobId: number): Promise<{ user: User; createdBy: number | null }> {
  requireAuth(req);
  const user = await getCurrentUser(req);
  if (!user) {
    const err: any = new Error("Unauthorized");
    err.status = 401;
    throw err;
  }
  if (Number.isNaN(jobId)) {
    const err: any = new Error("Invalid job id");
    err.status = 400;
    throw err;
  }
  const [job] = await db
    .select({ createdBy: batchJobsTable.createdBy })
    .from(batchJobsTable)
    .where(eq(batchJobsTable.id, jobId))
    .limit(1);
  if (!job) {
    const err: any = new Error("Job not found");
    err.status = 404;
    throw err;
  }
  if (user.role !== "admin" && job.createdBy !== user.id) {
    // Use 404 instead of 403 to avoid leaking job-id existence to operators.
    const err: any = new Error("Job not found");
    err.status = 404;
    throw err;
  }
  return { user, createdBy: job.createdBy };
}

// Same idea for endpoints scoped to a (jobId, taskId) pair.
async function requireTaskAccess(req: Request, jobId: number, taskId: number): Promise<{ user: User }> {
  const { user } = await requireJobAccess(req, jobId);
  if (Number.isNaN(taskId)) {
    const err: any = new Error("Invalid task id");
    err.status = 400;
    throw err;
  }
  const [task] = await db
    .select({ id: jobTasksTable.id })
    .from(jobTasksTable)
    .where(and(eq(jobTasksTable.id, taskId), eq(jobTasksTable.jobId, jobId)))
    .limit(1);
  if (!task) {
    const err: any = new Error("Task not found");
    err.status = 404;
    throw err;
  }
  return { user };
}

const router: IRouter = Router();


// POST /jobs/resolve-count — Preview how many routers a job would target
// (used by the UI to show "X routers will be affected" before creating the job)
router.post("/jobs/resolve-count", async (req, res) => {
  requireAuth(req);
  const { targetRouterIds, targetGroupIds } = req.body ?? {};
  const allRouterIds = await resolveRouterIds(
    targetRouterIds ?? [],
    targetGroupIds ?? []
  );
  res.json({ count: allRouterIds.length });
});

// GET /jobs — List jobs (most recent last).
// Scope: admins see every job; non-admin (operator) accounts only see jobs
// they themselves created. This prevents one operator from peeking at
// another operator's batch output (which can include device names,
// router IPs, and command output that may contain sensitive config).
router.get("/jobs", async (req, res) => {
  requireAuth(req);
  const user = await getCurrentUser(req);
  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const isAdmin = user.role === "admin";
  const page = parsePagination(req);
  const where = isAdmin ? undefined : eq(batchJobsTable.createdBy, user.id);
  const orderCol = sql`${batchJobsTable.createdAt} DESC`;
  if (page) {
    // Paginated mode (opt-in via ?limit=). Single-row count uses the same
    // WHERE so admins/operators see consistent totals matching the rows
    // returned. Drizzle has no native COUNT(*) helper here so we use the
    // SQL builder directly.
    const baseSelect = db.select().from(batchJobsTable);
    const baseCount = db.select({ n: sql<number>`count(*)::int` }).from(batchJobsTable);
    const [items, totalRow] = await Promise.all([
      where
        ? baseSelect.where(where).orderBy(orderCol).limit(page.limit).offset(page.offset)
        : baseSelect.orderBy(orderCol).limit(page.limit).offset(page.offset),
      where ? baseCount.where(where) : baseCount,
    ]);
    res.json({
      items: items.map((j) => ({ ...j, completedAt: j.completedAt ?? null })),
      total: totalRow[0]?.n ?? 0,
      limit: page.limit,
      offset: page.offset,
    });
    return;
  }
  // Backward-compat: no `limit` param → return raw array as before.
  // Ordering matches the paginated branch (newest first) so the response
  // shape is the only thing that differs between the two modes.
  const baseQuery = db.select().from(batchJobsTable);
  const jobs = where
    ? await baseQuery.where(where).orderBy(orderCol)
    : await baseQuery.orderBy(orderCol);
  res.json(
    jobs.map((j) => ({
      ...j,
      completedAt: j.completedAt ?? null,
    }))
  );
});

// ─── SSE: live parked-task feed ───────────────────────────────────
// Replaces the every-3s `useQuery` poll on jobs/detail.tsx and the
// sidebar "X parked" badge. Operators see a parked prompt the moment
// the SSH side parks it instead of up to 3s later, and we no longer
// burn one HTTP round-trip per polling client per 3s.
//
// Scope: admins see all parked tasks; operators see only tasks whose
// jobs they own. Filter is enforced at emit time so a slow-network
// operator can't see another operator's data even briefly.
router.get("/tasks/parked/stream", async (req, res) => {
  requireAuth(req);
  const user = await getCurrentUser(req);
  if (!user) { res.status(401).end(); return; }
  const isAdmin = user.role === "admin";
  const userId = user.id; // hoisted — TS narrowing doesn't reach into the closure below

  // Cache job→ownership lookups so we don't hit Postgres on every
  // emitted event during a busy run.
  const ownsCache = new Map<number, boolean>();
  async function operatorOwnsJob(jobId: number): Promise<boolean> {
    if (isAdmin) return true;
    const cached = ownsCache.get(jobId);
    if (cached !== undefined) return cached;
    const [j] = await db
      .select({ createdBy: batchJobsTable.createdBy })
      .from(batchJobsTable)
      .where(eq(batchJobsTable.id, jobId))
      .limit(1);
    const owns = !!j && j.createdBy === userId;
    ownsCache.set(jobId, owns);
    return owns;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders?.();

  // Initial snapshot — filter to the caller's scope.
  const snapshot = stuckPrompts.list();
  const visible = [];
  for (const t of snapshot) {
    if (await operatorOwnsJob(t.jobId)) visible.push(t);
  }
  res.write(`data: ${JSON.stringify({ type: "snapshot", tasks: visible })}\n\n`);

  // Heartbeat so proxies / browsers don't time out an idle long-lived
  // connection. SSE comments (lines starting with `:`) are ignored by
  // the client but reset proxy idle timers.
  const heartbeat = setInterval(() => {
    try { res.write(`: ping\n\n`); } catch {}
  }, 25_000);

  const onChange = async (evt: ParkedEvent) => {
    try {
      if (!(await operatorOwnsJob(evt.task.jobId))) return;
      res.write(`data: ${JSON.stringify(evt)}\n\n`);
    } catch {}
  };
  stuckPrompts.on("change", onChange);

  req.on("close", () => {
    clearInterval(heartbeat);
    stuckPrompts.off("change", onChange);
    try { res.end(); } catch {}
  });
});

// POST /jobs — Create and execute a new batch job.
// If mode="schedule", creates a template job (status="scheduled") for the scheduler.
// Otherwise, resolves routers, creates tasks, and starts execution immediately.
router.post("/jobs", async (req, res) => {
  requireAuth(req);
  const user = await getCurrentUser(req);
  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const parsed = CreateJobBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }

  const { name, scriptCode, targetRouterIds, targetGroupIds, excelData, mode, autoConfirm, timeoutSeconds, retryCount, retryBackoffSeconds } = parsed.data;

  // Resolve all target routers from direct IDs + group membership
  const allRouterIds = await resolveRouterIds(
    targetRouterIds ?? [],
    targetGroupIds ?? []
  );

  if (allRouterIds.length === 0) {
    res.status(400).json({ error: "No routers targeted" });
    return;
  }

  // Schedule mode: save as a template without executing
  if (mode === "schedule") {
    const [job] = await db
      .insert(batchJobsTable)
      .values({
        name,
        scriptCode,
        status: "scheduled",
        targetRouterIds: targetRouterIds ?? [],
        targetGroupIds: targetGroupIds ?? [],
        excelData: excelData as any,
        autoConfirm: autoConfirm ?? true,
        timeoutSeconds: timeoutSeconds ?? 30,
        retryCount: retryCount ?? 0,
        retryBackoffSeconds: retryBackoffSeconds ?? 5,
        totalTasks: 0,
        completedTasks: 0,
        failedTasks: 0,
        createdBy: user.id,
      })
      .returning();

    void logAudit(req, "job.create", { resourceType: "job", resourceId: job.id, resourceName: name, details: { mode: "schedule" } });
    res.status(201).json({
      ...job,
      completedAt: null,
    });
    return;
  }

  // Fetch full router details and preserve the resolved ordering
  const routersUnordered = await db
    .select()
    .from(routersTable)
    .where(inArray(routersTable.id, allRouterIds));

  const routerMap = new Map(routersUnordered.map(r => [r.id, r]));
  const routers = allRouterIds.map(id => routerMap.get(id)!).filter(Boolean);

  if (routers.length !== allRouterIds.length) {
    res.status(409).json({ error: "A selected device is no longer available. Review your targets." });
    return;
  }
  // Wrap the three writes (parent job insert, per-router task inserts,
  // status flip to "running") in a transaction so a partial failure
  // can't leave behind a job row with no tasks (which would deadlock the
  // UI: "0/0 tasks", never completes) or tasks with no parent.
  const { job, insertedTasks } = await db.transaction(async (tx) => {
    const [job] = await tx
      .insert(batchJobsTable)
      .values({
        name,
        scriptCode,
        status: "pending",
        targetRouterIds: targetRouterIds ?? [],
        targetGroupIds: targetGroupIds ?? [],
        excelData: excelData as any,
        autoConfirm: autoConfirm ?? true,
        timeoutSeconds: timeoutSeconds ?? 30,
        retryCount: retryCount ?? 0,
        retryBackoffSeconds: retryBackoffSeconds ?? 5,
        totalTasks: routers.length,
        completedTasks: 0,
        failedTasks: 0,
        createdBy: user.id,
      })
      .returning();

    const tasks = routers.map((r) => ({
      jobId: job.id,
      routerId: r.id,
      routerName: r.name,
      routerIp: r.ipAddress,
      status: "pending" as const,
    }));

    const insertedTasks = await tx.insert(jobTasksTable).values(tasks).returning();

    await tx
      .update(batchJobsTable)
      .set({ status: "running" })
      .where(eq(batchJobsTable.id, job.id));

    return { job, insertedTasks };
  });

  const reviewId=await holdJob(job.id,{tokenId:(req as any).apiTokenAuth?.tokenId});
  if(reviewId){res.status(202).json({...job,status:'pending',reviewId});return;}
  // Choose execution mode based on autoConfirm setting
  const useInteractive = !(autoConfirm ?? true);

  if (useInteractive) {
    // Interactive mode: parallel SSH sessions with live SSE streaming
    interactiveSessions.startInteractiveJob(
      job.id,
      // Pass enablePassword + credentialProfileId so startInteractiveJob can
      // resolve effective credentials (profile + jump host) per device.
      routers.map(r => ({ id: r.id, name: r.name, ipAddress: r.ipAddress, sshPort: r.sshPort, sshUsername: r.sshUsername, sshPassword: r.sshPassword, sshHostKeyFingerprint: r.sshHostKeyFingerprint, enablePassword: r.enablePassword, credentialProfileId: r.credentialProfileId })),
      scriptCode,
      excelData as Record<string, string>[] | undefined,
      false,
      insertedTasks.map(t => ({ id: t.id, routerId: t.routerId })),
      timeoutSeconds ?? 120
    );
  } else {
    // Auto-confirm mode: sequential background execution
    runJobInBackground(job.id, routers, scriptCode, excelData as Record<string, string>[] | undefined, autoConfirm ?? true, insertedTasks.map(t => t.id), { timeoutSeconds: timeoutSeconds ?? 30, retryCount: retryCount ?? 0, retryBackoffSeconds: retryBackoffSeconds ?? 5 })
      .catch((err) => {
        console.error(`[Job ${job.id}] Background execution failed:`, err);
        db.update(batchJobsTable)
          .set({ status: "failed", completedAt: new Date() })
          .where(eq(batchJobsTable.id, job.id))
          .catch(() => {});
      });
  }

  void logAudit(req, "job.create", { resourceType: "job", resourceId: job.id, resourceName: name, details: { targets: routers.length } });
  res.status(201).json({
    ...job,
    status: "running",
    completedAt: null,
  });
});

// ─── Background Job Runner ──────────────────────────────────────────
// Executes SSH commands concurrently (up to 10 at a time) across all routers.
// Updates task status and job counters after each router completes.
export async function runJobInBackground(
  jobId: number,
  routers: (typeof routersTable.$inferSelect)[],
  scriptCode: string,
  excelData?: Record<string, string>[],
  autoConfirm: boolean = true,
  taskIds?: number[],
  reliability: { timeoutSeconds: number; retryCount: number; retryBackoffSeconds: number } = { timeoutSeconds: 30, retryCount: 0, retryBackoffSeconds: 5 },
  savedScripts?: ReadonlyMap<number, string>,
  managed = false,
) {
  let completedCount = 0;
  let failedCount = 0;
  let cancelled = false;

  const excelLookup = buildExcelLookup(excelData);

  const taskIdByRouterId = new Map<number, number>();
  if (taskIds) {
    for (let i = 0; i < routers.length && i < taskIds.length; i++) {
      taskIdByRouterId.set(routers[i].id, taskIds[i]);
    }
  }

  await runConcurrent(routers, async (r, i) => {
    if (cancelled) return;

    let taskId = taskIdByRouterId.get(r.id);
    if (!taskId) {
      const [task] = await db
        .select({ id: jobTasksTable.id })
        .from(jobTasksTable)
        .where(and(eq(jobTasksTable.jobId, jobId), eq(jobTasksTable.routerId, r.id)))
        .limit(1);
      if (!task) return;
      taskId = task.id;
    }

    if (i % 20 === 0) {
      const [currentJob] = await db
        .select({ status: batchJobsTable.status })
        .from(batchJobsTable)
        .where(eq(batchJobsTable.id, jobId))
        .limit(1);
      if (currentJob?.status === "cancelled") {
        cancelled = true;
        return;
      }
    }

    const row = findExcelRow(r, excelLookup, i, excelData);
    const finalScript = savedScripts?.get(r.id) ?? applyTagSubstitution(scriptCode, row);

    await db
      .update(jobTasksTable)
      .set({ status: "running", startedAt: new Date(), resolvedScript: finalScript })
      .where(eq(jobTasksTable.id, taskId));

    // Resolve effective creds (credential profile + bastion) so that
    // devices managed via profiles aren't run with whatever empty inline
    // values happen to be on the router row.
    const creds = await resolveEffectiveCreds(r);
    if (!creds.password) {
      const noPassLog = [
        `[${new Date().toISOString()}] SSH session initiated`,
        `[${new Date().toISOString()}] Target: ${creds.username || r.sshUsername}@${r.ipAddress}:${r.sshPort}`,
        `[${new Date().toISOString()}] ERROR: No SSH password configured (check the credential profile or set an inline password)`,
        `[${new Date().toISOString()}] Session aborted`,
      ].join("\n");
      await db
        .update(jobTasksTable)
        .set({
          status: "failed",
          errorMessage: "No SSH password configured (check the credential profile or set an inline password)",
          connectionLog: noPassLog,
          completedAt: new Date(),
        })
        .where(eq(jobTasksTable.id, taskId));
      failedCount++;
    } else {
      const result = await executeSSH(
        r.ipAddress,
        r.sshPort,
        creds.username,
        creds.password,
        finalScript,
        {
          authorize: () => canDispatch(jobId,r.id),
          timeoutMs: reliability.timeoutSeconds * 1000,
          autoConfirm,
          enablePassword: creds.enablePassword,
          jumpHost: creds.jumpHost,
          useLegacyAlgorithms: creds.useLegacyAlgorithms,
          retryCount: reliability.retryCount,
          retryBackoffSeconds: reliability.retryBackoffSeconds,
          hostKeyTrust: { routerId: r.id, expectedFingerprint: r.sshHostKeyFingerprint ?? null },
          // Mirror scheduler.ts wiring — see comment there. Only auto-confirm
          // runs park; the interactive (autoConfirm=false) path uses the
          // separate interactive-session.ts flow.
          taskContext: autoConfirm
            ? { taskId: taskId!, jobId, routerId: r.id, routerName: r.name, routerIp: r.ipAddress }
            : undefined,
          onPark: async ({ taskId: tid, promptText }) => {
            await db.update(jobTasksTable).set({
              status: "waiting_input",
              promptText,
            }).where(eq(jobTasksTable.id, tid));
          },
        },
      );

      await db
        .update(jobTasksTable)
        .set({
          status: result.success ? "success" : "failed",
          output: result.output || null,
          errorMessage: result.errorMessage || null,
          connectionLog: result.connectionLog,
          attemptCount: result.attemptCount,
          unreachable: result.unreachable ?? false,
          completedAt: new Date(),
        })
        .where(eq(jobTasksTable.id, taskId));

      if (result.success) {
        completedCount++;
      } else {
        failedCount++;
      }
    }

    if (!managed) await db
      .update(batchJobsTable)
      .set({ completedTasks: completedCount, failedTasks: failedCount })
      .where(eq(batchJobsTable.id, jobId));
  }, 20);

  if (managed) return; // Rollout coordinator owns cumulative results and notifications.
  const finalStatus =
    failedCount === routers.length
      ? "failed"
      : completedCount + failedCount === routers.length
      ? "completed"
      : "failed";

  await db
    .update(batchJobsTable)
    .set({
      status: finalStatus as any,
      completedTasks: completedCount,
      failedTasks: failedCount,
      completedAt: new Date(),
    })
    .where(eq(batchJobsTable.id, jobId));

  // Alert hooks — partial failures still alert (failedCount > 0):
  // operators pushing fleet-wide changes care about ANY failed device.
  try {
    const [jobRow] = await db
      .select({ name: batchJobsTable.name })
      .from(batchJobsTable)
      .where(eq(batchJobsTable.id, jobId))
      .limit(1);
    const jobName = jobRow?.name ?? `#${jobId}`;
    if (failedCount > 0) {
      void emitAlert("job_failed", {
        subject: `Job finished with failures: ${jobName}`,
        message: `Job #${jobId} ("${jobName}"): ${completedCount} succeeded, ${failedCount} failed of ${routers.length} device(s).`,
        entityKey: `job:${jobId}`,
      });
    } else if (!cancelled) {
      void emitAlert("job_completed", {
        subject: `Job completed: ${jobName}`,
        message: `Job #${jobId} ("${jobName}") completed on all ${routers.length} device(s).`,
        entityKey: `job:${jobId}`,
      });
    }
  } catch {
    // alerts must never break job finalization
  }
}

// GET /jobs/:id — Get job details including all tasks.
//
// Performance: this endpoint is polled every 2 seconds while a job is running,
// so we deliberately strip the two heavyweight per-task fields (`output` and
// `connectionLog` — each can be megabytes) and the original `excelData`
// import blob from the response. The detail page lazy-fetches the full task
// payload via GET /jobs/:jobId/tasks/:taskId when the user expands a row.
//
// Internal consumers that DO need the full output (export endpoint, rerun)
// query `jobTasksTable` directly and aren't affected.
router.get("/jobs/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  const { user } = await requireJobAccess(req, id);

  const [job] = await db
    .select()
    .from(batchJobsTable)
    .where(eq(batchJobsTable.id, id))
    .limit(1);
  if (!job) {
    res.status(404).json({ error: "Job not found" });
    return;
  }

  const tasks = await db
    .select({
      id: jobTasksTable.id,
      jobId: jobTasksTable.jobId,
      routerId: jobTasksTable.routerId,
      routerName: jobTasksTable.routerName,
      routerIp: jobTasksTable.routerIp,
      status: jobTasksTable.status,
      unreachable: jobTasksTable.unreachable,
      errorMessage: jobTasksTable.errorMessage,
      resolvedScript: jobTasksTable.resolvedScript,
      promptText: jobTasksTable.promptText,
      attemptCount: jobTasksTable.attemptCount,
      startedAt: jobTasksTable.startedAt,
      completedAt: jobTasksTable.completedAt,
    })
    .from(jobTasksTable)
    .where(eq(jobTasksTable.jobId, id))
    .orderBy(jobTasksTable.id);

  // Strip excelData from job — the client never needs it after creation.
  const { excelData: _excelData, ...jobLite } = job as any;

  res.json({
    ...jobLite,
    ...await retryHistory(id, user),
    completedAt: job.completedAt ?? null,
    tasks: tasks.map((t) => ({
      ...t,
      // Provide null placeholders for the stripped fields so the client
      // schema (Task) still matches the response shape; the detail page
      // fetches real values lazily via /jobs/:jobId/tasks/:taskId.
      output: null as string | null,
      connectionLog: null as string | null,
      errorMessage: t.errorMessage ?? null,
      resolvedScript: t.resolvedScript ?? null,
      promptText: t.promptText ?? null,
      startedAt: t.startedAt ?? null,
      completedAt: t.completedAt ?? null,
    })),
  });
});

// GET /jobs/:jobId/tasks/:taskId — Fetch a single task's full payload
// (output + connectionLog) on demand. Used by the detail page when the
// user expands a task row in lite mode.
router.get("/jobs/:jobId/tasks/:taskId", async (req, res) => {
  const jobId = parseInt(req.params.jobId);
  const taskId = parseInt(req.params.taskId);
  await requireTaskAccess(req, jobId, taskId);
  const [task] = await db
    .select()
    .from(jobTasksTable)
    .where(and(eq(jobTasksTable.jobId, jobId), eq(jobTasksTable.id, taskId)))
    .limit(1);
  if (!task) { res.status(404).json({ error: "Task not found" }); return; }
  res.json(task);
});

// ─── SSE Live Stream ────────────────────────────────────────────────
// GET /jobs/:id/live — Server-Sent Events endpoint for real-time job updates.
// Subscribes to the interactive session's event emitter and streams
// task_status, task_output, input_required, and job_complete events.
router.get("/jobs/:id/live", async (req, res) => {
  const id = parseInt(req.params.id);
  await requireJobAccess(req, id);

  // Set up SSE headers
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",  // Disable nginx buffering for real-time streaming
  });

  res.write(":\n\n");  // SSE comment — keeps the connection alive

  const emitter = interactiveSessions.getJobEmitter(id);

  if (!emitter) {
    // No active session — check if the job already finished and send final status
    const [job] = await db
      .select()
      .from(batchJobsTable)
      .where(eq(batchJobsTable.id, id))
      .limit(1);
    if (job && (job.status === "completed" || job.status === "failed" || job.status === "cancelled")) {
      res.write(`data: ${JSON.stringify({ type: "job_complete", taskId: 0, jobStatus: job.status, completedTasks: job.completedTasks, failedTasks: job.failedTasks, totalTasks: job.totalTasks })}\n\n`);
    }
    res.end();
    return;
  }

  // Send current waiting-for-input prompts (in case the user reconnects mid-job)
  const waiting = interactiveSessions.getWaitingTasks(id);
  for (const w of waiting) {
    res.write(`data: ${JSON.stringify({ type: "input_required", taskId: w.taskId, routerId: w.routerId, routerName: w.routerName, routerIp: w.routerIp, promptText: w.promptText, promptType: w.promptType, status: "waiting_input" })}\n\n`);
  }

  // Subscribe to live events from the interactive session
  const handler = (event: LiveEvent) => {
    try {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    } catch {}
  };

  emitter.on("event", handler);

  // Keepalive: send a comment every 15s to prevent proxy/browser timeouts
  const heartbeat = setInterval(() => {
    try { res.write(":\n\n"); } catch {}
  }, 15000);

  // Cleanup on client disconnect
  req.on("close", () => {
    emitter.off("event", handler);
    clearInterval(heartbeat);
  });
});

// POST /jobs/:id/respond — Forward user input to waiting interactive SSH sessions.
// Used when a prompt is detected and the UI collects the user's response.
router.post("/jobs/:id/respond", async (req, res) => {
  const id = parseInt(req.params.id);
  await requireJobAccess(req, id);
  const { taskIds, input } = req.body ?? {};

  // Validate: taskIds must be an array of integers, input must be a string
  if (!Array.isArray(taskIds) || !taskIds.every((t: any) => Number.isInteger(t)) || typeof input !== "string") {
    res.status(400).json({ error: "taskIds (array of integers) and input (string) are required" });
    return;
  }

  // Limit input length to prevent abuse
  if (input.length > 4096) {
    res.status(400).json({ error: "Input too long (max 4096 characters)" });
    return;
  }

  const result = await interactiveSessions.sendInput(id, taskIds, input);
  res.json(result);
});

// PUT /jobs/:id — Edit a scheduled (template) job. Only jobs with status="scheduled" can be edited.
router.put("/jobs/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  await requireJobAccess(req, id);
  const [job] = await db
    .select()
    .from(batchJobsTable)
    .where(eq(batchJobsTable.id, id))
    .limit(1);
  if (!job) {
    res.status(404).json({ error: "Job not found" });
    return;
  }
  if (job.rollout || job.status !== "scheduled") {
    res.status(400).json({ error: "Only scheduled jobs can be edited" });
    return;
  }
  const parsed = CreateJobBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }
  const { name, scriptCode, targetRouterIds, targetGroupIds, excelData, autoConfirm, timeoutSeconds, retryCount, retryBackoffSeconds } = parsed.data;
  const [updated] = await db
    .update(batchJobsTable)
    .set({
      name,
      scriptCode,
      targetRouterIds: targetRouterIds ?? [],
      targetGroupIds: targetGroupIds ?? [],
      excelData: excelData as any,
      autoConfirm: autoConfirm ?? job.autoConfirm,
      timeoutSeconds: timeoutSeconds ?? job.timeoutSeconds,
      retryCount: retryCount ?? job.retryCount,
      retryBackoffSeconds: retryBackoffSeconds ?? job.retryBackoffSeconds,
    })
    .where(eq(batchJobsTable.id, id))
    .returning();
  void logAudit(req, "job.update", { resourceType: "job", resourceId: id, resourceName: updated.name });
  res.json({ ...updated, completedAt: updated.completedAt ?? null });
});

// DELETE /jobs/:id — Delete a job, its tasks, and any schedules referencing it
// Cascading the schedule cleanup prevents orphan schedules pointing at a
// non-existent job. The response includes deletedSchedules so the UI can show
// a confirmation toast.
router.delete("/jobs/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  await requireJobAccess(req, id);
  const [job] = await db
    .select()
    .from(batchJobsTable)
    .where(eq(batchJobsTable.id, id))
    .limit(1);
  if (!job) {
    res.status(404).json({ error: "Job not found" });
    return;
  }
  if (job.rollout && job.status === "running") { res.status(409).json({ error: "Cancel the rollout first" }); return; }
  // Cascade: remove any schedules + tasks atomically with the parent
  // job so a partial failure can't leave orphan child rows pointing at
  // a deleted job_id (UI would show empty rows; scheduler tick would
  // explode trying to clone a missing template).
  const removedSchedules = await db.transaction(async (tx) => {
    const removed = await tx
      .delete(schedulesTable)
      .where(eq(schedulesTable.jobId, id))
      .returning({ id: schedulesTable.id });
    await tx.delete(jobTasksTable).where(eq(jobTasksTable.jobId, id));
    await tx.delete(batchJobsTable).where(eq(batchJobsTable.id, id));
    return removed;
  });
  void logAudit(req, "job.delete", { resourceType: "job", resourceId: id, resourceName: job.name, details: { deletedSchedules: removedSchedules.length } });
  res.json({ message: "Job deleted", deletedSchedules: removedSchedules.length });
});

// Selective retries are intentionally separate from /rerun (which expands groups).
const retryLimiter = rateLimit({
  windowMs: 60_000, limit: 40, standardHeaders: true, legacyHeaders: false,
  message: { error: "Too many retry requests. Wait a minute and try again." },
});
const retryLog = childLogger("job-retry");
function retryError(res: Response, error: unknown, jobId: number) {
  if (error instanceof PolicyError) {
    res.status(error.status).json({ error: error.message });
  } else if (error instanceof RetryConflict) {
    res.status(409).json({ error: error.message });
  } else {
    retryLog.error({ jobId }, "Retry request failed");
    res.status(500).json({ error: "Unable to process this retry. Check job history before trying again." });
  }
}

router.get("/jobs/:id/retry-preview", retryLimiter, async (req, res): Promise<void> => {
  const params = GetRetryPreviewParams.safeParse(req.params);
  if (!params.success || !Number.isInteger(params.data.id)) {
    res.status(400).json({ error: "Invalid job ID" }); return;
  }
  const { id } = params.data;
  const { user } = await requireJobAccess(req, id);
  try {
    res.set("Cache-Control", "no-store");
    res.json(GetRetryPreviewResponse.parse(await previewRetry(id, user)));
  } catch (error) { retryError(res, error, id); }
});

router.post("/jobs/:id/retry", retryLimiter, async (req, res): Promise<void> => {
  const params = RetryJobSubsetParams.safeParse(req.params);
  const input = RetryJobSubsetBody.strict().safeParse(req.body);
  if (!input.success || !params.success || !Number.isInteger(params.data.id)) {
    res.status(400).json({ error: "Invalid retry request" }); return;
  }
  const { id } = params.data;
  const { user } = await requireJobAccess(req, id);
  try {
    const { job, targets, inserted, scripts } = await createRetry(id, user, input.data, req.ip);
    const reviewId=await holdJob(job.id,{sourceId:id,tokenId:(req as any).apiTokenAuth?.tokenId});
    if(reviewId){res.status(202).json({jobId:job.id,retryOfId:id,count:targets.length,reviewId});return;}
    const taskIds = new Map(inserted.map(t => [t.routerId, t.id]));
    const run = job.autoConfirm
      ? runJobInBackground(job.id, targets, job.scriptCode, undefined, true, targets.map(r => taskIds.get(r.id)!), job, scripts)
      : interactiveSessions.startInteractiveJob(job.id, targets, job.scriptCode, undefined, false, inserted, job.timeoutSeconds, scripts);
    void run.catch(async () => {
      retryLog.error({ jobId: job.id }, "Retry worker interrupted");
      await db.update(batchJobsTable).set({ status: "failed", completedAt: new Date() })
        .where(and(eq(batchJobsTable.id, job.id), eq(batchJobsTable.status, "running")));
    }).catch(() => retryLog.error({ jobId: job.id }, "Could not record interrupted retry"));
    res.status(201).json({ jobId: job.id, retryOfId: id, count: targets.length });
  } catch (error) { retryError(res, error, id); }
});

// POST /jobs/:id/rerun — Clone a completed/failed job and re-execute it.
// Creates a new job with fresh tasks using the same script, targets, and Excel data.
router.post("/jobs/:id/rerun", async (req, res) => {
  const id = parseInt(req.params.id);
  const { user } = await requireJobAccess(req, id);

  const [sourceJob] = await db
    .select()
    .from(batchJobsTable)
    .where(eq(batchJobsTable.id, id))
    .limit(1);

  if (!sourceJob) {
    res.status(404).json({ error: "Job not found" });
    return;
  }

  if (sourceJob.rollout) { res.status(409).json({error:"Review a new run from Job Templates"}); return; }
  // Re-resolve routers (group membership may have changed since the original run)
  const allRouterIds = await resolveRouterIds(
    sourceJob.targetRouterIds ?? [],
    sourceJob.targetGroupIds ?? []
  );

  if (allRouterIds.length === 0) {
    res.status(400).json({ error: "No routers targeted" });
    return;
  }

  const routersUnordered = await db
    .select()
    .from(routersTable)
    .where(inArray(routersTable.id, allRouterIds));

  const routerMap = new Map(routersUnordered.map(r => [r.id, r]));
  const routers = allRouterIds.map(id => routerMap.get(id)!).filter(Boolean);

  // Create the cloned job
  const [newJob] = await db
    .insert(batchJobsTable)
    .values({
      name: sourceJob.name,
      scriptCode: sourceJob.scriptCode,
      status: "pending",
      targetRouterIds: sourceJob.targetRouterIds ?? [],
      targetGroupIds: sourceJob.targetGroupIds ?? [],
      excelData: sourceJob.excelData as any,
      autoConfirm: sourceJob.autoConfirm,
      timeoutSeconds: sourceJob.timeoutSeconds,
      retryCount: sourceJob.retryCount,
      retryBackoffSeconds: sourceJob.retryBackoffSeconds,
      totalTasks: routers.length,
      completedTasks: 0,
      failedTasks: 0,
      createdBy: user.id,
    })
    .returning();

  const tasks = routers.map((r) => ({
    jobId: newJob.id,
    routerId: r.id,
    routerName: r.name,
    routerIp: r.ipAddress,
    status: "pending" as const,
  }));

  const insertedTasks = await db.insert(jobTasksTable).values(tasks).returning();

  await db
    .update(batchJobsTable)
    .set({ status: "running" })
    .where(eq(batchJobsTable.id, newJob.id));

  const reviewId=await holdJob(newJob.id,{sourceId:id,tokenId:(req as any).apiTokenAuth?.tokenId});
  if(reviewId){res.status(202).json({...newJob,status:'pending',reviewId});return;}
  // Use the same execution mode as the original job
  const useInteractive = !sourceJob.autoConfirm;

  if (useInteractive) {
    interactiveSessions.startInteractiveJob(
      newJob.id,
      routers.map(r => ({ id: r.id, name: r.name, ipAddress: r.ipAddress, sshPort: r.sshPort, sshUsername: r.sshUsername, sshPassword: r.sshPassword, sshHostKeyFingerprint: r.sshHostKeyFingerprint, enablePassword: r.enablePassword, credentialProfileId: r.credentialProfileId })),
      sourceJob.scriptCode,
      sourceJob.excelData as Record<string, string>[] | undefined,
      false,
      insertedTasks.map(t => ({ id: t.id, routerId: t.routerId })),
      sourceJob.timeoutSeconds ?? 120
    );
  } else {
    runJobInBackground(newJob.id, routers, sourceJob.scriptCode, sourceJob.excelData as Record<string, string>[] | undefined, sourceJob.autoConfirm, insertedTasks.map(t => t.id), { timeoutSeconds: sourceJob.timeoutSeconds, retryCount: sourceJob.retryCount, retryBackoffSeconds: sourceJob.retryBackoffSeconds })
      .catch((err) => {
        console.error(`[Job ${newJob.id}] Background execution failed:`, err);
        db.update(batchJobsTable)
          .set({ status: "failed", completedAt: new Date() })
          .where(eq(batchJobsTable.id, newJob.id))
          .catch(() => {});
      });
  }

  void logAudit(req, "job.rerun", { resourceType: "job", resourceId: newJob.id, resourceName: newJob.name, details: { sourceJobId: id } });
  res.status(201).json({
    ...newJob,
    status: "running",
    completedAt: null,
  });
});

// POST /jobs/:id/cancel — Cancel a running or interactive job.
// Cleans up any active SSH sessions and marks the job as cancelled.
router.post("/jobs/:id/cancel", async (req, res) => {
  const id = parseInt(req.params.id);
  await requireJobAccess(req, id);

  const [snapshot] = await db.select({rollout:batchJobsTable.rollout}).from(batchJobsTable).where(eq(batchJobsTable.id,id));
  if(snapshot?.rollout){res.status(409).json({error:"Use the rollout controls or disable its schedule"});return;}
  // Clean up interactive sessions (closes SSH connections, fails pending tasks)
  await interactiveSessions.cleanupJob(id);

  await db
    .update(batchJobsTable)
    .set({ status: "cancelled", completedAt: new Date() })
    .where(eq(batchJobsTable.id, id));
  void logAudit(req, "job.cancel", { resourceType: "job", resourceId: id });
  res.json({ message: "Job cancelled" });
});

// ─── Parked-task endpoints (auto-confirm "needs attention" mid-session) ──
// When the auto-confirm SSH path hits an unrecognised prompt it parks
// the live session in `stuckPrompts` and flips the task to
// `waiting_input`. These endpoints let the operator see what the device
// is asking and either submit input or abort the run.

// GET /tasks/parked — global list (sidebar badge / dashboard).
// MUST be defined before /jobs/:id/parked-tasks so Express doesn't
// match "tasks" as the :id parameter on a sibling route — and before
// any other /tasks/* below.
router.get("/tasks/parked", async (req, res) => {
  requireAuth(req);
  const user = await getCurrentUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  const parked = stuckPrompts.list();
  // Admins see every parked task; operators only see tasks belonging to
  // jobs they created. Without this filter the sidebar amber badge and
  // the global parked-tasks list would leak the existence of other
  // operators' parked jobs.
  if (user.role === "admin" || parked.length === 0) {
    res.json(parked);
    return;
  }
  const jobIds = [...new Set(parked.map((p: any) => p.jobId).filter(Number.isInteger))];
  if (jobIds.length === 0) { res.json([]); return; }
  const jobs = await db
    .select({ id: batchJobsTable.id, createdBy: batchJobsTable.createdBy })
    .from(batchJobsTable)
    .where(inArray(batchJobsTable.id, jobIds));
  const ownedJobIds = new Set(jobs.filter((j) => j.createdBy === user.id).map((j) => j.id));
  res.json(parked.filter((p: any) => ownedJobIds.has(p.jobId)));
});

// GET /jobs/:id/parked-tasks — per-job list, polled by job detail page.
router.get("/jobs/:id/parked-tasks", async (req, res) => {
  const id = parseInt(req.params.id);
  await requireJobAccess(req, id);
  res.json(stuckPrompts.listByJob(id));
});

// POST /jobs/:jobId/tasks/:taskId/provide-input — operator answer.
router.post("/jobs/:jobId/tasks/:taskId/provide-input", async (req, res) => {
  const jobId = parseInt(req.params.jobId);
  const taskId = parseInt(req.params.taskId);
  await requireTaskAccess(req, jobId, taskId);
  const input = typeof req.body?.input === "string" ? req.body.input : "";
  if (input.length > 4096) { res.status(400).json({ error: "Input too long (max 4096 chars)" }); return; }
  if (!stuckPrompts.has(taskId)) { res.status(404).json({ error: "Task is not parked" }); return; }

  // Flip the row back to running before we let the SSH idle loop continue.
  await db.update(jobTasksTable).set({
    status: "running",
    promptText: null,
  }).where(eq(jobTasksTable.id, taskId));

  const ok = stuckPrompts.provideInput(taskId, input);
  if (!ok) { res.status(500).json({ error: "Failed to write input to session" }); return; }
  res.json({ message: "Input submitted" });
});

// POST /jobs/:id/parked-tasks/respond-all — broadcast a single answer to
// every parked task in this job. Returns how many sessions actually
// received the input (some may have unparked between list time and now).
router.post("/jobs/:id/parked-tasks/respond-all", async (req, res) => {
  const id = parseInt(req.params.id);
  await requireJobAccess(req, id);
  const input = typeof req.body?.input === "string" ? req.body.input : "";
  if (input.length > 4096) { res.status(400).json({ error: "Input too long (max 4096 chars)" }); return; }
  const parked = stuckPrompts.listByJob(id);
  if (parked.length === 0) { res.json({ message: "No parked tasks", applied: 0 }); return; }
  const taskIds = parked.map((p: any) => p.taskId);
  // Flip every row back to running BEFORE feeding input to the SSH idle
  // loops, so the live "Tasks" panel updates immediately and the
  // parked-tasks SSE stream emits unparked events as the registry drops
  // each entry.
  await db.update(jobTasksTable).set({
    status: "running",
    promptText: null,
  }).where(inArray(jobTasksTable.id, taskIds));
  let applied = 0;
  for (const tid of taskIds) {
    if (stuckPrompts.provideInput(tid, input)) applied++;
  }
  res.json({ message: `Sent input to ${applied} of ${taskIds.length} parked task(s)`, applied, total: taskIds.length });
});

// POST /jobs/:id/parked-tasks/abort-all — abort every parked task in this
// job at once. Useful when a recurring substitution mistake parked a
// whole batch and the operator wants to bail and re-run.
router.post("/jobs/:id/parked-tasks/abort-all", async (req, res) => {
  const id = parseInt(req.params.id);
  await requireJobAccess(req, id);
  const reason = typeof req.body?.reason === "string" && req.body.reason.trim()
    ? req.body.reason.trim().slice(0, 200)
    : "Aborted by operator (bulk)";
  const parked = stuckPrompts.listByJob(id);
  let applied = 0;
  for (const p of parked as any[]) {
    if (stuckPrompts.has(p.taskId)) { stuckPrompts.abort(p.taskId, reason); applied++; }
  }
  res.json({ message: `Abort requested for ${applied} parked task(s)`, applied });
});

// POST /jobs/:jobId/tasks/:taskId/abort — operator-initiated abort.
router.post("/jobs/:jobId/tasks/:taskId/abort", async (req, res) => {
  const jobId = parseInt(req.params.jobId);
  const taskId = parseInt(req.params.taskId);
  await requireTaskAccess(req, jobId, taskId);
  const reason = typeof req.body?.reason === "string" && req.body.reason.trim()
    ? req.body.reason.trim().slice(0, 200)
    : "Aborted by operator";
  if (!stuckPrompts.has(taskId)) { res.status(404).json({ error: "Task is not parked" }); return; }
  // The SSH stream's close handler will mark the row failed (aborted=true
  // path resolves the executeSSH promise as failed, scheduler/jobs.ts
  // then writes status=failed in its own update). We just kick it.
  stuckPrompts.abort(taskId, reason);
  res.json({ message: "Abort requested" });
});

// ─── Dry-run / preview ───────────────────────────────────────────────
// Resolves the targeted routers, applies tag substitution, and returns the
// per-device script that *would* run — without opening a single SSH session.
// Used by the "Preview" button on the new-job page so operators can verify
// substitutions before launching a destructive job.
router.post("/jobs/dry-run", async (req, res) => {
  requireAuth(req);
  const parsed = CreateJobBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }
  const { scriptCode, targetRouterIds, targetGroupIds, excelData } = parsed.data;
  const allRouterIds = await resolveRouterIds(targetRouterIds ?? [], targetGroupIds ?? []);
  if (allRouterIds.length === 0) { res.json([]); return; }
  const routers = await db
    .select({ id: routersTable.id, name: routersTable.name, ipAddress: routersTable.ipAddress })
    .from(routersTable)
    .where(inArray(routersTable.id, allRouterIds));

  const excelLookup = buildExcelLookup(excelData as Record<string, string>[] | undefined);
  const tagRe = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;

  const result = routers.map((r, i) => {
    const row = findExcelRow(r as any, excelLookup, i, excelData as any);
    const resolvedScript = applyTagSubstitution(scriptCode, row);
    // Anything still in {{...}} after substitution is a tag we couldn't fill.
    const missingTags = Array.from(new Set(
      [...resolvedScript.matchAll(tagRe)].map((m) => m[1])
    ));
    return {
      routerId: r.id,
      routerName: r.name,
      routerIp: r.ipAddress,
      resolvedScript,
      missingTags,
    };
  });
  res.json(result);
});

// ─── Job result export ──────────────────────────────────────────────
// Exports completed task results in one of three shapes:
//  - csv: spreadsheet with device,status,duration,output
//  - txt: single concatenated text file with per-device sections
//  - zip: one .txt per device inside a zip archive
//
// We escape CSV fields by quoting and doubling embedded quotes — sufficient
// for the typical SSH command output, and avoids pulling in a heavy CSV
// library for one endpoint.
function csvField(s: string | null | undefined): string {
  const v = s == null ? "" : String(s);
  if (/[",\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

router.get("/jobs/:id/export", async (req, res) => {
  const id = parseInt(req.params.id);
  await requireJobAccess(req, id);
  const format = String(req.query.format || "").toLowerCase();
  if (!["csv", "txt", "zip"].includes(format)) {
    res.status(400).json({ error: "format must be one of csv, txt, zip" });
    return;
  }
  const [job] = await db.select().from(batchJobsTable).where(eq(batchJobsTable.id, id)).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  const tasks = await db
    .select()
    .from(jobTasksTable)
    .where(eq(jobTasksTable.jobId, id))
    .orderBy(jobTasksTable.id);

  const safeName = (job.name || `job-${id}`).replace(/[^a-zA-Z0-9._-]+/g, "_");

  if (format === "csv") {
    const header = "device,ip,status,duration_seconds,attempts,output,error";
    const lines = tasks.map((t) => {
      const dur = t.startedAt && t.completedAt
        ? Math.round((new Date(t.completedAt).getTime() - new Date(t.startedAt).getTime()) / 1000)
        : "";
      return [
        csvField(t.routerName),
        csvField(t.routerIp),
        csvField(t.status),
        csvField(String(dur)),
        csvField(String((t as any).attemptCount ?? 1)),
        csvField(t.output),
        csvField(t.errorMessage),
      ].join(",");
    });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}.csv"`);
    res.send([header, ...lines].join("\n"));
    return;
  }

  if (format === "txt") {
    const sections = tasks.map((t) => {
      return [
        `=== ${t.routerName} (${t.routerIp}) — ${t.status} ===`,
        t.output || "(no output)",
        t.errorMessage ? `\nERROR: ${t.errorMessage}` : "",
        "",
      ].join("\n");
    });
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}.txt"`);
    res.send([
      `# Job: ${job.name}`,
      `# Status: ${job.status}`,
      `# Tasks: ${tasks.length}`,
      "",
      ...sections,
    ].join("\n"));
    return;
  }

  // zip: dynamically import jszip so it's only loaded when an export is requested
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  zip.file("README.txt", `Job: ${job.name}\nStatus: ${job.status}\nTasks: ${tasks.length}\n`);
  for (const t of tasks) {
    const fname = `${(t.routerName || `router-${t.routerId}`).replace(/[^a-zA-Z0-9._-]+/g, "_")}-${t.id}.txt`;
    zip.file(fname, [
      `Device: ${t.routerName} (${t.routerIp})`,
      `Status: ${t.status}`,
      `Attempts: ${(t as any).attemptCount ?? 1}`,
      "",
      "--- OUTPUT ---",
      t.output || "(none)",
      t.errorMessage ? `\n--- ERROR ---\n${t.errorMessage}` : "",
    ].join("\n"));
  }
  const buf = await zip.generateAsync({ type: "nodebuffer" });
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename="${safeName}.zip"`);
  res.send(buf);
});

export default router;
