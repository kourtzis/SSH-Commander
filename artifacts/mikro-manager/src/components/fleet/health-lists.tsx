import { Fragment, useEffect, useState } from "react";
import { Link, useParams, useSearch } from "wouter";
import {
  getListFleetIssuesQueryKey,
  useListFleetIssues,
  type FleetRecord,
  type ListFleetInboxParams,
} from "@workspace/api-client-react";
import { AlarmClock, Undo2 } from "lucide-react";
import { useInbox, useInboxActions } from "@/hooks/use-inbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { formatDate, isStaleCheck, STALE_CHECK_MINUTES } from "@/lib/utils";
export { useInbox };
export const issues = {
  prompts: "Waiting for input",
  outages: "Outages",
  failures: "Failed jobs",
  drift: "Configuration drift",
  backups: "Overdue backups",
  upgrades: "Pending upgrades",
};
const info = {
  prompts: "Each device waiting on a job prompt. Open the job to respond.",
  outages:
    "Devices that failed their latest SSH-port check. An outage starts at the first failed check. Open a device for its outage history.",
  failures: "Failed and partially successful jobs in the chosen period.",
  drift:
    "One result per device and baseline with differences. The start is the first check that found the current difference. It is set again when the difference or the baseline changes.",
  backups: "Devices with no successful backup or no successful capture in 24 hours.",
  upgrades: "Device upgrade tasks that have not finished.",
};
// The server ranks backups, outages and drift before paging, so a page can hold either
// part of a list or both.
const sections = {
  overdue: {
    title: "Overdue",
    order:
      "Oldest last successful capture first, then name. Devices that were never backed up come after these.",
  },
  neverBackedUp: {
    title: "Never backed up",
    order: "Sorted by name. The date shown is when the device was added, not a backup.",
  },
  started: {
    title: "Outage start recorded",
    order: "Oldest outage start first, then name. Devices with no recorded start come after these.",
  },
  noStart: {
    title: "No recorded outage start",
    order: "Sorted by name. Only the time of the latest check is known, not when the outage started.",
  },
  driftStarted: {
    title: "Drift start recorded",
    order: "Oldest drift start first, then name. Differences with no recorded start come after these.",
  },
  noDriftStart: {
    title: "No recorded drift start",
    order:
      "Sorted by name. These differences were found before start times were saved. Only the time of the latest check is known.",
  },
};
// Only backups, outages and drift have these fields. Every other list, and a server that
// does not send them yet, stays without headings.
function sectionOf(row?: FleetRecord) {
  if (row?.neverBackedUp !== undefined) return row.neverBackedUp ? sections.neverBackedUp : sections.overdue;
  if (row?.outageStartedAt !== undefined) return row.outageStartedAt ? sections.started : sections.noStart;
  if (row?.driftStartedAt !== undefined)
    return row.driftStartedAt ? sections.driftStarted : sections.noDriftStart;
  return undefined;
}
function SectionHeading({ title, order }: { title: string; order: string }) {
  return (
    <div className="space-y-1 p-2 not-first:pt-6">
      <h2 className="font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{order}</p>
    </div>
  );
}
export const selectStyle = "min-h-10 min-w-0 rounded-md border border-border bg-background px-3 text-sm";
export function RecordLink({ row, mark, serverTime }: { row: FleetRecord; mark?: () => void; serverTime?: string }) {
  return (
    <Link
      href={row.href}
      onClick={mark}
      className="block min-w-0 flex-1 space-y-1 rounded-md p-2 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary"
    >
      <p className="break-words font-medium">{row.title}</p>
      <p className="text-sm break-words text-muted-foreground">
        {row.outageStartedAt !== undefined &&
          (row.outageStartedAt
            ? `Outage started ${formatDate(row.outageStartedAt)} · `
            : "Outage start not recorded · ")}
        {row.driftStartedAt !== undefined &&
          (row.driftStartedAt
            ? `Drift started ${formatDate(row.driftStartedAt)} · `
            : "Drift start not recorded · ")}
        {row.detail} · {row.driftStartedAt !== undefined && "Latest check "}
        {formatDate(row.at)}
      </p>
      {/* Only the outages list has this field. Its time is the latest SSH-port check. */}
      {row.outageStartedAt !== undefined && isStaleCheck(row.at, serverTime) && (
        <p className="text-sm break-words text-amber-400 [.light_&]:text-amber-800">
          Not checked in the last {STALE_CHECK_MINUTES} minutes. The device may be back online.
        </p>
      )}
    </Link>
  );
}
// Outages come from saved checks, so a short list proves nothing once checks stop. A
// missing time means that there are no devices, or that the server does not send it yet.
export function LateChecks({ lastCheckAt, serverTime }: { lastCheckAt?: string | null; serverTime?: string }) {
  if (lastCheckAt === undefined || (lastCheckAt && !isStaleCheck(lastCheckAt, serverTime))) return null;
  return (
    <p
      role="status"
      className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm break-words"
    >
      {lastCheckAt
        ? `Device checks are late or have stopped. The last one was ${formatDate(lastCheckAt)}. A device that went offline after that is not in Outages.`
        : "No device check is recorded yet, so it is not known which devices are offline. Checks normally run every 5 minutes."}
    </p>
  );
}
function Paging({ total, offset, change }: { total: number; offset: number; change: (n: number) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
      <p role="status" className="text-sm">
        {total ? `${Math.min(offset + 1, total)}–${Math.min(offset + 25, total)} of ${total}` : "0 results"}
      </p>
      <div className="flex gap-2">
        <Button variant="outline" disabled={!offset} onClick={() => change(offset - 25)}>
          Previous
        </Button>
        <Button variant="outline" disabled={offset + 25 >= total} onClick={() => change(offset + 25)}>
          Next
        </Button>
      </div>
    </div>
  );
}
export function AttentionList() {
  const { kind } = useParams<{ kind: string }>();
  const params = new URLSearchParams(useSearch());
  const n = Number(params.get("days"));
  const days = n === 14 || n === 30 ? n : 7;
  const raw = Number(params.get("offset")),
    offset = Number.isInteger(raw) && raw > 0 ? raw : 0;
  const request = { kind: kind as keyof typeof issues, days, offset } as const;
  const valid = Object.hasOwn(issues, kind);
  const { data, isError } = useListFleetIssues(request, {
    query: { queryKey: getListFleetIssuesQueryKey(request), enabled: valid, refetchInterval: 30000 },
  });
  return (
    <div className="space-y-4">
      <Link href="/" className="text-sm text-primary underline">
        Dashboard
      </Link>
      {valid ? (
        <>
          <h1 className="text-3xl font-bold">
            {issues[request.kind]}
            {data && ` (${data.total})`}
          </h1>
          <p className="text-muted-foreground">
            {info[request.kind]} {kind === "failures" && `Last ${days} UTC days.`}
          </p>
          {!isError && <LateChecks lastCheckAt={data?.lastCheckAt} serverTime={data?.serverTime} />}
          <div className="rounded-xl border bg-card/60 p-4 divide-y">
            {isError ? (
              <p role="alert">Cannot load this list.</p>
            ) : !data ? (
              <p role="status">Loading…</p>
            ) : (
              <>
                {!data.items.length && <p className="pb-3">Nothing on this page.</p>}
                {data.items.map((row, i) => {
                  const section = sectionOf(row);
                  return (
                    <Fragment key={row.key}>
                      {section && section !== sectionOf(data.items[i - 1]) && <SectionHeading {...section} />}
                      <RecordLink row={row} serverTime={data.serverTime} />
                    </Fragment>
                  );
                })}
                <Paging
                  total={data.total}
                  offset={offset}
                  change={(value) => {
                    history.pushState(null, "", `?days=${days}&offset=${value}`);
                    window.scrollTo(0, 0);
                  }}
                />
              </>
            )}
          </div>
        </>
      ) : (
        <p>Unknown issue type.</p>
      )}
    </div>
  );
}
const durations = [
  [15, "15 minutes"],
  [60, "1 hour"],
  [240, "4 hours"],
  [1440, "24 hours"],
] as const;
export function Inbox() {
  const [params, setParams] = useState<ListFleetInboxParams>({});
  const { data, isError, refetch } = useInbox(params);
  const { act, busy, failed, notice, clearFeedback } = useInboxActions();
  const deferred = params.filter === "snoozed";
  const retry =
    failed &&
    data?.items.some((row) => row.key === failed.row.key && row.occurrence === failed.row.occurrence);
  useEffect(() => {
    if (data && params.offset && params.offset >= data.total) {
      setParams((previous) => ({ ...previous, offset: Math.max(0, Math.floor((data.total - 1) / 25) * 25) }));
    }
  }, [data, params.offset]);
  function filter(next: ListFleetInboxParams) {
    clearFeedback();
    setParams({ ...next, offset: 0 });
  }
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap gap-3 items-center">
        <h2 className="font-semibold text-lg mr-auto">Inbox {data && `· ${data.unread} unread`}</h2>
        <Button
          variant={deferred ? "secondary" : "outline"}
          aria-pressed={deferred}
          disabled={busy}
          onClick={() => filter({ ...params, filter: deferred ? "all" : "snoozed" })}
        >
          <AlarmClock aria-hidden />
          {deferred ? "Back to inbox" : `Snoozed${data?.snoozed !== undefined ? ` (${data.snoozed})` : ""}`}
        </Button>
        {!deferred && (
          <select
            className={selectStyle}
            aria-label="Notification status"
            disabled={busy}
            value={params.filter ?? "all"}
            onChange={(e) => filter({ ...params, filter: e.target.value as ListFleetInboxParams["filter"] })}
          >
            <option value="all">All statuses</option>
            <option value="unread">Unread</option>
            <option value="open">Not acknowledged</option>
            <option value="acknowledged">Acknowledged</option>
          </select>
        )}
        <select
          className={selectStyle}
          aria-label="Notification type"
          disabled={busy}
          value={params.kind ?? ""}
          onChange={(e) =>
            filter({
              ...params,
              kind: (e.target.value || undefined) as ListFleetInboxParams["kind"],
              offset: 0,
            })
          }
        >
          <option value="">All types</option>
          {Object.entries({ ...issues, alerts: "Alert history" }).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <p className="text-muted-foreground text-sm">
        {deferred
          ? "Snoozed notifications · Earliest return first. Times are local. Resolved issues do not return."
          : "Current issues and 30 days of alerts. Snooze affects only your inbox. Acknowledging does not answer a prompt or resolve an issue."}
      </p>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {failed && !isError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          Could not update the notification.
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => (retry ? void act(failed.row, failed.action) : void refetch())}
          >
            Retry
          </Button>
        </div>
      )}
      {isError ? (
        <p role="alert">
          Inbox unavailable.{" "}
          <Button variant="outline" onClick={() => void refetch()}>
            Retry
          </Button>
        </p>
      ) : !data ? (
        <p role="status">Loading inbox…</p>
      ) : (
        <div className="rounded-xl border bg-card/60 divide-y px-4 pb-4">
          {!data.items.length && (
            <p className="py-6 text-muted-foreground">
              {deferred ? "No matching snoozed notifications." : "No matching notifications."}
            </p>
          )}
          {data.items.map((row) => (
            <article
              key={`${row.key}:${row.occurrence ?? ""}`}
              className="flex flex-wrap items-center gap-3 py-3"
            >
              <div className="min-w-0 flex-1 basis-52">
                <p className="px-2 text-xs font-semibold text-primary">
                  {issues[row.kind as keyof typeof issues] ?? "Alert"} ·{" "}
                  {row.acknowledged ? "Acknowledged" : row.seen ? "Read" : "Unread"}
                </p>
                <RecordLink
                  row={row}
                  mark={() => {
                    if (!row.seen) void act(row, "read");
                  }}
                />
                {row.snoozedUntil && (
                  <p className="px-2 text-sm font-medium">
                    Returns <time dateTime={row.snoozedUntil}>{formatDate(row.snoozedUntil)}</time>
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2 [&>button]:min-h-11">
                {deferred ? (
                  <Button disabled={busy} variant="outline" onClick={() => act(row, 0)}>
                    <Undo2 aria-hidden />
                    Bring back
                  </Button>
                ) : (
                  <>
                    {!row.acknowledged && (
                      <Button
                        size="sm"
                        disabled={busy}
                        variant="ghost"
                        onClick={() => act(row, row.seen ? "unread" : "read")}
                      >
                        {row.seen ? "Mark unread" : "Mark read"}
                      </Button>
                    )}
                    {row.occurrence && !row.acknowledged && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            size="sm"
                            disabled={busy}
                            variant="outline"
                            aria-label={`Snooze ${row.title}`}
                          >
                            <AlarmClock aria-hidden /> Snooze
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuLabel>Snooze for</DropdownMenuLabel>
                          {durations.map(([minutes, label]) => (
                            <DropdownMenuItem
                              key={minutes}
                              className="min-h-11"
                              onSelect={() => void act(row, minutes)}
                            >
                              {label}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                    <Button
                      size="sm"
                      disabled={busy}
                      variant="outline"
                      onClick={() => act(row, row.acknowledged ? "reopen" : "acknowledge")}
                    >
                      {row.acknowledged ? "Reopen" : "Acknowledge"}
                    </Button>
                  </>
                )}
              </div>
            </article>
          ))}
          <Paging
            total={data.total}
            offset={params.offset ?? 0}
            change={(offset) => setParams({ ...params, offset })}
          />
        </div>
      )}
    </section>
  );
}
