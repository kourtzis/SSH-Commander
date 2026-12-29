import { enqueue, wake, owner as workerId } from "../operations/queue.js";
// The inbox never executes a replayed HTTP request. It holds an already
// resolved job (or an upgrade specification) and verifies the exact dispatch
// snapshot a second time under a single-use decision lock.
import { createHash } from "node:crypto";
import { and, eq, desc, inArray, sql } from "drizzle-orm";
import {
  db,
  changeReviews as reviews,
  batchJobsTable as jobs,
  jobTasksTable as tasks,
  jobRetryTargetsTable as claims,
  routersTable as routers,
  schedulesTable as schedules,
  jobTemplatesTable as templates,
  upgradeRunsTable as upgrades,
  upgradeTasksTable as steps,
  auditLogTable as audit,
  usersTable,
} from "@workspace/db";
import type { RolloutStatus } from "@workspace/api-zod";
import { access, actor, denied, rules, tokenValid, type Actor, type Access } from "./access.js";
import { PolicyError, windowOpen } from "../rollout-policy.js";
import { resolveRouterIds, buildExcelLookup, findExcelRow } from "../resolve-routers.js";
import { applyTagSubstitution } from "../ssh.js";

type Review = typeof reviews.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Scope = {
  changeId?: number;
  ids: number[];
  scheduleId?: number;
  tokenId?: number;
  sourceId?: number;
  firmware?: { name: string; preBackup: boolean; direct: number[]; groups: number[] };
  endpoints?: string[];
};
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const changed = () =>
  new PolicyError("Targets, change or schedule changed. Withdraw this request and submit it again.");
const open = ["pending", "approved"];
const endpoint = (d: typeof routers.$inferSelect) =>
  hash([d.id, d.name, d.ipAddress, d.sshPort, d.credentialProfileId, d.sshUsername]);
const same = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));
const publicText = (value: string) =>
  value
    .split("\n")
    .map((line) =>
      /password|secret|token|community|passphrase|private.key|pre.shared|authorization|:\/\/\S+@/i.test(line)
        ? "[sensitive line hidden]"
        : line,
    )
    .join("\n");
