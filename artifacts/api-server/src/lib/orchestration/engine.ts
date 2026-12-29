// The parent row is the durable cursor. Each transition commits its child
// work, audit and state together; no lock is held over any device call.
import {
  db,
  changes,
  changeReviews as reviews,
  batchJobsTable as jobs,
  jobTasksTable as tasks,
  routersTable as routers,
  workQueue as q,
} from "@workspace/db";
import { eq, and, inArray, lte, sql } from "drizzle-orm";
import type {
  ChangeInstruction,
  EvidenceSet,
  RolloutStatus,
  SubmitRunbookInput,
  JobBlueprint,
} from "@workspace/api-zod";
import { actor, rules, denied, type Actor } from "../governance/access.js";
import { abortWaiting } from "../rollouts.js";
import { queueReview, decide } from "../governance/reviews.js";
import { wake, log, type Tx, type Work } from "../operations/queue.js";
import { control, PolicyError, windowOpen } from "../rollout-policy.js";
import { settingsMatch, sensitive } from "./config.js";
import {
  captureKey,
  forecast,
  requestedStart,
  done,
  invalid,
  recheck,
  render,
  failedCheck,
  facts,
  type Change,
  type Stored,
} from "./plan.js";
import { load, now, notify, record, evidence } from "./records.js";
const live = ["scheduled", "checking", "backup", "review", "running", "verify"];

