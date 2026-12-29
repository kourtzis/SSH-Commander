// A scoped identity uses explicit projections only. Unknown, aggregate,
// cross-fleet and newly added legacy endpoints are closed by default.
import type { RequestHandler } from "express";
import { and, eq, desc } from "drizzle-orm";
import { db, batchJobsTable as jobs, jobTasksTable as tasks, changeReviews } from "@workspace/db";
import {
  access,
  actor,
  denied,
  grantList,
  scopedDevices,
  tokenValid,
  visibleJobs,
  rules,
} from "../lib/governance/access.js";
import { getCurrentUser } from "../lib/auth.js";

import { PolicyError } from "../lib/rollout-policy.js";

export const scopedGuard: RequestHandler = async (req, res, next) => {
  const path = req.path.toLowerCase().replace(/\/+$/, ""),
    get = ["GET", "HEAD"].includes(req.method),
    post = req.method === "POST";
  const user = await getCurrentUser(req);
  if (!user) {
    res.status(401).json({ error: "Sign in required" });
    return;
  }
  const a = await access(user),
    token = (req as any).apiTokenAuth;
  const term = path.match(/^\/routers\/(\d+)\/terminal(?:\/input)?$/);
  const job = path.match(/^\/jobs\/(\d+)(\/.*)?$/);
  const disconnect=user.role==='admin' && req.method==='DELETE' && /^\/admin\/terminals\/(?:job-interactive|terminal|job-batch)(?:%3a\d+){1,3}$/.test(path);
  if ((!disconnect && path.includes("%")) || path.includes("//")) throw denied();
  if (term) {
    if (token || !a.can("terminal", +term[1]) || (await rules()).jobs) throw denied();
  }
  if (job && !get) {
    const [review] = await db.select().from(changeReviews).where(eq(changeReviews.jobId, +job[1]));
    if (review && ["pending", "approved"].includes(review.state))
      throw new PolicyError("Withdraw this request in Approvals before changing it.");
    if (/\/(respond|provide-input|respond-all)$/.test(path)) {
      const targets = await db.select({ id: tasks.routerId }).from(tasks).where(eq(tasks.jobId, +job[1]));
      if (
        !targets.length ||
        !a.permits(
          "run",
          targets.map((r) => r.id),
        )
      )
        throw denied();
      // A free-form answer can alter an approved command. Only abort is safe.
      if (review || (await rules()).jobs)
        throw new PolicyError("Additional input was not reviewed. Abort and submit a new change.");
    }
  }
  // Reject noncanonical spellings before Express can match them as IDs.
  if (
    (path.startsWith("/routers/") && path.includes("terminal") && !term) ||
    (path.startsWith("/jobs/") && !get && !job && !["/jobs/resolve-count", "/jobs/dry-run"].includes(path))
  )
    throw denied();
  const stream = term || path.endsWith("/live") || path === "/tasks/parked/stream";
  if (stream && get) {
    const poll = setInterval(async () => {
      try {
        const current = await actor(user.id);
        if (current.role !== user.role || !(await tokenValid(token?.tokenId, user.id, false))) throw denied();
        if (term) {
          if (!(await access(current)).can("terminal", +term[1]) || (await rules()).jobs) throw denied();
        } else if (await grantList(current)) throw denied();
      } catch {
        res.destroy();
      }
    }, 2000);
    poll.unref();
    res.once("close", () => clearInterval(poll));
  }
  if (!a.grants) return next();
  res.set("Cache-Control", "private, no-store");
  if (term) return next();
  if (get && path === "/routers") {
    res.json(await scopedDevices(a));
    return;
  }
  const device = path.match(/^\/(routers|fleet\/devices)\/(\d+)$/);
  if (device && get) {
    const id = +device[2];
    if (device[1] === "fleet/devices" && a.can("health", id)) return next();
    if (device[1] === "routers" && a.can("view", id)) {
      const row = (await scopedDevices(a)).find((d) => d.id === id);
      if (row) {
        res.json(row);
        return;
      }
    }
    throw denied();
  }
  if (path === "/jobs" && post) {
    const ids = req.body?.targetRouterIds;
    if (
      !Array.isArray(ids) ||
      ids.length > 5000 ||
      !ids.every(Number.isSafeInteger) ||
      !a.permits("run", ids) ||
      req.body?.targetGroupIds?.length ||
      req.body?.mode === "schedule"
    )
      throw denied();
    return next();
  }
  const projection = {
    id: jobs.id,
    name: jobs.name,
    status: jobs.status,
    createdAt: jobs.createdAt,
    completedAt: jobs.completedAt,
    totalTasks: jobs.totalTasks,
    failedTasks: jobs.failedTasks,
    completedTasks: jobs.completedTasks,
  };
  if (get && path === "/jobs") {
    res.json(await db.select(projection).from(jobs).where(visibleJobs(a)).orderBy(desc(jobs.id)));
    return;
  }
  if (job) {
    const id = +job[1];
    const [row] = await db
      .select(projection)
      .from(jobs)
      .where(
        and(eq(jobs.id, id), visibleJobs(a), job[2] === "/export" ? visibleJobs(a, "export") : undefined),
      );
    if (!row) throw denied();
    if (get && !job[2]) {
      const details = await db
        .select({
          id: tasks.id,
          routerId: tasks.routerId,
          routerName: tasks.routerName,
          status: tasks.status,
        })
        .from(tasks)
        .where(eq(tasks.jobId, id));
      res.json({
        ...row,
        tasks: details,
        canExport:
          details.length > 0 &&
          a.permits(
            "export",
            details.map((t) => t.routerId),
          ),
      });
      return;
    }
    if ((get && job[2] === "/export") || (post && job[2] === "/cancel")) return next();
  }
  // Legacy device history, saved views, SSH streams, searches, templates and
  // group trees can span multiple scopes. Never expose a partial raw response.
  throw denied();
};
