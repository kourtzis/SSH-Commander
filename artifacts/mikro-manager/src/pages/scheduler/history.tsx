import { useRef, useState } from "react";
import { Link } from "wouter";
import { History, RefreshCw } from "lucide-react";
import {
  getGetScheduleHistoryQueryKey,
  useGetScheduleHistory,
  type ScheduleOccurrence,
  type OccurrenceStatus,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/auth-context";

const labels: Record<OccurrenceStatus, string> = {
  missed: "Missed",
  skipped: "Skipped",
  deferred: "Check failed",
  review: "Awaiting review",
  approved: "Awaiting release",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  expired: "Expired",
  queued: "Queued",
  running: "Running",
  completed: "Completed",
  partial: "Partial failure",
  failed: "Failed",
  cancelled: "Cancelled",
  unavailable: "Unavailable",
};
const clock = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZoneName: "shortOffset",
});
const zone = clock.resolvedOptions().timeZone;
const stamp = (value: string) => <time dateTime={value}>{clock.format(new Date(value))}</time>;
const linkStyle =
  "inline-flex min-h-9 items-center font-medium text-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring";

function Occurrence({ item }: { item: ScheduleOccurrence }) {
  const { status, plannedAt, observedAt, startedAt } = item;
  const tone =
    status === "completed"
      ? "text-emerald-400 [.light_&]:text-emerald-800"
      : ["missed", "skipped", "failed", "partial", "deferred", "expired", "rejected"].includes(status)
        ? "text-amber-400 [.light_&]:text-amber-800"
        : "text-foreground";
  return (
    <li className="space-y-2 py-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h3 className="font-medium">Planned: {stamp(plannedAt)}</h3>
        <span className={`font-semibold ${tone}`}>{labels[status]}</span>
      </div>
      <p>{item.explanation}</p>
      <dl className="grid gap-2 text-xs leading-5 sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Scheduler check</dt>
          <dd>{stamp(observedAt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">First task start</dt>
          <dd>{startedAt ? stamp(startedAt) : "Not recorded"}</dd>
        </div>
      </dl>
      {(item.jobId || item.reviewId) && (
        <div className="flex flex-wrap gap-x-5">
          {item.jobId && (
            <Link className={linkStyle} href={`/jobs/${item.jobId}`}>
              {item.previous ? "Previous job" : "Job"} #{item.jobId}
            </Link>
          )}
          {item.reviewId && (
            <Link className={linkStyle} href={`/governance?tab=approvals&review=${item.reviewId}`}>
              Approval #{item.reviewId}
            </Link>
          )}
        </div>
      )}
    </li>
  );
}

// Open the exact planned instant, even if new occurrences pushed it off
// the first page. Rely on the history endpoint for current access checks.
export function LinkedOccurrence({ params }: { params: URLSearchParams }) {
  const { user } = useAuth();
  const raw = params.get("history") ?? "";
  const id = Number(raw), planned = params.get("planned") ?? "";
  const valid = /^[1-9]\d{0,9}$/.test(raw) && id <= 2147483647 && planned.length === 24 &&
    Number.isFinite(Date.parse(planned)) && new Date(planned).toISOString() === planned;
  const filters = { planned };
  const query = useGetScheduleHistory(id, filters, {
    query: {
      queryKey: [...getGetScheduleHistoryQueryKey(id, filters), user?.id, user?.role, user?.accessRevision],
      enabled: valid && !!user, retry: false, gcTime: 0, staleTime: 0,
    },
  });
  const row = valid && user && !query.isError ? query.data?.items.find(r => r.plannedAt === planned) : undefined;
  return (
    <section className="mx-auto max-w-3xl space-y-4 rounded-xl border bg-card p-4">
      <Link href="/scheduler" className={linkStyle}>Back to Scheduler</Link>
      <h1 className="text-xl font-bold">Schedule history{valid && ` · #${id}`}</h1>
      {row ? <><p className="text-sm text-muted-foreground">Times in {zone}</p><ol><Occurrence item={row} /></ol></>
        : query.isFetching ? <p role="status">Loading occurrence…</p>
        : <p role="alert">Occurrence unavailable. Check your access or the retained history.</p>}
    </section>
  );
}

function HistoryPanel({ id }: { id: number }) {
  const { user } = useAuth();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, setStatus] = useState<OccurrenceStatus | "">("");
  const [page, setPage] = useState(1);
  const invalid = !!(from && to && from > to);
  const params = { zone, from: from || undefined, to: to || undefined, status: status || undefined, page };
  const scope = `${user?.id}:${user?.role}:${user?.accessRevision}`;
  const query = useGetScheduleHistory(id, params, {
    query: {
      queryKey: [...getGetScheduleHistoryQueryKey(id, params), scope],
      enabled: !!user && !invalid,
      staleTime: 0,
      gcTime: 0,
      retry: false,
      refetchOnMount: "always",
    },
  });
  const data = user && !invalid && !query.isError ? query.data : undefined;
  const filtered = from || to || status;
  return (
    <>
      <div className="grid min-w-0 grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <label className="min-w-0 space-y-1">
          Planned from
          <Input
            type="date"
            value={from}
            aria-invalid={invalid}
            className="min-w-0 px-2 text-sm [color-scheme:dark] [.light_&]:[color-scheme:light]"
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className="min-w-0 space-y-1">
          Planned through
          <Input
            type="date"
            value={to}
            aria-invalid={invalid}
            className="min-w-0 px-2 text-sm [color-scheme:dark] [.light_&]:[color-scheme:light]"
            onChange={(e) => {
              setTo(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
          Outcome
          <select
            className="block h-10 w-full rounded-xl border border-input bg-background px-2 focus-visible:ring-2 focus-visible:ring-ring"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as OccurrenceStatus | "");
              setPage(1);
            }}
          >
            <option value="">All outcomes</option>
            {Object.entries(labels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button
          variant="outline"
          size="sm"
          onClick={() => query.refetch()}
          disabled={query.isFetching || invalid || !user}
        >
          <RefreshCw aria-hidden className={`size-4 ${query.isFetching ? "motion-safe:animate-spin" : ""}`} />
          {query.isError ? "Retry" : "Refresh"}
        </Button>
        {filtered && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setFrom("");
              setTo("");
              setStatus("");
              setPage(1);
            }}
          >
            Clear filters
          </Button>
        )}
        <span role="status" className="ml-auto text-muted-foreground">
          {query.isFetching
            ? "Loading history…"
            : data
              ? `${data.total} ${data.total === 1 ? "record" : "records"}`
              : ""}
        </span>
      </div>
      {invalid ? (
        <p role="alert">Choose an end date on or after the start date.</p>
      ) : query.isError || !user ? (
        <p role="alert">History unavailable. Check your access or try again.</p>
      ) : (
        data && (
          <>
            <p className="text-xs leading-5 text-muted-foreground">
              {data.retainedFrom ? (
                <>
                  Up to {data.capacity} records. Oldest planned time: {stamp(data.retainedFrom)}.{" "}
                </>
              ) : (
                "No occurrences recorded. "
              )}
              Earlier history is unavailable. Gaps alone do not mean missed runs.
            </p>
            {!data.total && filtered && (
              <p className="text-sm">No recorded occurrences match these filters.</p>
            )}
            {data.pages > 1 && (
              <nav aria-label="History pages" className="flex items-center justify-between gap-1 text-sm">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={data.page <= 1 || query.isFetching}
                  onClick={() => setPage(data.page - 1)}
                >
                  Previous
                </Button>
                <span aria-live="polite">
                  Page {data.page} of {data.pages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={data.page >= data.pages || query.isFetching}
                  onClick={() => setPage(data.page + 1)}
                >
                  Next
                </Button>
              </nav>
            )}
            {!!data.total && (
              <ol aria-label="Recorded occurrences" className="min-w-0 divide-y border-t">
                {data.items.map((item) => (
                  <Occurrence key={item.plannedAt} item={item} />
                ))}
              </ol>
            )}
          </>
        )
      )}
    </>
  );
}

export default function ScheduleHistoryButton({ id, name }: { id: number; name: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" aria-label={`History for ${name}`}>
          <History className="size-4" aria-hidden />
          History
        </Button>
      </DialogTrigger>
      <DialogContent
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          title.current?.focus();
        }}
        className="w-[calc(100%-1.5rem)] max-w-3xl grid-cols-1 rounded-2xl p-4 sm:p-6"
      >
        <DialogHeader className="min-w-0 pr-6 text-left">
          <DialogTitle ref={title} tabIndex={-1} className="outline-none">
            Schedule history
          </DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {name} · Times in {zone}
          </DialogDescription>
        </DialogHeader>
        <HistoryPanel id={id} />
      </DialogContent>
    </Dialog>
  );
}
