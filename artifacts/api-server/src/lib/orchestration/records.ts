import {
  db,
  changes,
  changeReviews as reviews,
  batchJobsTable as jobs,
  jobTasksTable as tasks,
  workQueue as q,
  runbooks,
  auditLogTable,
  alertEventsTable,
} from "@workspace/db";
import { eq, and, desc, inArray, sql } from "drizzle-orm";
import type {
  ChangeRecord,
  ChangeSummary,
  ChangeEvent,
  ChangeEvidence,
  EvidenceSet,
  RolloutStatus,
} from "@workspace/api-zod";
import { denied, type Actor } from "../governance/access.js";
import type { Tx } from "../operations/queue.js";
import { captureKey, version, type Stored, type Change, facts } from "./plan.js";
export const now = () => new Date().toISOString();
export const summary = (c: Change): ChangeSummary => {
  const p = c.plan as Stored;
  return {
    id: c.id,
    title: p.definition.title,
    version: p.version,
    owner: c.owner,
    bookId: c.bookId,
    sourceId: c.sourceId ?? undefined,
    jobId: c.jobId ?? undefined,
    reviewId: c.reviewId ?? undefined,
    state: c.state,
    paused: c.paused,
    due: c.due.toISOString(),
    createdAt: c.createdAt.toISOString(),
    ids: p.preview.devices.map((r) => r.id),
  };
};
export const visibleChanges = (u: Actor) => u.role === "admin" ? undefined : eq(changes.owner, u.id);
const pageSize = 30;
// Greek capital sigma lowers to a different letter at the end of a word, so
// part of a word would not match the whole one.
const fold = (text: string) => text.toLowerCase().replaceAll("ς", "σ");
// Search every visible change, then cut the page. Compare here, not in SQL: the
// database's lower() can skip non-Latin letters. One snapshot covers both reads.
async function search(u: Actor, page: number, q: string) {
  const text = fold(q);
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      const titles = await tx
        .select({ id: changes.id, title: sql<string>`${changes.plan}->'definition'->>'title'` })
        .from(changes)
        .where(visibleChanges(u))
        .orderBy(desc(changes.id));
      const start = (page - 1) * pageSize;
      const ids = titles
        .filter((c) => fold(`#${c.id} ${c.title}`).includes(text))
        .slice(start, start + pageSize + 1)
        .map((c) => c.id);
      if (!ids.length) return [];
      return tx
        .select()
        .from(changes)
        .where(and(visibleChanges(u), inArray(changes.id, ids)))
        .orderBy(desc(changes.id));
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
// `more` only says whether another visible page follows. No totals.
export async function list(u: Actor, page: number, focus?: number, q?: string) {
  if (focus) await load(u, focus);
  const books = await db.select().from(runbooks).where(eq(runbooks.owner, u.id)).orderBy(desc(runbooks.id));
  const rows = q
    ? await search(u, page, q)
    : await db
        .select()
        .from(changes)
        .where(visibleChanges(u))
        .orderBy(...(focus ? [desc(eq(changes.id, focus))] : []), desc(changes.id))
        .limit(pageSize + 1)
        .offset((page - 1) * pageSize);
  return {
    books: books.map(version),
    changes: rows.slice(0, pageSize).map(summary),
    more: rows.length > pageSize,
  };
}
export async function load(u: Actor, id: number) {
  const [c] = await db.select().from(changes).where(eq(changes.id, id));
  if (!c || (c.owner !== u.id && u.role !== "admin")) throw denied();
  return c;
}
export async function evidence(tx: Tx | typeof db, c: Change, refresh = false): Promise<ChangeEvidence[]> {
  const d = (c.plan as Stored).preview.devices;
  const live = refresh
    ? await facts(
        d.map((r) => r.id),
        (c.plan as Stored).definition.age,
        c.owner,
      )
    : null;
  const rows = c.jobId
    ? await tx
        .select({ id: tasks.routerId, status: tasks.status })
        .from(tasks)
        .where(eq(tasks.jobId, c.jobId))
    : [];
  const captures = ["backup", "verify"].includes(c.state)
    ? await tx
        .select({ id: q.routerId, status: q.state, note: q.note })
        .from(q)
        .where(and(eq(q.kind, "backup"), eq(q.runKey, captureKey(c))))
    : [];
  return d.map((r) => {
    const f = live?.get(r.id),
      capture = captures.find((x) => x.id === r.id);
    return {
      id: r.id,
      batch: r.batch,
      health: f?.health ?? r.health,
      policy: f?.policy ?? r.policy,
      backup: live ? f?.backup : r.backup,
      status: capture
        ? `${c.state}: ${capture.note || capture.status}`
        : (rows.find((t) => t.id === r.id)?.status ?? c.state),
    };
  });
}
export async function detail(u: Actor, id: number): Promise<ChangeRecord> {
  const c = await load(u, id);
  const [job] = c.jobId
    ? await db.select({ rollout: jobs.rollout }).from(jobs).where(eq(jobs.id, c.jobId))
    : [];
  const [review] = c.reviewId ? await db.select().from(reviews).where(eq(reviews.id, c.reviewId)) : [];
  const rollout = job?.rollout as RolloutStatus | undefined;
  return {
    summary: summary(c),
    plan: (c.plan as Stored).preview,
    history: c.history as ChangeEvent[],
    snapshots: c.snapshots as EvidenceSet[],
    devices: await evidence(db, c),
    events: rollout?.events ?? [],
    phase: rollout?.phase,
    batch: rollout?.batch,
    review: review?.state,
    reviewer: review?.reviewer ?? undefined,
    expires: review?.expiresAt.toISOString(),
    decided: review?.decidedAt?.toISOString(),
    released: review?.releasedAt?.toISOString(),
  };
}
// Positive field selection, not pattern replacement. No operator free text,
// commands, output, device names/addresses or input values in the export.
export function report(r: ChangeRecord) {
  const { title, ...summary } = r.summary;
  return {
    summary,
    templateRevision: r.plan.revision,
    steps: r.plan.steps,
    review: r.review,
    reviewer: r.reviewer,
    expires: r.expires,
    decided: r.decided,
    released: r.released,
    phase: r.phase,
    batch: r.batch,
    devices: r.devices,
    history: r.history.map(({ at, label, actor }) => ({ at, label, actor })),
    snapshots: r.snapshots.map(({ at, devices }, i) => ({ at, index: i + 1, devices })),
  };
}
export async function record(tx: Tx, c: Change, label: string, u?: Actor, note?: string) {
  const history = c.history as ChangeEvent[];
  history.push({ at: now(), label, actor: u?.id, note });
  await tx
    .update(changes)
    .set({
      history,
      state: c.state,
      paused: c.paused,
      plan: c.plan,
      jobId: c.jobId,
      reviewId: c.reviewId,
      snapshots: c.snapshots,
      updatedAt: new Date(),
    })
    .where(eq(changes.id, c.id));
  await tx.insert(auditLogTable).values({
    action: "change." + label.toLowerCase().replace(/[^a-z]+/g, "_"),
    resourceType: "change",
    resourceName: `Change #${c.id}`,
    resourceId: String(c.id),
    username: u?.username ?? "system",
    userId: u?.id,
    details: { state: c.state, jobId: c.jobId, reviewId: c.reviewId },
  });
}
export async function notify(tx: Tx, c: Change) {
  await tx.insert(alertEventsTable).values({
    ruleName: "Runbook inbox",
    entityKey: `change:${c.id}`,
    eventType: "fleet_change",
    status: "sent",
    subject: `Change #${c.id} · ${c.state}`,
    message: "Open the change record for evidence and next steps.",
  });
}
