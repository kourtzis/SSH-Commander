import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { AlarmClock, RefreshCw } from "lucide-react";
import {
  getGetExceptionDeadlinesQueryKey,
  useGetExceptionDeadlines,
  type ExceptionDeadline,
  type ExceptionDeadlinePage,
  type GetExceptionDeadlinesParams,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { selectStyle } from "@/components/fleet/health-lists";

const week = 7 * 86400000;
const labels = {
  recheck: "Recheck needed · expired or superseded evidence",
  missing: "No check for this revision",
  unknown: "Unknown · review needed",
  compliant: "Compliant",
  noncompliant: "Noncompliant · review needed",
  exempt: "Exempt at last check",
};
const utc = (value: string) => value.replace("T", " ").replace(/(\.000)?Z$/, " UTC");

// Use both clocks conservatively. Hide the old result at a boundary, even
// during a slow or failed refresh. A clock ahead must not cause a fetch loop.
function useReviewClock(data: ExceptionDeadlinePage | undefined, updated: number, reload: () => void) {
  const [tick, setTick] = useState(Date.now);
  const notified = useRef<number | null>(null);
  const now = Math.max(tick, Date.now());
  const elapsed = Math.max(0, now - updated);
  const asOf = data ? Math.max(now, Date.parse(data.asOf) + elapsed) : now;
  const boundaries = data
    ? [
        data.nextExpiry,
        ...data.items.flatMap((row) => [
          row.status === "upcoming" ? row.until : null,
          ["exempt", "compliant", "noncompliant"].includes(row.check) ? row.validUntil : null,
        ]),
      ]
    : [];
  const deadline = Math.min(...boundaries.map((t) => Date.parse(t ?? "")).filter(Number.isFinite));
  const highlight = Math.min(
    ...(data?.items ?? []).map((r) => Date.parse(r.until) - week).filter((t) => t > asOf),
  );
  const overdue = deadline <= asOf;
  useEffect(() => {
    if (!data) return;
    if (overdue) {
      if (notified.current !== deadline) {
        notified.current = deadline;
        void reload();
      }
      return;
    }
    notified.current = null;
    const next = Math.min(deadline, highlight);
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setTick(Date.now()), Math.min(next - asOf, 2147483647));
    return () => window.clearTimeout(timer);
  }, [data, asOf, deadline, highlight, overdue, reload]);
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState === "hidden") return;
      setTick(Date.now());
      void reload();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("pageshow", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("pageshow", wake);
    };
  }, [reload]);
  return { asOf, overdue };
}

function DeadlineRow({ row, now, zone }: { row: ExceptionDeadline; now: number; zone: string }) {
  const expired = row.status === "expired" || Date.parse(row.until) <= now;
  const soon = !expired && Date.parse(row.until) - now <= week;
  const local =
    zone === "UTC"
      ? null
      : new Intl.DateTimeFormat(undefined, {
          timeZone: zone,
          dateStyle: "medium",
          timeStyle: "long",
        }).format(new Date(row.until));
  return (
    <li className="p-4 sm:p-5 grid items-center gap-4 xl:grid-cols-[1fr_1fr_1fr_auto] text-sm break-words">
      <div className="space-y-1 min-w-0">
        <p className="font-semibold text-base">
          {row.device} <span className="font-normal text-sm text-muted-foreground">#{row.routerId}</span>
        </p>
        <p>
          {row.policy} · #{row.policyId} · revision {row.revision}
        </p>
      </div>
      <div className="space-y-1">
        <strong
          className={
            expired
              ? "text-rose-300 [.light_&]:text-rose-800"
              : soon
                ? "text-amber-300 [.light_&]:text-amber-800"
                : ""
          }
        >
          {expired ? "Expired" : soon ? "Due within 7 days" : "Upcoming"}
        </strong>
        <time dateTime={row.until} className="block tabular-nums">
          {utc(row.until)}
        </time>
        {local && (
          <p className="text-muted-foreground">
            {local} · {zone}
          </p>
        )}
        {!expired && !row.effective && <p>Another entry takes precedence for this device.</p>}
      </div>
      <div className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">Latest policy check</p>
        <p>{labels[row.check]}</p>
        {row.checkedAt && (
          <time dateTime={row.checkedAt} className="block text-muted-foreground">
            {utc(row.checkedAt)}
          </time>
        )}
      </div>
      <Button asChild variant="outline" className="justify-self-start">
        <Link
          href={`/governance?tab=policies&policy=${row.policyId}&revision=${row.revision}`}
          aria-label={`Review policy ${row.policy}, revision ${row.revision} for ${row.device}`}
        >
          Review policy
        </Link>
      </Button>
    </li>
  );
}

