import { Link } from "wouter";
import type { Proposal } from "@workspace/api-client-react";
import { windowLabel } from "../jobs/rollout-settings";
import { DiffViewer } from "@/components/fleet/diff-viewer";
export const panel = "min-w-0 space-y-4 rounded-xl border bg-card/70 p-4 sm:p-5";
export const muted = "text-sm text-muted-foreground";
export const textLink = "font-medium underline underline-offset-4 hover:text-primary";
// A stable ref moves focus when a step replaces its trigger, not on polling renders.
export function focusStep(element: HTMLElement | null) {
  element?.focus();
}
export const finished = [
  "completed",
  "failed",
  "stopped",
  "cancelled",
  "rejected",
  "withdrawn",
  "expired",
  "invalidated",
];
export function problem(e: unknown) {
  return (
    (e as { data?: { error?: string } })?.data?.error ??
    "Could not save this action. Refresh the record and try again."
  );
}
export function Status({ state }: { state: string }) {
  return (
    <span
      className={
        "inline-block rounded-md px-2 py-1 text-xs font-semibold capitalize " +
        (state === "completed" || state === "reachable"
          ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
          : finished.includes(state) || state === "held" || state === "unreachable"
            ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
            : "bg-primary/10 text-foreground")
      }
    >
      {state}
    </span>
  );
}
export function ProposalView({ plan, focus = false }: { plan: Proposal; focus?: boolean }) {
  const s = plan.settings;
  return (
    <section
      className={panel}
      aria-label="Change proposal"
      tabIndex={focus ? -1 : undefined}
      ref={focus ? focusStep : undefined}
    >
      <div>
        <h2 className="font-semibold">
          {plan.templateName} · revision {plan.revision}
        </h2>
        <p className={muted}>
          {plan.devices.length} devices · {s.strategy} · stop after {s.stopAt} failure(s) ·{" "}
          {windowLabel(s.window)}
        </p>
      </div>
      <ol className="flex flex-wrap gap-2">
        {plan.steps.map((st, i) => (
          <li key={st} className="rounded-md border bg-muted/50 px-2.5 py-1 text-sm">
            {i + 1}. {st}
          </li>
        ))}
      </ol>
      <p className="text-sm">
        Independent approval and requester release required.{" "}
        {s.preBackup ? "Per-batch backup required. " : ""}
        {s.requireContinue ? "Confirm each new batch. " : ""}
        {s.validateContains && `Expect output: ${s.validateContains}`}
      </p>
      <div className="text-sm space-y-1 border-l-2 border-amber-500 pl-3">
        {plan.warnings.map((w) => (
          <p key={w}>{w}</p>
        ))}
        {!plan.windowOpen && <p>Window closed at preview. Schedule inside the allowed window.</p>}
      </div>
      {plan.missing.length > 0 && (
        <ul role="alert" className="text-sm text-destructive">
          {plan.missing.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <Link className={textLink} href={"/topology?devices=" + plan.devices.map((d) => d.id).join(",")}>
        Locate these devices
      </Link>
      <p className={muted}>
        − Last saved setting · + Proposed setting. These are projections, not a live device read.
      </p>
      {plan.devices.map((r) => (
        <div className="space-y-1 min-w-0" key={r.id}>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/routers/${r.id}`} className={textLink}>
              {r.name}
            </Link>
            <span className={muted + " min-w-0 wrap-anywhere"}>
              {r.address} · {r.site || "Unassigned"} · Batch {r.batch} · {r.health} · Policy: {r.policy}
            </span>
          </div>
          {r.backup && (
            <Link href={`/backups?backup=${r.backup}`} className={"text-sm " + textLink}>
              Backup #{r.backup}
            </Link>
          )}
          {r.after ? (
            <DiffViewer
              className="max-w-full overflow-x-auto dark:text-foreground text-white"
              diff={
                r.before === r.after
                  ? ""
                  : r.before
                      .split("\n")
                      .map((l) => "- " + l)
                      .join("\n") +
                    "\n" +
                    r.after
                      .split("\n")
                      .map((l) => "+ " + l)
                      .join("\n")
              }
            />
          ) : (
            <p>Cannot render proposal.</p>
          )}
        </div>
      ))}
    </section>
  );
}
