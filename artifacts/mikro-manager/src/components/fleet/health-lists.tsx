import { useState } from "react";
import { Link, useParams, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListFleetInboxQueryKey,
  getListFleetIssuesQueryKey,
  useListFleetInbox,
  useListFleetIssues,
  saveInboxReceipt,
  type FleetRecord,
  type ListFleetInboxParams,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/utils";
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
    "Devices that failed their latest SSH-port check. Open a device to check the time and outage history.",
  failures: "Failed and partially successful jobs in the chosen period.",
  drift: "One result per device and baseline with differences.",
  backups: "Devices with no successful backup or no successful capture in 24 hours.",
  upgrades: "Device upgrade tasks that have not finished.",
};
export const selectStyle = "min-h-10 min-w-0 rounded-md border border-border bg-background px-3 text-sm";
export function useInbox(params: ListFleetInboxParams = {},enabled=true) {
  return useListFleetInbox(params, {
    query: { enabled,queryKey: getListFleetInboxQueryKey(params), refetchInterval: 30000 },
  });
}
export function RecordLink({ row, mark }: { row: FleetRecord; mark?: () => void }) {
  return (
    <Link
      href={row.href}
      onClick={mark}
      className="block min-w-0 flex-1 space-y-1 rounded-md p-2 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary"
    >
      <p className="break-words font-medium">{row.title}</p>
      <p className="text-sm break-words text-muted-foreground">
        {row.detail} · {formatDate(row.at)}
      </p>
    </Link>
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
          <div className="rounded-xl border bg-card/60 p-4 divide-y">
            {isError ? (
              <p role="alert">Cannot load this list.</p>
            ) : !data ? (
              <p role="status">Loading…</p>
            ) : (
              <>
                {!data.items.length && <p className="pb-3">Nothing on this page.</p>}
                {data.items.map((row) => (
                  <RecordLink key={row.key} row={row} />
                ))}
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
export function Inbox() {
  const [params, setParams] = useState<ListFleetInboxParams>({});
  const { data, isError } = useInbox(params),
    query = useQueryClient();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function act(key: string, action: string) {
    setBusy(true);
    setError("");
    try {
      await saveInboxReceipt({ key, action });
      await query.invalidateQueries({ queryKey: ["/api/fleet/inbox"] });
      if (params.offset && data?.items.length === 1) setParams({ ...params, offset: params.offset - 25 });
    } catch {
      setError("Could not update the notification. Refresh the inbox and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap gap-3 items-center">
        <h2 className="font-semibold text-lg mr-auto">Inbox {data && `· ${data.unread} unread`}</h2>
        <select
          className={selectStyle}
          aria-label="Notification status"
          value={params.filter ?? "all"}
          onChange={(e) =>
            setParams({ ...params, filter: e.target.value as ListFleetInboxParams["filter"], offset: 0 })
          }
        >
          <option value="all">All statuses</option>
          <option value="unread">Unread</option>
          <option value="open">Not acknowledged</option>
          <option value="acknowledged">Acknowledged</option>
        </select>
        <select
          className={selectStyle}
          aria-label="Notification type"
          value={params.kind ?? ""}
          onChange={(e) =>
            setParams({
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
        Current issues and the last 30 days of alerts. Acknowledging an item only changes your inbox. It does
        not answer a prompt or resolve an issue.
      </p>
      {error && <p role="alert">{error}</p>}
      {isError ? (
        <p role="alert">Inbox unavailable.</p>
      ) : !data ? (
        <p role="status">Loading inbox…</p>
      ) : (
        <div className="rounded-xl border bg-card/60 divide-y px-4 pb-4">
          {!data.items.length && <p className="py-6 text-muted-foreground">No matching notifications.</p>}
          {data.items.map((row) => (
            <article key={row.key} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1 basis-52">
                <p className="px-2 text-xs font-semibold text-primary">
                  {issues[row.kind as keyof typeof issues] ?? "Alert"} ·{" "}
                  {row.acknowledged ? "Acknowledged" : row.seen ? "Read" : "Unread"}
                </p>
                <RecordLink
                  row={row}
                  mark={() => {
                    if (!row.seen) void act(row.key, "read");
                  }}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {!row.acknowledged && (
                  <Button
                    size="sm"
                    disabled={busy}
                    variant="ghost"
                    onClick={() => act(row.key, row.seen ? "unread" : "read")}
                  >
                    {row.seen ? "Mark unread" : "Mark read"}
                  </Button>
                )}
                <Button
                  size="sm"
                  disabled={busy}
                  variant="outline"
                  onClick={() => act(row.key, row.acknowledged ? "reopen" : "acknowledge")}
                >
                  {row.acknowledged ? "Reopen" : "Acknowledge"}
                </Button>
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
