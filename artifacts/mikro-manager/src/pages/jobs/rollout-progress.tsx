import { useState } from "react";
import { Link } from "wouter";
import { controlRollout, type BatchJobWithTasks, type RolloutControl } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/confirm-dialog";
import { windowLabel } from "./rollout-settings";

export function RolloutProgress({ job, refresh }: { job: BatchJobWithTasks; refresh: () => unknown }) {
  const s = job.rollout!,
    confirm = useConfirm();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function act(action: RolloutControl["action"]) {
    if (
      action === "cancel" &&
      !(await confirm({
        title: "Cancel rollout?",
        description: "Stop further dispatches. Already sent commands may finish. This does not undo changes.",
        confirmLabel: "Cancel rollout",
        variant: "destructive",
      }))
    )
      return;
    setError("");
    setBusy(true);
    try {
      await controlRollout(job.id, { action, batch: s.batch });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }
  const count = (...statuses: string[]) => job.tasks.filter((t) => statuses.includes(t.status)).length;
  return (
    <section className="glass-panel border rounded-xl p-4 space-y-3 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <h2 className="font-semibold text-lg">
          {s.settings.strategy} rollout · Batch {s.batch} of {s.batches}
        </h2>
        <Link className="underline" href="/jobs/templates">
          Job Templates
        </Link>
      </div>
      <p role="status" className="font-medium">
        {s.cancelled && job.status === "running"
          ? "Cancellation requested"
          : s.paused
            ? "Paused before next dispatch"
            : s.phase}
        {s.readyAt && ` · Next start no earlier than ${new Date(s.readyAt).toLocaleString()}`}
      </p>
      <p className="text-muted-foreground">
        Revision {s.revision} · {windowLabel(s.settings.window)} · Stop at {s.settings.stopAt} failures
      </p>
      <p>
        {count("waiting_input")} waiting for input · {count("failed", "needs_attention")} failed ·{" "}
        {count("pending", "skipped")} unstarted
      </p>
      {s.changeId && (
        <p>
          <Link className="underline" href={`/changes/${s.changeId}`}>
            View progress and controls for change #{s.changeId}
          </Link>
        </p>
      )}
      {s.stopReason && <p role="status">{s.stopReason}</p>}
      {job.status === "running" && !s.changeId && !s.stopReason && !s.cancelled && (
        <div className="flex flex-wrap gap-2">
          {s.phase === "awaiting continue" && !s.paused && (
            <Button disabled={busy} onClick={() => act("continue")}>
              Continue to batch {s.batch + 1}
            </Button>
          )}
          <Button disabled={busy} variant="outline" onClick={() => act(s.paused ? "resume" : "pause")}>
            {s.paused ? "Resume" : "Pause"}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => act("cancel")}>
            Cancel rollout
          </Button>
        </div>
      )}
      {job.status === "scheduled" && (
        <Link href="/scheduler" className="underline">
          Manage schedule
        </Link>
      )}
      {error && <p role="alert">{error}</p>}
      <p>{s.events.at(-1)}</p>
      <details>
        <summary className="cursor-pointer">Rollout history</summary>
        <ol className="max-h-52 overflow-auto text-muted-foreground">
          {s.events.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ol>
      </details>
    </section>
  );
}
