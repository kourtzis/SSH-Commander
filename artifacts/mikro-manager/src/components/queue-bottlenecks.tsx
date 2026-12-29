import { useEffect, useState } from "react";
import { ChevronRight, ListFilter } from "lucide-react";
import type { OperationsPage } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";

const advice: Record<string, string> = {
  paused: "Review the queue pause in Limits. Work already active may finish.",
  interrupted:
    "Check Interrupted. Verify the device and previous worker before deciding whether to clear it.",
  busy: "Check Active for this device. A terminal also holds a device slot.",
  global: "Check Active to see which work occupies fleet slots.",
  group: "Review the cap in Limits. Each active device counts toward every group it belongs to.",
  backup: "Check active backups. Up to eight backup slots can be used at once.",
  upgrade: "Check active upgrades. Up to three upgrade slots can be used at once.",
  "run-paused": "Review the job or change that was paused.",
  continue: "Open the job and review the previous batch before deciding whether to continue.",
  delay: "Open the job to check the configured delay between batches.",
  previous: "Open the job to review the earlier batch.",
  preparing: "Review the remaining pre-change backups in the job.",
  window: "Check the job’s maintenance window. A closed window can stop the run.",
  stopping: "Review the parent run. The worker still needs to finish processing this item.",
  clear: "No current claim rule blocks these items. Check worker health if they keep waiting.",
  unknown: "Check the device, group membership and parent run, then refresh.",
};
function elapsed(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "unknown";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60),
    hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

export function QueueBottlenecks({
  data,
  reason,
  select,
  updated,
  failed,
}: {
  data: OperationsPage;
  reason?: string;
  select: (reason?: string) => void;
  updated: number;
  failed: boolean;
}) {
  const [expanded, expand] = useState(false);
  const [expired, expire] = useState(false);
  const snapshot = data.observation;
  // Include the time spent building the snapshot. Do not compare the
  // workstation's wall clock to the server's time.
  const serverAge = snapshot ? Date.parse(data.status.generatedAt) - Date.parse(snapshot.observedAt) : 0;
  useEffect(() => {
    const remaining = 20000 - (Date.now() - updated) - Math.max(0, serverAge);
    expire(remaining <= 0);
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => expire(true), remaining);
    return () => window.clearTimeout(timer);
  }, [updated, serverAge]);
  const reasons = snapshot?.reasons ?? [];
  const selected = reasons.find((r) => r.key === reason);
  const time = snapshot && new Date(snapshot.observedAt);
  const stale = expired || failed || !time || !Number.isFinite(serverAge) || Math.abs(serverAge) >= 20000;
  const unavailable = !snapshot || snapshot.unavailable;
  const visible = expanded ? reasons : reasons.slice(0, 4);
  return (
    <section aria-labelledby="bottlenecks" className="space-y-3 border-b pb-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="bottlenecks" className="flex items-center gap-2 text-base font-semibold">
          <ListFilter className="size-4 text-primary" aria-hidden /> Queue bottlenecks
        </h2>
        {snapshot && (
          <p className="tabular-nums">
            {snapshot.waiting} waiting · {snapshot.used} / {data.limits.global} fleet slots in use
          </p>
        )}
      </div>
      {snapshot && (
        <p className="text-muted-foreground">
          {time && Number.isFinite(+time) ? (
            <>
              Observed <time dateTime={snapshot.observedAt}>{time.toLocaleTimeString()}</time>
            </>
          ) : (
            "Observation time unknown"
          )}
          {" · "}First reason per item, across all pages. Oldest wait is time since queue entry.
        </p>
      )}
      {(unavailable ||
        stale ||
        !!snapshot?.staleReservations ||
        snapshot?.membershipUnknown ||
        data.status.worker !== "Healthy") && (
        <div role="status" className="space-y-1 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3">
          {unavailable && (
            <p>{snapshot?.unavailable ?? "Queue explanations unavailable. Refresh to check again."}</p>
          )}
          {snapshot && stale && <p>Stale observation. Refresh before relying on these counts.</p>}
          {!!snapshot?.staleReservations && (
            <p>
              Active reservations with stale or missing heartbeats: {snapshot.staleReservations}. They still
              count toward limits.
            </p>
          )}
          {snapshot?.membershipUnknown && (
            <p>Group membership unavailable. Unconfirmed waits are marked unknown.</p>
          )}
          {data.status.worker !== "Healthy" && (
            <p>Worker sweep missing, failed or stale. These checks do not confirm dispatch.</p>
          )}
        </div>
      )}
      {!unavailable &&
        (reasons.length ? (
          <div className="grid gap-2 md:grid-cols-2">
            {visible.map((r) => (
              <button
                type="button"
                key={r.key}
                aria-pressed={reason === r.key}
                onClick={() => select(reason === r.key ? undefined : r.key)}
                className="flex min-h-14 items-center gap-3 rounded-lg border bg-background/50 px-3 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-primary/10"
              >
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <span className="block font-medium">
                    {r.label}
                    {r.resource && ` · ${r.resource}`}
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    Oldest {elapsed(r.oldestSeconds)}
                    {r.limit !== undefined && ` · ${r.used} / ${r.limit} in use`}
                  </span>
                </span>
                <span className="font-semibold tabular-nums">
                  {r.count}
                  <span className="sr-only"> waiting</span>
                </span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </button>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground">No work is waiting.</p>
        ))}
      {reasons.length > 4 && (
        <Button variant="ghost" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? "Show fewer reasons" : `Show all ${reasons.length} reasons`}
        </Button>
      )}
      {reason && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3">
          <div className="min-w-0 flex-1 basis-52 [overflow-wrap:anywhere]">
            <p role="status" className="font-medium">
              {selected
                ? `Filtered by ${selected.label}${selected.resource ? ` · ${selected.resource}` : ""} (${selected.count})`
                : unavailable
                  ? "Reason filter unavailable"
                  : "No items still match this reason."}
            </p>
            {selected && <p className="text-muted-foreground">{advice[reason.split(":")[0]]}</p>}
          </div>
          <Button variant="outline" onClick={() => select()}>
            Clear reason
          </Button>
        </div>
      )}
    </section>
  );
}