async function trace(tx: Tx, u: Actor, action: string, r: Review) {
  await tx.insert(audit).values({
    userId: u.id,
    username: u.username,
    action: `review.${action}`,
    resourceType: "review",
    resourceId: String(r.id),
    details: {
      jobId: r.jobId,
      upgradeId: r.upgradeId,
      requester: r.requester,
      reviewer: r.reviewer,
      devices: (r.scope as Scope).ids.length,
    },
  });
}
async function snapshot(tx: Tx, owner: number, jobId: number | null, scope: Scope) {
  const { ids, scheduleId, firmware } = scope;
  const rows = await tx
    .select()
    .from(routers)
    .where(inArray(routers.id, ids))
    .orderBy(routers.id)
    .for("share");
  const map = new Map(rows.map((d) => [d.id, d]));
  const devices = ids.map((id) => map.get(id)!);
  if (!ids.length || devices.some((d) => !d) || devices.length !== rows.length) throw changed();
  const endpoints = devices.map(endpoint);
  if (firmware) {
    if (!same(ids, await resolveRouterIds(firmware.direct, firmware.groups))) throw changed();
    return {
      devices,
      endpoints,
      digest: hash([owner, firmware.name, firmware.preBackup, endpoints]),
      scripts: [] as string[],
      job: undefined,
      pending: [],
      window: undefined,
    };
  }
  if (!jobId) throw changed();
  const [job] = await tx.select().from(jobs).where(eq(jobs.id, jobId)).for("update");
  if (
    !job ||
    job.createdBy !== owner ||
    job.totalTasks !== ids.length ||
    !["pending", "running"].includes(job.status)
  )
    throw changed();
  const state = job.rollout as RolloutStatus | null;
  const pending = await tx.select().from(tasks).where(eq(tasks.jobId, jobId)).orderBy(tasks.id).for("update");
  if (
    pending.length !== ids.length ||
    pending.some(
      (t, i) =>
        t.status !== "pending" ||
        t.routerId !== ids[i] ||
        t.routerIp !== devices[i].ipAddress ||
        t.routerName !== devices[i].name,
    )
  )
    throw changed();
  if (!same(ids, await resolveRouterIds(job.targetRouterIds, job.targetGroupIds))) throw changed();
  const data = job.excelData ?? undefined,
    lookup = buildExcelLookup(data);
  const scripts = pending.map(
    (t, i) =>
      t.resolvedScript ??
      (state
        ? job.scriptCode
        : applyTagSubstitution(job.scriptCode, findExcelRow(devices[i], lookup, i, data))),
  );
  let schedule;
  if (scheduleId) {
    const [s] = await tx.select().from(schedules).where(eq(schedules.id, scheduleId)).for("share");
    if (!s || s.createdBy !== owner) throw changed();
    const [parent] = await tx.select().from(jobs).where(eq(jobs.id, s.jobId)).for("share");
    if (
      !parent ||
      parent.createdBy !== owner ||
      parent.scriptCode !== job.scriptCode ||
      parent.status !== "scheduled"
    )
      throw changed();
    // Recurrence bookkeeping changes when a later slot is skipped. Bind
    // approval to the occurrence and actual settings, not the moving cursor.
    // The history watermark is not part of the proposal. Older pending
    // requests must still match after installing occurrence history.
    const { nextRunAt, lastRunAt, lastOutcome, runCount, recordingSince, ...config } = s;
    schedule = [config, parent, job.launchKey];
  }
  if (state) {
    const [blueprint] = await tx
      .select()
      .from(templates)
      .where(eq(templates.id, state.templateId))
      .for("share");
    if (
      !blueprint ||
      blueprint.retiredAt ||
      blueprint.revision !== state.revision ||
      blueprint.createdBy !== owner
    )
      throw changed();
  }
  const record = scope.changeId
    ? await (await import("../orchestration/plan.js")).assertCurrent(tx, scope.changeId, jobId)
    : undefined;
  if (job.launchKey?.startsWith("change:") && !record) throw changed();
  const digest = hash([
    owner,
    job.id,
    job.name,
    job.scriptCode,
    job.targetRouterIds,
    job.targetGroupIds,
    job.excelData,
    job.autoConfirm,
    job.timeoutSeconds,
    job.retryCount,
    job.retryBackoffSeconds,
    state,
    schedule,
    endpoints,
    scripts,
    ...(record ? [scope.changeId, record.preview.fingerprint] : []),
  ]);
  return { devices, endpoints, digest, scripts, job, pending, record, window: state?.settings.window };
}
export async function queueReview(tx: Tx, u: Actor, jobId: number | null, scope: Scope, hours: number) {
  const snap = await snapshot(tx, u.id, jobId, scope);
  if (snap.scripts.reduce((n, s) => n + s.length, 0) > 4000000)
    throw new PolicyError("Split this change into smaller review requests.", 400);
  // A reviewer must never approve a hidden line that might also contain
  // unrelated commands. Sensitive material belongs in a credential profile.
  if (snap.scripts.some((script) => publicText(script) !== script))
    throw new PolicyError(
      "Remove embedded credentials or sensitive commands before requesting approval.",
      400,
    );
  const [review] = await tx
    .insert(reviews)
    .values({
      requester: u.id,
      kind: jobId ? "job" : "upgrade",
      jobId,
      scope: { ...scope, endpoints: snap.endpoints },
      digest: snap.digest,
      state: "pending",
      expiresAt: new Date(Date.now() + hours * 3600000),
    })
    .returning();
  if (jobId) await tx.update(jobs).set({ status: "pending" }).where(eq(jobs.id, jobId));
  await trace(tx, u, "requested", review);
  return review.id;
}
// The submission, task snapshots and either a review or queue rows commit
// together. A failed validation rolls back retry reservations too.
export async function stageJob(tx: Tx, jobId: number, extra: Pick<Scope, "sourceId" | "tokenId"> = {}) {
  const [job] = await tx.select().from(jobs).where(eq(jobs.id, jobId));
  if (!job) throw changed();
  const u = await actor(job.createdBy),
    a = await access(u);
  const ids = (
    await tx.select({ id: tasks.routerId }).from(tasks).where(eq(tasks.jobId, jobId)).orderBy(tasks.id)
  ).map((t) => t.id);
  if (!a.permits("run", ids) || !(await tokenValid(extra.tokenId, u.id))) throw denied();
  const policy = await rules();
  if (policy.jobs) return queueReview(tx, u, jobId, { ...extra, ids }, policy.hours);
  await enqueue(tx, "job", jobId, extra.tokenId);
  return undefined;
}
export async function holdUpgrade(
  u: Actor,
  ids: number[],
  firmware: NonNullable<Scope["firmware"]>,
  tokenId?: number,
) {
  const policy = await rules();
  if (!policy.upgrades) return null;
  if (u.role !== "admin") throw denied();
  return db.transaction((tx) => queueReview(tx, u, null, { ids, firmware, tokenId }, policy.hours));
}
async function stop(tx: Tx, r: Review, state: string) {
  if (r.jobId) {
    await tx
      .update(jobs)
      .set({ status: "cancelled", completedAt: new Date() })
      .where(and(eq(jobs.id, r.jobId), eq(jobs.status, "pending")));
    await tx
      .update(tasks)
      .set({ status: "skipped", completedAt: new Date(), errorMessage: `Review ${state}` })
      .where(and(eq(tasks.jobId, r.jobId), eq(tasks.status, "pending")));
    // The review lock prevents release racing rejection, expiry or withdrawal.
    await tx.delete(claims).where(eq(claims.retryJobId, r.jobId));
  }
}
export async function expireReviews() {
  await db.transaction(async (tx) => {
    const expired = await tx
      .update(reviews)
      .set({ state: "expired" })
      .where(and(inArray(reviews.state, open), sql`expires_at<=now()`))
      .returning();
    for (const r of expired) {
      await stop(tx, r, "expired");
      await tx.insert(audit).values({
        username: "system",
        action: "review.expired",
        resourceType: "review",
        resourceId: String(r.id),
        details: { jobId: r.jobId },
      });
    }
  });
}
function visible(a: Access, r: Review) {
  const ids = (r.scope as Scope).ids;
  return (
    a.user.role === "admin" ||
    (r.kind === "job" && (a.permits("review", ids) || (r.requester === a.user.id && a.permits("run", ids))))
  );
}
export async function inbox(a: Access) {
  await expireReviews();
  const rows = await db
    .select({ r: reviews, by: usersTable.username })
    .from(reviews)
    .leftJoin(usersTable, eq(usersTable.id, reviews.requester))
    .orderBy(sql`case when state in ('pending','approved') then 0 else 1 end`, desc(reviews.id));
  return rows
    .filter(({ r }) => visible(a, r))
    .map(({ r, by }) => ({
      id: r.id,
      by: by ?? "Removed account",
      kind: r.kind,
      jobId: r.jobId,
      upgradeId: r.upgradeId,
      count: (r.scope as Scope).ids.length,
      state: r.state,
      reason: r.reason,
      reviewer: r.reviewer,
      decidedAt: r.decidedAt,
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
      releasedAt: r.releasedAt,
      mine: a.user.id === r.requester,
      canReview: a.user.id !== r.requester && a.permits("review", (r.scope as Scope).ids),
    }));
}
export async function inspect(a: Access, id: number) {
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(reviews).where(eq(reviews.id, id));
    if (!r || !visible(a, r)) throw denied();
    const s = r.scope as Scope;
    const snap = await snapshot(tx, r.requester, r.jobId, s).catch((error: unknown) => {
      // Viewer access was checked above. A denial during revalidation means
      // the requester can no longer produce the reviewed proposal.
      if (error instanceof PolicyError && error.status === 403) throw changed();
      throw error;
    });
    if (snap.digest !== r.digest) throw changed();
    const job = snap.job;
    const record = snap.record;
    return {
      name: publicText(job?.name ?? s.firmware!.name),
      scheduleId: s.scheduleId,
      sourceId: s.sourceId,
      window: snap.window,
      settings: job
        ? {
            autoConfirm: job.autoConfirm,
            timeoutSeconds: job.timeoutSeconds,
            retries: job.retryCount,
            backoffSeconds: job.retryBackoffSeconds,
            rollout: (job.rollout as RolloutStatus)?.settings,
          }
        : { preBackup: s.firmware?.preBackup },
      risk: record
        ? `Change #${s.changeId} · ${record.definition.title} v${record.version} · template #${record.definition.templateId} revision ${record.definition.revision}. ${record.definition.steps.join(" → ")}. ${record.preview.warnings.join(" ")}`
        : s.firmware
          ? "Install latest RouterOS update on the configured channel. Devices can reboot and lose connectivity."
          : "Commands may modify configuration or interrupt service. Only approve commands you understand.",
      targets: snap.devices.map((d, i) => ({
        id: d.id,
        name: d.name,
        address: `${d.ipAddress}:${d.sshPort}`,
        ...(record
          ? {
              before: record.preview.devices[i].before,
              policy: `Batch ${record.preview.devices[i].batch} · ${a.can("compliance", d.id) ? record.preview.devices[i].policy : "policy restricted"} · ${a.can("health", d.id) ? record.preview.devices[i].health : "health restricted"}`,
            }
          : {}),
        change: publicText(snap.scripts[i] ?? "/system package update install"),
      })),
    };
  });
}
export async function decide(
  u: Actor,
  id: number,
  action: "approve" | "reject" | "withdraw" | "release",
  reason: string,
) {
  await expireReviews();
  const result = await db.transaction(async (tx) => {
    const [r] = await tx.select().from(reviews).where(eq(reviews.id, id)).for("update");
    if (!r || !open.includes(r.state) || +r.expiresAt <= Date.now())
      throw new PolicyError("Request closed or expired.");
    const a = await access(await actor(u.id)),
      s = r.scope as Scope;
    if (!visible(a, r)) throw denied();
    const mine = r.requester === u.id;
    if (action === "withdraw" || action === "reject") {
      if (action === "withdraw" ? !mine : mine || r.state !== "pending") throw denied();
      const state = action === "reject" ? "rejected" : "withdrawn";
      const [closed] = await tx
        .update(reviews)
        .set({
          state,
          ...(action === "reject"
            ? { reviewer: u.id, reason: publicText(reason), decidedAt: new Date() }
            : {}),
        })
        .where(eq(reviews.id, id))
        .returning();
      await stop(tx, r, state);
      await trace(tx, u, state, closed);
      return { id };
    }
    if (action === "approve" ? mine || r.state !== "pending" : !mine || r.state !== "approved")
      throw denied();
    const owner = await access(await actor(r.requester)),
      reviewer = action === "approve" ? a : await access(await actor(r.reviewer!));
    if (
      !owner.permits("run", s.ids) ||
      !reviewer.permits("review", s.ids) ||
      reviewer.user.id === r.requester ||
      !(await tokenValid(s.tokenId, r.requester)) ||
      (s.firmware && (owner.user.role !== "admin" || reviewer.user.role !== "admin"))
    )
      throw denied();
    const snap = await snapshot(tx, r.requester, r.jobId, s);
    if (snap.digest !== r.digest || +r.expiresAt <= Date.now()) throw changed();
    if (action === "approve") {
      const [updated] = await tx
        .update(reviews)
        .set({ state: "approved", reason: publicText(reason), reviewer: u.id, decidedAt: new Date() })
        .where(eq(reviews.id, id))
        .returning();
      await trace(tx, u, "approved", updated);
      return { id };
    }
    if (!windowOpen(snap.window)) throw new PolicyError("Outside the approved maintenance window.");
    let upgradeId: number | undefined;
    if (s.firmware) {
      const [run] = await tx
        .insert(upgrades)
        .values({
          name: s.firmware.name,
          preBackup: s.firmware.preBackup,
          createdBy: u.id,
          totalTasks: s.ids.length,
        })
        .returning();
      upgradeId = run.id;
      await tx.insert(steps).values(
        snap.devices.map((d) => ({
          runId: run.id,
          routerId: d.id,
          routerName: d.name,
          routerIp: d.ipAddress,
          oldVersion: d.osVersion,
        })),
      );
    } else {
      if (snap.job?.status !== "pending") throw changed();
      await tx.update(jobs).set({ status: "running" }).where(eq(jobs.id, r.jobId!));
    }
    const [sent] = await tx
      .update(reviews)
      .set({ state: "released", releasedAt: new Date(), upgradeId })
      .where(eq(reviews.id, id))
      .returning();
    await enqueue(tx, upgradeId ? "upgrade" : "job", upgradeId ?? r.jobId!, s.tokenId);
    if (s.changeId) {
      const { changes } = await import("@workspace/db");
      const [change] = await tx.select().from(changes).where(eq(changes.id, s.changeId)).for("update");
      if (!change || change.state !== "review" || change.jobId !== r.jobId) throw changed();
      change.state = "running";
      await (await import("../orchestration/records.js")).record(tx, change, "Released after approval", u);
    }
    await trace(tx, u, "released", sent);
    return { id, snap, upgradeId };
  });
  if (!result.snap) return { id };
  wake();
  return result.upgradeId ? { id, upgradeId: result.upgradeId } : { id, jobId: result.snap.job!.id };
}
// Short-lived checks at the actual dispatch boundary, including later batches
// and connection retries. A changed grant never authorizes a subsequent send.
export async function canDispatch(id: number, routerId: number, upgrade = false) {
  try {
    const [review] = await db
      .select()
      .from(reviews)
      .where(eq(upgrade ? reviews.upgradeId : reviews.jobId, id));
    const [run] = upgrade
      ? await db.select().from(upgrades).where(eq(upgrades.id, id))
      : await db.select().from(jobs).where(eq(jobs.id, id));
    if (!run?.createdBy || run.status !== "running") return false;
    const [ticket] = (
      await db.execute<{ state: string; worker: string; live: boolean; token_id: number | null }>(
        sql`select state,worker,heartbeat>now()-interval '60 seconds' as live,token_id from work_queue where kind=${upgrade ? "upgrade" : "job"} and run_key=${String(id)} and router_id=${routerId}`,
      )
    ).rows;
    if (
      !ticket ||
      ticket.state !== "active" ||
      ticket.worker !== workerId ||
      !ticket.live ||
      !(await tokenValid(ticket.token_id ?? undefined, run.createdBy))
    )
      return false;
    const rollout = "rollout" in run ? (run.rollout as RolloutStatus | null) : null;
    if (rollout && (rollout.stopReason || rollout.cancelled || !windowOpen(rollout.settings.window)))
      return false;
    const owner = await access(await actor(run.createdBy));
    if (!owner.can("run", routerId) || (upgrade && owner.user.role !== "admin")) return false;
    if (!upgrade && "launchKey" in run && run.launchKey?.startsWith("change:")) {
      const cid = (review?.scope as Scope | undefined)?.changeId;
      if (!cid || owner.grants) return false;
      await (await import("../orchestration/plan.js")).assertCurrent(db, cid, id, true);
      // Rendering can take time. Do not rely on the earlier ticket if another
      // batch stopped the rollout or the lease expired during these checks.
      const current = await db.execute(
        sql`select 1 from work_queue w join batch_jobs j on j.id::text=w.run_key where w.kind='job' and j.id=${id} and w.router_id=${routerId} and j.status='running' and w.state='active' and w.worker=${workerId} and w.heartbeat>now()-interval '60 seconds' and j.rollout->>'stopReason' is null and j.rollout->>'cancelled'='false'`,
      );
      if (!current.rows.length) return false;
    }
    if (!review) {
      const policy = await rules();
      return !(upgrade ? policy.upgrades : policy.jobs);
    }
    const s = review.scope as Scope;
    if (
      review.state !== "released" ||
      !review.reviewer ||
      review.requester !== run.createdBy ||
      +review.expiresAt <= Date.now() ||
      !(await tokenValid(s.tokenId, run.createdBy))
    )
      return false;
    const checker = await access(await actor(review.reviewer));
    if (!checker.can("review", routerId) || (upgrade && checker.user.role !== "admin")) return false;
    const [router] = await db.select().from(routers).where(eq(routers.id, routerId));
    return (
      !!router &&
      s.endpoints?.[s.ids.indexOf(routerId)] === endpoint(router) &&
      (!("rollout" in run) || windowOpen((run.rollout as RolloutStatus | null)?.settings.window))
    );
  } catch {
    return false;
  }
}
