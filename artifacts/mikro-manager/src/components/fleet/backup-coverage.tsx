import { useEffect, useRef } from "react";
import { Link, useSearch, useLocation } from "wouter";
import { Archive, ArrowRight, RefreshCw } from "lucide-react";
import {
  useGetBackupCoverage,
  getGetBackupCoverageQueryKey,
  type BackupCoverageDevice,
  type BackupCoverageGroup,
} from "@workspace/api-client-react";
import { cn, formatDate } from "@/lib/utils";
import { completeSnapshot, selection, type CoverageSelection } from "@/lib/coverage-snapshot";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  BackupRequest,
  OpenBackup,
  SelectDevice,
  SelectionToolbar,
  useCoverageBackup,
} from "./coverage-backup";

const labels = {
  all: "All devices",
  current: "Current",
  overdue: "Overdue",
  never: "Never backed up",
  failed: "Latest attempt failed",
  repeated: "Failed on 2+ days",
};
const buckets = Object.keys(labels) as CoverageSelection["status"][];
const colors = {
  all: "",
  current: "text-emerald-400 [.light_&]:text-emerald-800",
  overdue: "text-amber-400 [.light_&]:text-amber-800",
  never: "",
  failed: "text-rose-400 [.light_&]:text-rose-800",
  repeated: "text-rose-400 [.light_&]:text-rose-800",
};
// The order that the server uses. Every status without one is sorted by name.
const orders: Partial<Record<CoverageSelection["status"], string>> = {
  overdue: "Oldest last successful capture first, then name",
  repeated: "Most affected days first, then most failed attempts, then name",
};
const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
// The API sends dates without a time. Keep them from shifting to another day.
const dayLabel = (date: string, options: Intl.DateTimeFormatOptions = {}) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC", ...options }).format(
    new Date(`${date}T00:00:00Z`),
  );
const field =
  "w-full rounded-lg border bg-card px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring";
const link =
  "underline underline-offset-4 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring rounded-sm";
const home = "/backups?tab=coverage";

