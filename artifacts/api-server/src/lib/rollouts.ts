// Durable device workers advance batches; operator controls still serialize
// against the same parent row and never interrupt another run.
import { wake } from "./operations/queue.js";
import { and, eq } from "drizzle-orm";
import { db, batchJobsTable as jobs, type User } from "@workspace/db";
import type { RolloutStatus, RolloutControl } from "@workspace/api-zod";
import { interactiveSessions } from "./interactive-session.js";
import { stuckPrompts } from "./stuck-prompts.js";
import { control, PolicyError } from "./rollout-policy.js";
const running = (id: number) => and(eq(jobs.id, id), eq(jobs.status, "running"));
// Serialize operator commands with dispatch decisions. Never hold a row
// lock over an SSH session, an input prompt, a delay or a backup.
async function transition(id: number, change: (s: RolloutStatus, owner: number) => void) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ state: jobs.rollout, owner: jobs.createdBy, key: jobs.launchKey })
      .from(jobs)
      .where(running(id))
      .for("update");
    if (!row?.state) throw new PolicyError("Rollout not running.");
    if (row.key?.startsWith("change:"))
      throw new PolicyError("Use the linked change record to control this run.");
    const state = row.state as RolloutStatus;
    const before = JSON.stringify(state);
    change(state, row.owner);
    if (before !== JSON.stringify(state)) await tx.update(jobs).set({ rollout: state }).where(running(id));
    return state;
  });
}
export async function command(id: number, actor: User, input: RolloutControl) {
  const state = await transition(id, (s, owner) => {
    if (actor.role !== "admin" && actor.id !== owner) throw new PolicyError("Not your rollout.", 403);
    control(s, input.action, input.batch);
  });
  if (state.cancelled) await abortWaiting(id);
  wake();
}
export async function abortWaiting(id: number) {
  // The registry already owns the prompt while onPark is still persisting
  // waiting_input. Don't wait for that DB update before closing the stream.
  for (const t of stuckPrompts.list()) {
    if (t.jobId === id) stuckPrompts.abort(t.taskId, "Rollout cancelled");
  }
  if (interactiveSessions.hasJob(id)) await interactiveSessions.cleanupJob(id);
}
