import { useState } from "react";
import { Link, useSearch } from "wouter";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import {
  useListAlertEvents,
  getListAlertEventsQueryKey,
  type AlertEvent,
  type AlertEventDelivery,
  type AlertEventStatus,
  type ChannelDeliveryType,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/contexts/auth-context";
import { formatDate } from "@/lib/utils";

const results: Record<AlertEventStatus, string> = {
  sent: "Sent",
  partial: "Partially sent",
  failed: "Failed",
  suppressed: "Suppressed",
  no_destination: "No enabled destination",
  legacy: "Legacy aggregate",
  inbox_only: "Inbox only",
};
const statusLabels = { ...results, disabled: "Disabled", missing: "Missing" };
const types: Record<ChannelDeliveryType, string> = {
  email: "Email",
  telegram: "Telegram",
  webhook: "Webhook",
  unknown: "Unknown type",
};
const reasons = {
  timeout: "Timed out; acceptance unknown",
  unavailable: "Could not confirm acceptance",
  configuration: "Check channel settings",
  rejected: "Provider rejected the notification",
  some_rejected: "Some recipients were rejected",
};
function color(status: keyof typeof statusLabels) {
  if (status === "sent") return "text-emerald-400 [.light_&]:text-emerald-800 bg-emerald-500/10";
  if (status === "failed") return "text-rose-400 [.light_&]:text-rose-800 bg-rose-500/10";
  if (status === "partial" || status === "no_destination")
    return "text-amber-400 [.light_&]:text-amber-800 bg-amber-500/10";
  return "text-muted-foreground bg-muted";
}
function Breakdown({ delivery }: { delivery: AlertEventDelivery }) {
  const { intended, sent, partial, failed, skipped, channels } = delivery;
  if (!intended) return <p className="text-sm text-muted-foreground">0 channels configured</p>;
  return (
    <details className="min-w-0 text-sm">
      <summary className="cursor-pointer rounded py-1 font-medium focus-visible:outline-ring">
        {sent} of {intended} sent
        <span className="font-normal text-muted-foreground">
          {partial > 0 && ` · ${partial} partial`}
          {failed > 0 && ` · ${failed} failed`}
          {skipped > 0 && ` · ${skipped} skipped`}
        </span>
      </summary>
      <ul className="mt-2 divide-y rounded-lg border bg-background/40 px-3">
        {channels.map((c) => (
          <li key={c.channelId} className="py-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span>
                {types[c.type]} #{c.channelId}
              </span>
              <span className={`rounded px-2 py-1 text-xs font-medium ${color(c.outcome)}`}>
                {statusLabels[c.outcome]}
              </span>
            </div>
            {c.reason && <p className="mt-1 text-xs text-muted-foreground">{reasons[c.reason]}</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}
const destinations = {
  router: ["Device", "/routers/"],
  job: ["Job", "/jobs/"],
  upgrade: ["Upgrade", "/upgrades?run="],
  golden: ["Baseline", "/drift?baseline="],
  change: ["Change", "/changes/"],
} as const;
function Source({ item }: { item: AlertEvent }) {
  const { source } = item;
  if (
    !source ||
    !Object.hasOwn(destinations, source.kind) ||
    !Number.isSafeInteger(source.id) ||
    source.id < 1
  )
    return <span className="text-muted-foreground">Event #{item.id}</span>;
  const [label, prefix] = destinations[source.kind];
  return (
    <Link className="underline underline-offset-4 hover:text-primary" href={`${prefix}${source.id}`}>
      {label} #{source.id}
    </Link>
  );
}
function HistoryEntry({ item, admin }: { item: AlertEvent; admin: boolean }) {
  return (
    <li className="grid items-start gap-2 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold first-letter:uppercase">
            {item.eventType.replaceAll("_", " ")} · <Source item={item} />
          </p>
          <div className="mt-1 text-xs text-muted-foreground">
            <time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time>
            {admin && item.ruleId && ` · Rule #${item.ruleId}`}
          </div>
        </div>
        <span className={`rounded-md px-2 py-1 text-xs font-semibold ${color(item.status)}`}>
          {results[item.status]}
        </span>
      </div>
      {item.status === "legacy" ? (
        <p className="text-sm text-muted-foreground">
          {item.legacyStatus && `Earlier result: ${results[item.legacyStatus]}. `}No channel evidence.
        </p>
      ) : item.status === "inbox_only" ? (
        <p className="text-sm text-muted-foreground">Runbook notice. No external send.</p>
      ) : admin && item.delivery ? (
        <div>
          <Breakdown delivery={item.delivery} />
          {item.status === "suppressed" && (
            <p className="text-xs text-muted-foreground">Rule cooldown was active.</p>
          )}
        </div>
      ) : null}
    </li>
  );
}

export default function AlertHistoryTab() {
  const { user } = useAuth();
  const admin = user?.role === "admin";
  const linked = new URLSearchParams(useSearch()).get("event");
  const event = linked && /^[1-9]\d{0,9}$/.test(linked) && +linked <= 2147483647 ? +linked : undefined;
  const [status, setStatus] = useState<AlertEventStatus | "">("");
  const [channel, setChannel] = useState<ChannelDeliveryType | "">("");
  const [page, setPage] = useState(1);
  const limit = 25;
  const params = {
    event,
    limit,
    offset: (page - 1) * limit,
    ...(admin && status && { status }),
    ...(admin && channel && { channelType: channel }),
  };
  const query = useListAlertEvents(params, {
    query: {
      queryKey: [...getListAlertEventsQueryKey(params), user?.id, user?.role, user?.accessRevision],
      enabled: !!user && (linked === null || (admin && !!event)),
      retry: false,
      staleTime: 0,
      gcTime: 0,
    },
  });
  const data = query.isError ? undefined : query.data;
  if (linked !== null && (!admin || !event)) return <p role="alert">Delivery record unavailable.</p>;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / limit));
  const selectStyle = "mt-1 block h-10 w-full rounded-lg border bg-background px-3 text-sm text-foreground";
  return (
    <Card className="min-w-0">
      <div className="border-b p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Delivery history</h2>
          <Button
            aria-label="Refresh delivery history"
            variant="ghost"
            size="icon"
            disabled={query.isFetching}
            onClick={() => query.refetch()}
          >
            <RefreshCw className={`size-4 ${query.isFetching ? "motion-safe:animate-spin" : ""}`} />
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Sent means the provider accepted the notification. It does not confirm that anyone read it.
        </p>
        {event ? (
          <p className="mt-3 text-sm">Event #{event} · <Link className="underline" href="/alerts?tab=history">Show all events</Link></p>
        ) : admin && (
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="w-full text-xs font-medium sm:w-auto">
              Delivery result
              <select
                className={selectStyle}
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value as typeof status);
                  setPage(1);
                }}
              >
                <option value="">All results</option>
                {Object.entries(results).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="w-full text-xs font-medium sm:w-auto">
              Channel type
              <select
                className={selectStyle}
                value={channel}
                onChange={(e) => {
                  setChannel(e.target.value as typeof channel);
                  setPage(1);
                }}
              >
                <option value="">All types</option>
                {Object.entries(types).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {(status || channel) && (
              <Button
                variant="ghost"
                onClick={() => {
                  setStatus("");
                  setChannel("");
                  setPage(1);
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        )}
      </div>
      {query.isError ? (
        <div className="flex flex-wrap items-center gap-3 p-4 text-sm" role="alert">
          Could not load delivery history.{" "}
          <Button variant="outline" onClick={() => query.refetch()}>
            Retry
          </Button>
        </div>
      ) : data ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/40 px-4 py-2 text-sm">
            <span role="status">
              {data.total.toLocaleString()} {data.total === 1 ? "event" : "events"}
              {channel ? " · All channels shown for each match" : ""}
            </span>
            {(pages > 1 || page > 1) && (
              <nav aria-label="Delivery history pages" className="flex items-center gap-3 tabular-nums">
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Previous page"
                  disabled={page <= 1}
                  onClick={() => setPage(Math.min(pages, page - 1))}
                >
                  <ChevronLeft />
                </Button>
                {page} / {pages}
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Next page"
                  disabled={page >= pages}
                  onClick={() => setPage(page + 1)}
                >
                  <ChevronRight />
                </Button>
              </nav>
            )}
          </div>
          {data.items.length ? (
            <ul className="divide-y">
              {data.items.map((item) => (
                <HistoryEntry key={item.id} item={item} admin={admin} />
              ))}
            </ul>
          ) : (
            <p className="p-6 text-center text-sm text-muted-foreground">
              {status || channel ? "No events match these filters." : "No events on this page."}
            </p>
          )}
        </>
      ) : (
        <p className="p-4 text-sm" role="status">
          Loading delivery history…
        </p>
      )}
    </Card>
  );
}