function GroupBreakdown({
  groups,
  group,
  choose,
}: {
  groups: BackupCoverageGroup[];
  group: string;
  choose: (key: string) => void;
}) {
  return (
    <Card className="glass-panel">
      <div className="space-y-1 border-b px-4 py-3">
        <h2 className="font-semibold">Coverage by group</h2>
        <p className="text-sm text-muted-foreground">
          Includes nested and Smart Groups. A device can belong to several groups but counts only once in the
          fleet.
        </p>
      </div>
      <div
        tabIndex={0}
        role="region"
        aria-label="Group counts"
        className="max-h-[27rem] overflow-auto focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring sm:max-h-72"
      >
        <table className="w-full text-right text-sm max-sm:block">
          <caption className="sr-only">
            Device counts by group. Select a group to filter the devices below.
          </caption>
          <thead className="sticky top-0 z-10 bg-card text-xs text-muted-foreground max-sm:sr-only">
            <tr>
              <th className="px-4 py-2 text-left" scope="col">
                Group
              </th>
              {buckets.map((key) => (
                <th key={key} className="px-3 py-2" scope="col">
                  {key === "all" ? "Devices" : labels[key]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y max-sm:block">
            {groups.map(({ key, name, counts }) => (
              <tr
                key={key}
                className={cn(
                  "hover:bg-muted/40 max-sm:grid max-sm:grid-cols-2 max-sm:p-3",
                  key === group && "bg-primary/10",
                )}
              >
                <th scope="row" className="text-left font-medium max-sm:col-span-2 sm:px-4">
                  <button
                    type="button"
                    onClick={() => choose(key)}
                    aria-pressed={group === key}
                    aria-label={`Filter devices by ${name}`}
                    className={cn(
                      link,
                      "inline-flex min-h-10 items-center gap-1 text-left [overflow-wrap:anywhere]",
                    )}
                  >
                    {name}
                    <ArrowRight aria-hidden className="size-3.5 shrink-0" />
                  </button>
                </th>
                {buckets.map((bucket) => (
                  <td
                    key={bucket}
                    className={cn(
                      "py-1 tabular-nums sm:px-3 max-sm:flex max-sm:justify-between max-sm:gap-1",
                      bucket === "all"
                        ? "max-sm:col-span-2"
                        : bucket === "overdue" || bucket === "failed"
                          ? "max-sm:pl-2"
                          : "max-sm:pr-2",
                    )}
                  >
                    <span className="text-left text-xs text-muted-foreground sm:hidden" aria-hidden>
                      {bucket === "all" ? "Devices" : labels[bucket]}
                    </span>
                    {counts[bucket === "all" ? "total" : bucket]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function DeviceRow({
  row,
  backup: request,
}: {
  row: BackupCoverageDevice;
  backup: ReturnType<typeof useCoverageBackup>;
}) {
  const history = `/backups?device=${row.id}`;
  const backup = (id: number) => `${history}&backup=${id}`;
  return (
    <li className="grid items-start gap-3 px-4 py-4 text-sm sm:grid-cols-[1fr_1fr_1fr]">
      <div className="flex min-w-0 gap-3">
        <SelectDevice backup={request} device={row} />
        <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
          <p className="font-semibold">{row.name}</p>
          <OpenBackup device={row} />
          <Link
            href={history}
            aria-label={`View backup history for ${row.name}`}
            className={cn(link, "inline-block py-1 text-xs")}
          >
            View history
          </Link>
        </div>
      </div>
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground sm:hidden">Last successful capture</p>
        <p className={cn("font-medium", colors[row.freshness])}>{labels[row.freshness]}</p>
        {row.lastSuccessAt && row.lastSuccessId && (
          <Link
            className={cn(link, "inline-block py-1 text-xs")}
            href={backup(row.lastSuccessId)}
            aria-label={`Open last successful backup for ${row.name}, ${formatDate(row.lastSuccessAt)}`}
          >
            <time dateTime={row.lastSuccessAt}>{formatDate(row.lastSuccessAt)}</time>
          </Link>
        )}
      </div>
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground sm:hidden">Latest attempt</p>
        {row.latestFailed && row.attemptId && row.attemptAt ? (
          <>
            <p className={cn("font-medium", colors.failed)}>Failed</p>
            <Link
              className={cn(link, "inline-block py-1 text-xs")}
              href={backup(row.attemptId)}
              aria-label={`Open failed backup attempt for ${row.name}, ${formatDate(row.attemptAt)}`}
            >
              <time dateTime={row.attemptAt}>{formatDate(row.attemptAt)}</time>
            </Link>
          </>
        ) : row.attemptAt ? (
          <>
            <p>Successful</p>
            <time className="inline-block py-1 text-xs text-muted-foreground" dateTime={row.attemptAt}>
              {formatDate(row.attemptAt)}
            </time>
          </>
        ) : (
          <p>No attempt recorded</p>
        )}
        {row.failedAttempts > 0 && (
          <p className="text-xs leading-relaxed">
            <span className="text-muted-foreground">Last 7 days:</span>{" "}
            {plural(row.failedAttempts, "failed attempt")} on {plural(row.failedDays, "day")}
          </p>
        )}
      </div>
    </li>
  );
}

export function BackupCoverage({ viewerId }: { viewerId: number }) {
  const query = new URLSearchParams(useSearch());
  const [, navigate] = useLocation();
  const parsed = selection.safeParse({
    group: query.get("group") ?? "all",
    status: query.get("status") ?? "all",
    page: query.get("page") ?? "1",
  });
  const params = {
    ...(parsed.success ? parsed.data : ({ group: "all", status: "all", page: 1 } as CoverageSelection)),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  const report = useGetBackupCoverage(params, {
    query: {
      queryKey: [...getGetBackupCoverageQueryKey(params), viewerId],
      enabled: parsed.success,
      retry: false,
      refetchOnMount: "always",
      staleTime: 0,
      gcTime: 0,
    },
  });
  const data =
    report.isSuccess && !report.isPlaceholderData && parsed.success
      ? completeSnapshot(report.data, params)
      : null;
  const backup = useCoverageBackup(
    viewerId,
    [viewerId, params.group, params.status, params.page].join(),
    data?.items,
    report.dataUpdatedAt,
  );
  const listHeading = useRef<HTMLHeadingElement>(null);
  const moveToResults = useRef(false);
  useEffect(() => {
    if (moveToResults.current && !report.isFetching) {
      moveToResults.current = false;
      listHeading.current?.focus();
    }
  }, [report.isFetching, params.group, params.status, params.page]);
  function change(next: Partial<CoverageSelection>) {
    const { group, status, page } = { ...params, page: 1, ...next };
    if (group === params.group && status === params.status && page === params.page) {
      listHeading.current?.focus();
      return;
    }
    moveToResults.current = true;
    navigate(`${home}&group=${group}&status=${status}&page=${page}`);
  }
  return (
    <section aria-labelledby="coverage-title" className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1
            id="coverage-title"
            className="flex items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl"
          >
            <Archive className="size-7 shrink-0 text-primary" aria-hidden />
            Backup coverage
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Current means a successful capture in the last 24 hours, even if unchanged.
          </p>
        </div>
        {parsed.success && (
          <Button variant="outline" disabled={report.isFetching} onClick={() => void report.refetch()}>
            <RefreshCw className="size-4" /> Refresh
          </Button>
        )}
      </div>
      <BackupRequest
        backup={backup}
        onDismiss={() => {
          // The list is read again after a request. Wait for it if it isn't back yet.
          if (listHeading.current) listHeading.current.focus();
          else moveToResults.current = report.isFetching;
        }}
      />
      {report.isFetching ? (
        <p role="status">Reading backup coverage…</p>
      ) : !data ? (
        <Card className="space-y-3 p-5">
          <p role="alert">
            Coverage unavailable. Check the selected group and your access, then try again. No totals are
            shown.
          </p>
          <Button asChild variant="outline">
            <Link href={home}>Reset filters</Link>
          </Button>
        </Card>
      ) : (
        <>
          <div className="space-y-2">
            <h2 className="text-sm font-semibold">
              Whole fleet{" "}
              <span className="font-normal text-muted-foreground">· As of {formatDate(data.asOf)}</span>
            </h2>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {buckets.map((key) => (
                <div key={key} className="rounded-xl border bg-card p-3">
                  <dt className="text-xs text-muted-foreground">{labels[key]}</dt>
                  <dd className={cn("mt-1 text-2xl font-semibold tabular-nums", colors[key])}>
                    {data.overall[key === "all" ? "total" : key]}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="text-xs leading-relaxed text-muted-foreground">
              A failed attempt can overlap any status. It does not erase an earlier success. Never backed up
              means no success in retained history.
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              <strong className="font-medium text-foreground">Failed on 2+ days</strong> covers{" "}
              {dayLabel(data.days.first)} to {dayLabel(data.days.last, { year: "numeric" })} (
              {data.days.zone}), including today. It counts only the failed attempts still saved, so it can
              miss deleted ones and cannot show whether the failures happened in a row.
            </p>
          </div>
          {data.overall.total === 0 ? (
            <p role="status">No devices in inventory.</p>
          ) : (
            <>
              <GroupBreakdown groups={data.groups} group={data.group} choose={(group) => change({ group })} />
              <Card className="glass-panel">
                <div className="flex flex-wrap items-end justify-between gap-3 border-b p-4">
                  <div>
                    <h2 className="font-semibold" ref={listHeading} tabIndex={-1}>
                      Devices
                    </h2>
                    <p role="status" className="text-sm text-muted-foreground">
                      {data.total} matching · Page {data.page} of {data.pages}
                    </p>
                    {data.items.length > 0 && (
                      <p className="text-sm text-muted-foreground">
                        {orders[data.status] ?? "Sorted by name"}
                      </p>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-wrap gap-3 max-sm:w-full">
                    <label className="grid min-w-0 gap-1 text-xs font-medium max-sm:w-full sm:max-w-52">
                      Group
                      <select
                        className={field}
                        value={data.group}
                        onChange={(e) => change({ group: e.target.value })}
                      >
                        <option value="all">All groups</option>
                        {data.groups.map((g) => (
                          <option key={g.key} value={g.key}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="grid min-w-0 gap-1 text-xs font-medium max-sm:w-full">
                      Status
                      <select
                        className={field}
                        value={data.status}
                        onChange={(e) => change({ status: e.target.value as CoverageSelection["status"] })}
                      >
                        {buckets.map((key) => (
                          <option key={key} value={key}>
                            {labels[key]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
                {data.items.length ? (
                  <>
                    <SelectionToolbar backup={backup} />
                    <div className="hidden grid-cols-3 gap-3 bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground sm:grid">
                      <span className="pl-7">Device</span>
                      <span>Last successful capture</span>
                      <span>Latest attempt</span>
                    </div>
                    <ul aria-label="Matching devices" className="divide-y">
                      {data.items.map((row) => (
                        <DeviceRow key={row.id} row={row} backup={backup} />
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="p-5 text-sm" role="status">
                    No devices match these filters.
                  </p>
                )}
                {data.pages > 1 && (
                  <div className="flex items-center justify-between gap-2 border-t p-3">
                    <Button
                      variant="outline"
                      disabled={data.page === 1}
                      onClick={() => change({ page: data.page - 1 })}
                    >
                      Previous
                    </Button>
                    <span className="text-xs">
                      Page {data.page} of {data.pages}
                    </span>
                    <Button
                      variant="outline"
                      disabled={data.page === data.pages}
                      onClick={() => change({ page: data.page + 1 })}
                    >
                      Next
                    </Button>
                  </div>
                )}
              </Card>
            </>
          )}
        </>
      )}
    </section>
  );
}