const addSnapshot = async (tx: Tx, c: Change, name: string, refresh = false) => {
  (c.snapshots as EvidenceSet[]).push({ at: now(), name, devices: await evidence(tx, c, refresh) });
};
async function finish(tx: Tx, c: Change, state: string, label: string) {
  c.state = state;
  c.paused = false;
  const p = c.plan as Stored;
  const saved = c.snapshots as EvidenceSet[];
  if (label !== "Saved settings matched" && label !== "Saved settings did not match")
    await addSnapshot(tx, c, "After · " + state);
  await record(tx, c, label);
  if (
    (state === "completed" && p.definition.steps.includes("notify")) ||
    (state !== "completed" && p.definition.failure === "notify")
  ) {
    await notify(tx, c);
    await record(tx, c, "Inbox notified");
  }
  if (p.definition.steps.includes("stop")) await record(tx, c, "End of path");
}
async function capture(tx: Tx, c: Change, state: "backup" | "verify") {
  const p = c.plan as Stored;
  c.state = state;
  await tx.insert(q).values(
    p.preview.devices.map((r, i) => ({
      kind: "backup",
      runKey: captureKey(c),
      actorId: c.owner,
      routerId: r.id,
      endpoint: p.endpoints[i],
    })),
  );
  await record(tx, c, state === "backup" ? "Pre-change backup queued" : "Verification exports queued");
}
export async function allowCapture(w: Work) {
  const [, id, phase] = w.runKey.split(":");
  const [c] = await db.select().from(changes).where(eq(changes.id, +id));
  if (!c || c.owner !== w.actorId || c.state !== phase || w.runKey !== captureKey(c)) return false;
  try {
    const { data } = await recheck(c);
    return (
      (phase === "verify" || windowOpen(data.preview.settings.window)) &&
      data.preview.devices.some((r) => r.id === w.routerId)
    );
  } catch {
    return false;
  }
}
async function stage(tx: Tx, c: Change, d: JobBlueprint) {
  const p = c.plan as Stored,
    { preview, definition: b } = p,
    ds = preview.devices;
  const rollout: RolloutStatus = {
    changeId: c.id,
    templateId: b.templateId,
    revision: b.revision,
    settings: d.settings,
    fingerprint: preview.fingerprint,
    phase: "ready",
    batch: 0,
    batches: ds[ds.length - 1].batch,
    paused: false,
    cancelled: false,
    events: [],
  };
  const [job] = await tx
    .insert(jobs)
    .values({
      createdBy: c.owner,
      name: `Change #${c.id} · ${b.title} v${p.version}`,
      status: "pending",
      scriptCode: d.scriptCode,
      targetRouterIds: d.targetRouterIds,
      targetGroupIds: d.targetGroupIds,
      autoConfirm: d.autoConfirm,
      timeoutSeconds: d.timeoutSeconds,
      retryCount: d.retryCount,
      retryBackoffSeconds: d.retryBackoffSeconds,
      totalTasks: ds.length,
      launchKey: `change:${c.id}`,
      rollout,
    })
    .returning();
  await tx.insert(tasks).values(
    ds.map((r) => ({
      jobId: job.id,
      routerId: r.id,
      routerName: r.name,
      routerIp: r.address,
      status: "pending" as const,
      resolvedScript: r.after,
    })),
  );
  c.jobId = job.id;
  c.state = "review";
  await addSnapshot(tx, c, "Before · review");
  await record(tx, c, "Checks passed");
  c.reviewId = await queueReview(
    tx,
    await actor(c.owner),
    job.id,
    { ids: ds.map((r) => r.id), changeId: c.id },
    (await rules()).hours,
  );
  await record(tx, c, "Independent review requested");
}
async function step(tx: Tx, c: Change) {
  if (
    done.includes(c.state) ||
    c.state === "held" ||
    (c.paused && c.state !== "running") ||
    +c.due > Date.now()
  )
    return;
  const p = c.plan as Stored;
  if (c.state === "review" || c.state === "running") {
    const [job] = await tx.select().from(jobs).where(eq(jobs.id, c.jobId!));
    const [r] = await tx.select().from(reviews).where(eq(reviews.id, c.reviewId!));
    if (!job || !r) return finish(tx, c, "failed", "Missing job or review");
    if (["withdrawn", "expired", "rejected"].includes(r.state))
      return finish(tx, c, r.state, "Review closed");
    if (r.state !== "released") return;
    if (c.state === "review") {
      c.state = "running";
      await record(tx, c, "Released after approval");
    }
    if (job.status === "running") return;
    c.paused = false;
    if (job.status !== "completed" || job.failedTasks || job.completedTasks !== job.totalTasks)
      return finish(
        tx,
        c,
        job.status === "cancelled" ? "cancelled" : "failed",
        "Job stopped or failed validation",
      );
    await record(tx, c, "Output validation passed");
    if (p.definition.verifyBackup) return capture(tx, c, "verify");
    return finish(tx, c, "completed", "Change completed");
  }
  if (c.state === "backup" || c.state === "verify") {
    const rows = await tx
      .select()
      .from(q)
      .where(and(eq(q.kind, "backup"), eq(q.runKey, captureKey(c))));
    if (rows.some((r) => ["queued", "active", "blocked", "delayed"].includes(r.state))) return;
    if (
      rows.length !== p.preview.devices.length ||
      rows.some((r) => r.state !== "completed" || !["Saved", "Unchanged"].includes(r.note))
    )
      return finish(tx, c, "failed", "Capture failed or interrupted");
    if (c.state === "verify") {
      const fresh = await facts(
        rows.map((r) => r.routerId),
        p.definition.age,
        c.owner,
      );
      let ok = true;
      const devices = await evidence(tx, c, true);
      for (const r of p.preview.devices) {
        const verified = settingsMatch(r.after, fresh.get(r.id)?.content ?? null);
        const actualId = rows.find((x) => x.routerId === r.id)?.taskId;
        const matched = !!actualId && actualId === fresh.get(r.id)?.backup && verified;
        devices.find((x) => x.id === r.id)!.status = matched ? "verified" : "mismatch";
        if (!matched) ok = false;
      }
      (c.snapshots as EvidenceSet[]).push({ name: "Saved configuration check", at: now(), devices });
      return finish(
        tx,
        c,
        ok ? "completed" : "failed",
        ok ? "Saved settings matched" : "Saved settings did not match",
      );
    }
    await record(tx, c, "Pre-change backups saved");
  }
  const { data, template } = await recheck(c);
  if (c.state === "backup") {
    const captures = await tx
      .select()
      .from(q)
      .where(and(eq(q.kind, "backup"), eq(q.runKey, captureKey(c))));
    if (
      data.preview.devices.some(
        (r) => !r.backup || r.backup !== captures.find((x) => x.routerId === r.id)?.taskId,
      )
    )
      throw invalid();
  }
  c.plan = data;
  if (failedCheck(data) || !data.preview.windowOpen) {
    if (p.definition.failure === "hold") {
      c.state = "held";
      await record(tx, c, "Check failed · retry after correcting health, policy or window");
      return;
    }
    return finish(tx, c, "stopped", "Stopped at check");
  }
  if (c.state !== "backup" && p.definition.steps.includes("backup")) return capture(tx, c, "backup");
  await stage(tx, c, template);
}
export async function advance(id: number) {
  try {
    await db.transaction(async (tx) => {
      const [c] = await tx
        .select()
        .from(changes)
        .where(eq(changes.id, id))
        .for("update", { skipLocked: true });
      if (!c) return;
      await step(tx, c);
      if (!done.includes(c.state))
        await tx.update(changes).set({ updatedAt: new Date() }).where(eq(changes.id, id));
    });
  } catch (err) {
    if (!(err instanceof PolicyError)) throw err;
    await db.transaction(async (tx) => {
      const [c] = await tx.select().from(changes).where(eq(changes.id, id)).for("update");
      if (c && !c.paused && ["scheduled", "checking", "backup", "verify"].includes(c.state))
        await finish(tx, c, "invalidated", "Permissions or reviewed plan changed");
    });
  }
}
export async function advanceDue() {
  const rows = await db
    .select({ id: changes.id })
    .from(changes)
    .where(
      and(inArray(changes.state, live), sql`(not paused or state='running')`, lte(changes.due, new Date())),
    )
    .orderBy(changes.updatedAt)
    .limit(50);
  for (const r of rows)
    await advance(r.id).catch(() => log.warn({ changeId: r.id }, "Change will be reconciled on next sweep"));
  if (rows.length) wake();
}
export async function submit(u: Actor, x: SubmitRunbookInput) {
  const due = requestedStart(x.due);
  if (!/^[\w-]{12,80}$/.test(x.requestKey))
    throw new PolicyError("Use a valid future date and a unique request key.", 400);
  const { data } = await render(u.id, x);
  if (data.preview.missing.length || x.fingerprint !== data.preview.fingerprint) throw invalid();
  if (!windowOpen(data.preview.settings.window, due))
    throw new PolicyError("Start inside the maintenance window.");
  const timing = await forecast(u.id, data.preview, due, x.due !== undefined);
  if (
    (x.overlapToken !== undefined || timing.overlaps.length || timing.overlapMore) &&
    timing.overlapToken !== x.overlapToken
  )
    throw new PolicyError(
      "The calendar changed. Preview again to check overlapping requests before submitting.",
    );
  const id = await db.transaction(async (tx) => {
    // Submission pins these devices even for a future start. Serialize with
    // inventory removal between rendering the preview and saving the plan.
    const ids = data.preview.devices.map((device) => device.id);
    const existing = await tx.select({ id: routers.id }).from(routers)
      .where(inArray(routers.id, ids)).orderBy(routers.id).for("share");
    if (existing.length !== ids.length) throw invalid();
    const [c] = await tx
      .insert(changes)
      .values({
        bookId: x.bookId,
        owner: u.id,
        state: x.due ? "scheduled" : "checking",
        sourceId: x.sourceId,
        requestKey: x.requestKey,
        due,
        plan: data,
        snapshots: [],
        history: [],
      })
      .onConflictDoNothing()
      .returning();
    if (!c) throw new PolicyError("Already submitted. Open the existing change.");
    await addSnapshot(tx, c, "Requested");
    await record(tx, c, x.sourceId ? "Recovery requested" : x.due ? "Scheduled" : "Requested", u);
    return c.id;
  });
  if (!x.due) {
    await advance(id);
    wake();
  }
  return { id };
}
export async function instruction(u: Actor, id: number, x: ChangeInstruction) {
  const before = await load(u, id),
    action = x.action;
  // Administrators may stop work, never release, retry or resume on
  // someone else's behalf. Review withdrawal remains requester-only.
  const emergency =
    u.role === "admin" && before.state !== "review" && (action === "cancel" || action === "pause");
  if (before.owner !== u.id && !emergency && !["note", "snapshot"].includes(action)) throw denied();
  if (action === "cancel" && before.state === "review") {
    await decide(u, before.reviewId!, "withdraw", "Cancelled from runbook");
    await advance(id);
    return { id };
  }
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(changes).where(eq(changes.id, id)).for("update");
    if (c.state !== before.state) throw invalid();
    if (action === "note" || action === "snapshot") {
      const text = x.text?.trim();
      if (!text || text.length > (action === "note" ? 500 : 64) || sensitive.test(text))
        throw new PolicyError("Use a short, non-sensitive note or name.", 400);
      if ((c.history as unknown[]).length > 300) throw new PolicyError("History entry limit reached.");
      if (action === "snapshot") {
        const saved = c.snapshots as EvidenceSet[];
        if (saved.length >= 30 || saved.some((s) => s.name === text))
          throw new PolicyError("Choose a unique snapshot name (30 maximum).");
        await addSnapshot(tx, c, text, true);
      }
      return record(tx, c, action === "note" ? "Note added" : "Snapshot recorded", u, text);
    }
    if (done.includes(c.state) || c.state === "review") throw invalid();
    if (action === "retry") {
      if (c.state !== "held" || (c.history as unknown[]).length > 300) throw invalid();
      c.state = "checking";
    } else if (c.state === "running") {
      const [job] = await tx.select().from(jobs).where(eq(jobs.id, c.jobId!)).for("update");
      if (job?.status !== "running") throw invalid();
      const s = job.rollout as RolloutStatus;
      control(s, action, x.batch ?? -1);
      if (action === "cancel") s.paused = false;
      c.paused = s.paused;
      await tx.update(jobs).set({ rollout: s }).where(eq(jobs.id, job.id));
    } else if (action === "cancel") {
      c.paused = false;
      c.state = "cancelled";
    } else if (action === "pause" && !c.paused && c.state !== "held") c.paused = true;
    else if (action === "resume" && c.paused) c.paused = false;
    else throw invalid();
    await record(tx, c, action, u);
  });
  if (action === "cancel" && before.jobId && before.state === "running") await abortWaiting(before.jobId);
  if (action !== "note" && action !== "snapshot") {
    await advance(id);
    wake();
  }
  return { id };
}