const defaults = { state: "upcoming", page: 1, zone: "UTC" } as const;
export function ExceptionDeadlines({ viewerId }: { viewerId: number }) {
  const [filters, setFilters] = useState<GetExceptionDeadlinesParams>(defaults);
  const { state, from, to, zone = "UTC", policyId } = filters;
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const invalid = !!(from && to && from > to);
  const query = useGetExceptionDeadlines(filters, {
    query: {
      queryKey: [...getGetExceptionDeadlinesQueryKey(filters), viewerId],
      enabled: !invalid,
      retry: false,
      gcTime: 0,
      refetchOnMount: "always",
      refetchOnWindowFocus: false,
      refetchInterval: 30000,
      // Only reuse the policy choices while switching filters, not result rows.
      placeholderData: (previous) => previous,
    },
  });
  const { data, isError, isFetching, isPaused, isPlaceholderData, refetch } = query;
  const ready = !invalid && !isError && !isPlaceholderData;
  const reload = useCallback(() => {
    if (!invalid) void refetch({ cancelRefetch: false });
  }, [invalid, refetch]);
  const { asOf, overdue } = useReviewClock(ready ? data : undefined, query.dataUpdatedAt, reload);
  const change = (patch: GetExceptionDeadlinesParams) => setFilters((f) => ({ ...f, page: 1, ...patch }));
  const policies = isError ? [] : (data?.policies ?? []);
  const missing = !!policyId && !policies.some((p) => p.id === policyId);
  const counts = ready && !overdue && !isPaused ? data : undefined;

  return (
    <section className="space-y-4" aria-labelledby="exception-title">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div>
          <h2 id="exception-title" className="flex items-center gap-2 text-xl font-semibold">
            <AlarmClock className="size-5 text-primary" />
            Exception deadlines
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Current policy revisions only. Expiry and the latest check are separate.
          </p>
        </div>
        <Button variant="outline" disabled={invalid || isFetching} onClick={reload}>
          <RefreshCw />
          Refresh
        </Button>
      </div>
      <Card className="glass-panel p-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-[1.5fr_1fr_1fr_1fr] text-sm [&_label]:grid [&_label]:gap-1 [&_label]:min-w-0">
        <label>
          Policy
          <select
            className={selectStyle}
            value={policyId ?? ""}
            onChange={(e) => change({ policyId: Number(e.target.value) || undefined })}
          >
            <option value="">All policies</option>
            {missing && <option value={policyId}>Policy #{policyId}</option>}
            {policies.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · #{p.id}
              </option>
            ))}
          </select>
        </label>
        {(["from", "to"] as const).map((key) => (
          <label key={key}>
            {key === "from" ? "From date" : "Through date"}
            <Input
              type="date"
              className="min-w-0 block [color-scheme:dark] [.light_&]:[color-scheme:light]"
              value={filters[key] ?? ""}
              aria-invalid={invalid}
              onChange={(e) => change({ [key]: e.target.value || undefined })}
            />
          </label>
        ))}
        <label>
          Dates in
          <select className={selectStyle} value={zone} onChange={(e) => change({ zone: e.target.value })}>
            <option value="UTC">UTC</option>
            {local !== "UTC" && <option value={local}>{local} (local)</option>}
          </select>
        </label>
      </Card>
      <div className="flex gap-2 items-center flex-wrap" role="group" aria-label="Exception status">
        {(["upcoming", "expired"] as const).map((mode) => (
          <Button
            key={mode}
            aria-pressed={state === mode}
            variant={state === mode ? "secondary" : "outline"}
            className={state === mode ? "border border-primary font-semibold" : ""}
            onClick={() => change({ state: mode })}
          >
            {mode === "upcoming" ? "Upcoming" : "Expired"}
            {counts ? ` (${counts[mode]})` : ""}
          </Button>
        ))}
        <Button variant="ghost" onClick={() => setFilters(defaults)}>
          Reset filters
        </Button>
      </div>
      {invalid ? (
        <p role="alert">Choose a start date no later than the end date.</p>
      ) : isError || isPaused ? (
        <p role="alert">Could not verify current exceptions. Check access and connection, then refresh.</p>
      ) : overdue ? (
        <p role="status">
          A deadline was reached. {isFetching ? "Rechecking…" : "Check your clock and refresh."}
        </p>
      ) : !data || isPlaceholderData || isFetching ? (
        <p role="status">Checking deadlines…</p>
      ) : (
        <>
          <p role="status" className="text-sm text-muted-foreground">
            {state === "upcoming" ? "Earliest first." : "Most recent first."} Updated{" "}
            {utc(data.asOf).replace(/\.\d+ UTC$/, " UTC")}.
            {data.omitted > 0 &&
              ` ${data.omitted} excluded: device or baseline unavailable, or no longer a member.`}
          </p>
          {!data.items.length ? (
            <Card className="glass-panel p-6 text-sm">
              {missing
                ? "This policy no longer has current exceptions."
                : `No ${state} exceptions match these filters.`}
            </Card>
          ) : (
            <Card className="glass-panel">
              <ul className="divide-y divide-border">
                {data.items.map((row) => (
                  <DeadlineRow
                    key={`${row.policyId}-${row.revision}-${row.position}`}
                    row={row}
                    zone={zone}
                    now={asOf}
                  />
                ))}
              </ul>
            </Card>
          )}
          {data.pages > 1 && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Button
                variant="outline"
                disabled={data.page === 1}
                onClick={() => change({ page: data.page - 1 })}
              >
                Previous
              </Button>
              <span>
                Page {data.page} of {data.pages}
              </span>
              <Button
                variant="outline"
                disabled={data.page >= data.pages}
                onClick={() => change({ page: data.page + 1 })}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
