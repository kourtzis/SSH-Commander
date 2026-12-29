import { createHash } from "node:crypto";
import type { BatchJob, JobTask, RouterDevice } from "@workspace/db";

type Attempt = Pick<
  JobTask,
  "id" | "routerId" | "routerName" | "routerIp" | "status" | "resolvedScript" | "unreachable"
> & { claimed: boolean };
type Device = Pick<RouterDevice, "id" | "ipAddress" | "sshPort" | "name" | "credentialProfileId">;

// Only original outcomes can supply targets. In particular a group ID, an
// uploaded spreadsheet, or a client-provided target list never grants eligibility.
export function planRetry(
  source: Pick<
    BatchJob,
    "id" | "scriptCode" | "retryCount" | "retryBackoffSeconds" | "autoConfirm" | "timeoutSeconds"
  >,
  tasks: Attempt[],
  current: Device[],
  busy: Set<number>,
  actorId: number,
) {
  const byId = new Map(current.map((r) => [r.id, r]));
  const seen = new Set<number>();
  const duplicates = new Set<number>();
  for (const task of tasks) {
    if (seen.has(task.routerId)) duplicates.add(task.routerId);
    seen.add(task.routerId);
  }
  const revision = createHash("sha256").update(
    JSON.stringify([
      source.id,
      actorId,
      source.scriptCode,
      source.autoConfirm,
      source.timeoutSeconds,
      source.retryCount,
      source.retryBackoffSeconds,
    ]),
  );
  const devices = tasks.map((task) => {
    const router = byId.get(task.routerId);
    let exclusion: string | null = null;
    if (task.status === "success") exclusion = "Already succeeded";
    else if (task.status === "needs_attention") exclusion = "Completed with warnings — inspect output";
    else if (task.status !== "failed") exclusion = "Not a finished failure";
    else if (duplicates.has(task.routerId)) exclusion = "Ambiguous original outcomes";
    else if (task.claimed) exclusion = "Already retried — review the newer run";
    else if (!router) exclusion = "Removed or unavailable";
    else if (router.ipAddress !== task.routerIp) exclusion = "Device address changed";
    else if (busy.has(task.routerId)) exclusion = "Another operation is active";
    else if (!task.resolvedScript?.trim() || /\{\{[^{}]+\}\}/.test(task.resolvedScript))
      exclusion = "Original commands unavailable or unresolved";
    const device = {
      taskId: task.id,
      name: router?.name ?? task.routerName,
      address: task.routerIp,
      unreachable: task.status === "failed" && task.unreachable === true,
      exclusion,
    };
    revision.update(
      JSON.stringify([
        device,
        task.routerId,
        task.resolvedScript,
        router?.sshPort,
        router?.credentialProfileId,
      ]),
    );
    return device;
  });
  return { revision: revision.digest("hex"), devices };
}

export function selectedTasks(plan: ReturnType<typeof planRetry>, mode: "failed" | "unreachable") {
  return new Set(
    plan.devices.filter((d) => !d.exclusion && (mode === "failed" || d.unreachable)).map((d) => d.taskId),
  );
}
