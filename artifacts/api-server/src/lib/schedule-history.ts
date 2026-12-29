import { and, desc, eq, inArray, min, sql } from "drizzle-orm";
import {
  accessRules,
  batchJobsTable as jobs,
  changeReviews as reviews,
  db,
  jobTasksTable as tasks,
  scheduleOccurrences as history,
  schedulesTable as schedules,
  type User,
} from "@workspace/db";
import type {
  OccurrenceStatus,
  ScheduleHistory,
  ScheduleHistoryFilters,
  ScheduleOccurrence,
} from "@workspace/api-zod";
import { historyCapacity } from "./schedule-occurrences.js";

type Evidence = Pick<ScheduleOccurrence, "plannedAt" | "observedAt" | "jobId" | "reviewId"> & {
  decision: string;
  retried: boolean;
  status: string | null;
  failed: number | null;
  review: string | null;
  phase: string | null;
};

// Never render a saved error, policy message, review comment or task output.
// A "running" parent can still be waiting for its very first device task.
export function outcome(row: Evidence, started: boolean): [OccurrenceStatus, string] {
  switch (row.decision) {
    case "missed":
      return [
        "missed",
        "The scheduler advanced past this time during a late check. No separate job was created.",
      ];
    case "deferred":
      return ["deferred", "The scheduler could not finish its check. It did not confirm a dispatch."];
    case "previous":
      return ["skipped", "An earlier job was unfinished when the scheduler checked."];
    case "empty":
      return ["skipped", "No devices matched the schedule."];
    case "window":
      return ["skipped", "The maintenance window was closed when the scheduler checked."];
    case "access":
      return ["skipped", "The owner or target permissions changed. The scheduler disabled this schedule."];
    case "template":
      return ["skipped", "The scheduled template or owner was unavailable or changed."];
    case "targets":
      return ["skipped", "The saved targets changed or were unavailable."];
    case "policy":
      return ["skipped", "A pre-dispatch policy check blocked this occurrence."];
    case "review":
      switch (row.review) {
        case "pending":
          return ["review", "Waiting for another user to review the job."];
        case "approved":
          return ["approved", "Approved. Waiting for the requester to release the job."];
        case "expired":
          return ["expired", "The approval deadline passed before release."];
        case "rejected":
          return ["rejected", "A reviewer declined the request."];
        case "withdrawn":
          return ["withdrawn", "The requester withdrew the request."];
        case "released":
          break;
        default:
          return ["unavailable", "Approval was requested. The decision is unavailable."];
      }
      break;
    case "queued":
      break;
    default:
      return ["unavailable", "The scheduler decision is unavailable."];
  }
  switch (row.status) {
    case "running":
      if (row.phase === "awaiting continue")
        return ["running", "Waiting for confirmation before the next batch."];
      if (row.phase === "delay") return ["running", "Waiting between batches."];
      if (row.phase === "backing up")
        return ["running", "The rollout is backing up devices before execution."];
      if (row.phase === "paused") return ["running", "The rollout is paused."];
      return started
        ? ["running", "Device work started. The job is still open."]
        : ["queued", "Queued. No device task start has been recorded."];
    case "completed":
      return row.failed
        ? ["partial", "The job completed with one or more failed tasks."]
        : ["completed", "The job completed."];
    case "failed":
      return [
        "failed",
        row.phase === "interrupted"
          ? "Execution was interrupted. Verify device state in the job."
          : row.failed
            ? "One or more device tasks failed. See the job for results."
            : "The job stopped before successful completion.",
      ];
    case "cancelled":
      return ["cancelled", "The job was cancelled."];
    default:
      return ["unavailable", "Dispatch was recorded. The job outcome is unavailable."];
  }
}

