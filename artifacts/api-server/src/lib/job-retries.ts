import {stageJob} from "./governance/reviews.js";
import { and, eq, inArray, or } from "drizzle-orm";
import {
  db,
  batchJobsTable as jobs,
  jobTasksTable as tasks,
  jobRetryTargetsTable as claims,
  routersTable as routers,
  upgradeTasksTable as upgrades,
  auditLogTable,
  type User,
} from "@workspace/db";
import { buildExcelLookup, findExcelRow } from "./resolve-routers.js";
import { planRetry, selectedTasks } from "./retry-plan.js";

export class RetryConflict extends Error {
  readonly status = 409;
}
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Actor = Pick<User, "id" | "role" | "username">;
function visible(actor: Actor) {
  return actor.role === "admin" ? undefined : eq(jobs.createdBy, actor.id);
}

export async function retryHistory(id: number, actor: Actor) {
  const links = await db
    .selectDistinct({ source: claims.sourceJobId, child: claims.retryJobId })
    .from(claims)
    .innerJoin(
      jobs,
      or(
        and(eq(claims.sourceJobId, id), eq(claims.retryJobId, jobs.id)),
        and(eq(claims.retryJobId, id), eq(claims.sourceJobId, jobs.id)),
      ),
    )
    .where(visible(actor));
  return {
    retryOfId: links.find((link) => link.child === id)?.source,
    retryJobIds: links.filter((link) => link.source === id).map((link) => link.child),
  };
}

async function loadPlan(tx: Transaction, id: number, actor: Actor, lock: boolean) {
  const sourceQuery = tx
    .select()
    .from(jobs)
    .where(and(eq(jobs.id, id), visible(actor)));
  const [source] = await (lock ? sourceQuery.for("update") : sourceQuery);
  if (source?.rollout) throw new RetryConflict("Preview a new run from Job Templates.");
  if (!source || !["completed", "failed"].includes(source.status)) {
    throw new RetryConflict("Only finished jobs can be retried.");
  }
  const query = tx
    .select({
      id: tasks.id,
      routerId: tasks.routerId,
      routerName: tasks.routerName,
      routerIp: tasks.routerIp,
      status: tasks.status,
      unreachable: tasks.unreachable,
      resolvedScript: tasks.resolvedScript,
      claim: claims.sourceTaskId,
    })
    .from(tasks)
    .leftJoin(claims, eq(claims.sourceTaskId, tasks.id))
    .where(eq(tasks.jobId, id))
    .orderBy(tasks.id)
    .limit(5001);
  const attempts = await (lock ? query.for("update", { of: tasks }) : query);
  if (attempts.length > 5000)
    throw new RetryConflict("Selective retry is limited to jobs with 5,000 devices.");
  const ids = attempts.filter((t) => t.status === "failed").map((t) => t.routerId);
  const inventoryQuery = tx
    .select({
      id: routers.id,
      name: routers.name,
      ipAddress: routers.ipAddress,
      sshPort: routers.sshPort,
      credentialProfileId: routers.credentialProfileId,
    })
    .from(routers)
    .where(inArray(routers.id, ids))
    .orderBy(routers.id);
  const current = await (lock ? inventoryQuery.for("update") : inventoryQuery);
  const active = await tx
    .selectDistinct({ id: tasks.routerId })
    .from(tasks)
    .where(and(inArray(tasks.routerId, ids), inArray(tasks.status, ["pending", "running", "waiting_input"])));
  const updating = await tx
    .selectDistinct({ id: upgrades.routerId })
    .from(upgrades)
    .where(
      and(
        inArray(upgrades.routerId, ids),
        inArray(upgrades.status, ["pending", "backing_up", "upgrading", "rebooting", "verifying"]),
      ),
    );
  const busy = new Set([...active, ...updating].map((row) => row.id));
  const plan = planRetry(
    source,
    attempts.map((t) => ({ ...t, claimed: t.claim !== null })),
    current,
    busy,
    actor.id,
  );
  return { source, attempts, plan };
}

export function previewRetry(id: number, actor: Actor) {
  return db.transaction(async (tx) => (await loadPlan(tx, id, actor, false)).plan, {
    accessMode: "read only",
  });
}

export function createRetry(
  id: number,
  actor: Actor,
  input: { revision: string; mode: "failed" | "unreachable" },
  ip?: string,
  tokenId?: number,
) {
  return db.transaction(async (tx) => {
    // Serialize all confirmations on the original job and rebuild the plan
    // under lock. The primary key on source task also survives child deletion.
    const { source, attempts, plan } = await loadPlan(tx, id, actor, true);
    if (input.revision !== plan.revision)
      throw new RetryConflict("The preview changed. Review the latest device list before retrying.");
    const selected = selectedTasks(plan, input.mode);
    if (!selected.size) throw new RetryConflict("No eligible devices remain.");
    const rows = source.excelData ?? undefined;
    const lookup = buildExcelLookup(rows);
    const chosen = attempts.flatMap((t, index) =>
      selected.has(t.id)
        ? [
            {
              task: t,
              row: findExcelRow({ name: t.routerName, ipAddress: t.routerIp }, lookup, index, rows),
            },
          ]
        : [],
    );
    const ids = chosen.map((c) => c.task.routerId);
    const inventory = await tx.select().from(routers).where(inArray(routers.id, ids));
    const byId = new Map(inventory.map((r) => [r.id, r]));
    const targets = ids.map((id) => byId.get(id)!);
    if (targets.some((r) => !r)) throw new RetryConflict("A device was removed. Refresh the preview.");
    const [job] = await tx
      .insert(jobs)
      .values({
        name: `Retry #${id} · ${source.name.replace(/^Retry #\d+ · /, "")}`,
        status: "running",
        createdBy: actor.id,
        targetRouterIds: ids,
        targetGroupIds: [],
        totalTasks: ids.length,
        scriptCode: source.scriptCode,
        excelData: rows?.length ? chosen.map((c) => c.row) : null,
        autoConfirm: source.autoConfirm,
        timeoutSeconds: source.timeoutSeconds,
        retryCount: source.retryCount,
        retryBackoffSeconds: source.retryBackoffSeconds,
      })
      .returning();
    // Never re-bind variables by the smaller subset's indices. The script
    // stored on each original task is authoritative in both execution modes.
    const scripts = new Map(chosen.map((c) => [c.task.routerId, c.task.resolvedScript!]));
    const inserted = await tx
      .insert(tasks)
      .values(
        targets.map((r) => ({
          jobId: job.id,
          routerId: r.id,
          routerName: r.name,
          routerIp: r.ipAddress,
          resolvedScript: scripts.get(r.id),
        })),
      )
      .returning({ id: tasks.id, routerId: tasks.routerId });
    await tx
      .insert(claims)
      .values(chosen.map((c) => ({ sourceTaskId: c.task.id, sourceJobId: id, retryJobId: job.id })));
    await tx
      .insert(auditLogTable)
      .values({
        userId: actor.id,
        username: actor.username,
        ip,
        action: "job.retry",
        resourceType: "job",
        resourceId: String(job.id),
        details: { sourceJobId: id, retryJobId: job.id, mode: input.mode, targets: targets.length },
      });
    return {job,targets,reviewId:await stageJob(tx,job.id,{sourceId:id,tokenId})};
  });
}