const pageSize = 10;
export async function scheduleHistory(
  user: Pick<User, "id" | "role">,
  id: number,
  params: ScheduleHistoryFilters,
  day: Intl.DateTimeFormat,
): Promise<ScheduleHistory | null> {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout='4s'`);
      const admin = user.role === "admin";
      // As in the scoped router, explicit device grants do not grant access
      // to Scheduler. Recheck in the snapshot used for links and counts.
      const [allowed] = await tx
        .select({ id: schedules.id })
        .from(schedules)
        .where(
          and(
            eq(schedules.id, id),
            admin
              ? undefined
              : and(
                  eq(schedules.createdBy, user.id),
                  sql`not exists (select 1 from ${accessRules} where ${accessRules.userId}=${user.id})`,
                ),
          ),
        );
      if (!allowed) return null;
      // Only unscoped requesters (or admins) can reach this join. Do not call
      // the approval inbox: it expires reviews as a side effect.
      const rows = await tx
        .select({
          plannedAt: history.plannedAt,
          observedAt: history.observedAt,
          decision: history.decision,
          retried: history.retried,
          jobId: jobs.id,
          status: jobs.status,
          failed: jobs.failedTasks,
          phase: sql<string | null>`${jobs.rollout}->>'phase'`,
          reviewId: reviews.id,
          review: reviews.state,
        })
        .from(history)
        .leftJoin(jobs, and(eq(jobs.id, history.jobId), admin ? undefined : eq(jobs.createdBy, user.id)))
        .leftJoin(
          reviews,
          and(
            eq(reviews.id, history.reviewId),
            eq(reviews.kind, "job"),
            eq(reviews.jobId, history.jobId),
            admin
              ? undefined
              : and(eq(reviews.requester, user.id), sql`jsonb_array_length(${reviews.scope}->'ids')>0`),
          ),
        )
        .where(eq(history.scheduleId, id))
        .orderBy(desc(history.plannedAt))
        .limit(historyCapacity);
      const dated = rows.filter((row) => {
        if (params.planned && row.plannedAt.toISOString() !== params.planned) return false;
        const date = day.format(row.plannedAt);
        return (!params.from || date >= params.from) && (!params.to || date <= params.to);
      });
      // Only open jobs need actual start evidence before filtering. Read task
      // metadata for the other jobs on the returned page, never the whole fleet.
      const starts = new Map<number, Date | null>();
      async function loadStarts(list: Evidence[]) {
        const ids = list.flatMap((r) =>
          r.jobId && r.decision !== "previous" && !starts.has(r.jobId) ? [r.jobId] : [],
        );
        if (!ids.length) return;
        const first = await tx
          .select({ id: tasks.jobId, at: min(tasks.startedAt) })
          .from(tasks)
          .where(inArray(tasks.jobId, ids))
          .groupBy(tasks.jobId);
        for (const r of first) starts.set(r.id, r.at);
      }
      await loadStarts(dated.filter((r) => r.status === "running"));
      const matching = dated
        .map((row) => {
          const [status, reason] = outcome(row, !!(row.jobId && starts.get(row.jobId)));
          return { row, status, reason };
        })
        .filter((item) => !params.status || item.status === params.status);
      const pages = Math.max(1, Math.ceil(matching.length / pageSize));
      const page = Math.min(params.page ?? 1, pages);
      const entries = matching.slice((page - 1) * pageSize, page * pageSize);
      await loadStarts(entries.map((e) => e.row));
      const items = entries.map(({ row, status, reason }) => {
        const { plannedAt, observedAt, jobId, reviewId } = row;
        const previous = row.decision === "previous";
        const startedAt = !previous && jobId ? (starts.get(jobId) ?? null) : null;
        const delay = Math.floor((+observedAt - +plannedAt) / 1000);
        const late =
          delay > 30 && status !== "missed"
            ? ` The scheduler checked ${delay} seconds after the planned time.`
            : "";
        const retry = row.retried ? " An earlier scheduler check failed." : "";
        const wait = startedAt ? Math.floor((+startedAt - +observedAt) / 1000) : 0;
        const taskDelay =
          wait > 30
            ? ` The first task started ${wait} seconds after the check${row.review === "released" ? ", including approval and release" : ""}.`
            : "";
        return {
          plannedAt,
          observedAt,
          startedAt,
          status,
          explanation: reason + late + retry + taskDelay,
          jobId,
          reviewId,
          previous,
        };
      });
      return {
        items,
        page,
        pages,
        pageSize,
        total: matching.length,
        retainedFrom: rows.at(-1)?.plannedAt ?? null,
        capacity: historyCapacity,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
