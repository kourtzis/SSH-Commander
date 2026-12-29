import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  getChangeCalendar,
  type ChangeCalendarEntry,
  type ChangeSummary,
  type GetChangeCalendarParams,
} from "@workspace/api-client-react";
import { useAuth } from "@/contexts/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { panel, muted, Status } from "./shared";

type Selection = { month: string; day?: number; page: number };
const currentMonth = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
};
// UTC here is only for arithmetic on date labels. The API determines local
// start dates using the viewer's zone, not the offset of the current day.
function adjacent(month: string, delta: number) {
  const first = new Date(month + "-01T00:00Z");
  first.setUTCMonth(first.getUTCMonth() + delta);
  return first.toISOString().slice(0, 7);
}

export function Calendar({ focus }: { focus: string | null }) {
  const { user } = useAuth();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [selection, select] = useState<Selection | null>(() =>
    focus === null ? { month: currentMonth(), page: 1 } : null,
  );
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const pending = filter.trim() !== search;
  useEffect(() => {
    const timer = setTimeout(() => setSearch(filter.trim()), 300);
    return () => clearTimeout(timer);
  }, [filter]);

  const linked = focus && /^[1-9]\d{0,9}$/.test(focus) ? Number(focus) : 0;
  const invalid = !selection && (!linked || linked > 2147483647);
  const params: GetChangeCalendarParams = selection
    ? { zone, ...selection, q: search || undefined }
    : { zone, focus: linked };
  const query = useQuery({
    queryKey: ["change-calendar", user?.id, user?.role, user?.accessRevision, params],
    queryFn: ({ signal }) => getChangeCalendar(params, { signal }),
    enabled: !pending && !invalid,
    refetchInterval: 12000,
    refetchOnWindowFocus: "always",
    retry: false,
    gcTime: 0,
  });
  // Never retain old rows or counts after an access error or query change.
  const failed = invalid || (!pending && query.isError);
  const data = failed || pending ? undefined : query.data;
  const month = data?.month ?? selection?.month;
  const day = data ? data.day : selection?.day;
  const unavailable = invalid || (query.error as { status?: number } | null)?.status === 403;
  const target = useRef<HTMLAnchorElement>(null);
  const hasLink = !!data && !selection;
  useEffect(() => {
    if (hasLink) target.current?.scrollIntoView?.({ block: "nearest" });
  }, [hasLink]);

  return (
    <div className="space-y-4">
      <Input
        className="max-w-lg"
        type="search"
        aria-label="Filter by title or change number"
        placeholder="Filter by title or change number…"
        maxLength={100}
        value={filter}
        disabled={!month}
        onChange={(event) => {
          if (!month) return;
          setFilter(event.target.value);
          select({ month, day, page: 1 });
        }}
      />
      <section className={panel} aria-label="Change calendar">
        {month && (
          <MonthHeader month={month} onMove={(delta) => select({ month: adjacent(month, delta), page: 1 })} />
        )}
        {failed ? (
          <div className="space-y-3">
            <p role="alert">
              {unavailable
                ? "This calendar or linked change is unavailable."
                : "Could not load the change calendar. Try again."}
            </p>
            <div className="flex flex-wrap gap-2">
              {!invalid && (
                <Button variant="outline" onClick={() => void query.refetch()}>
                  Retry
                </Button>
              )}
              {!selection && (
                <Button onClick={() => select({ month: currentMonth(), page: 1 })}>Open current month</Button>
              )}
            </div>
          </div>
        ) : !data ? (
          <p role="status">Loading change calendar…</p>
        ) : (
          <>
            <div className="grid grid-cols-7 gap-1 text-center text-sm">
              {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((k) => (
                <span key={k} aria-hidden>
                  {k}
                </span>
              ))}
              {data.counts.map((n, i) => (
                <button
                  key={i}
                  onClick={() =>
                    select({ month: data.month, day: day === i + 1 ? undefined : i + 1, page: 1 })
                  }
                  style={
                    i === 0
                      ? { gridColumnStart: new Date(data.month + "-01T00:00Z").getUTCDay() + 1 }
                      : undefined
                  }
                  aria-label={`Day ${i + 1}, ${n} ${n === 1 ? "change" : "changes"}`}
                  aria-pressed={day === i + 1}
                  className={`min-h-12 min-w-0 rounded-md border aria-pressed:ring-2 ring-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${n ? "bg-primary/15 font-bold" : ""}`}
                >
                  {i + 1}
                  {n > 0 && <span className="block text-xs [overflow-wrap:anywhere]">{n}</span>}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className={muted}>
                Planned starts · {zone}
                {search && " · Filtered results"}
              </p>
              {day && (
                <Button variant="outline" onClick={() => select({ month: data.month, page: 1 })}>
                  Show full month
                </Button>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-semibold" aria-live="polite">
                {day ? `Day ${day}` : "Full month"} · {data.total} {data.total === 1 ? "change" : "changes"}
              </h3>
              {data.pages > 1 && (
                <nav aria-label="Calendar pages" className="flex flex-wrap items-center gap-2 text-sm">
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Previous page"
                    disabled={data.page === 1}
                    onClick={() => select({ month: data.month, day, page: data.page - 1 })}
                  >
                    <ChevronLeft aria-hidden />
                  </Button>
                  <span role="status">
                    Page {data.page} of {data.pages}
                  </span>
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Next page"
                    disabled={data.page === data.pages}
                    onClick={() => select({ month: data.month, day, page: data.page + 1 })}
                  >
                    <ChevronRight aria-hidden />
                  </Button>
                </nav>
              )}
            </div>
            {!data.total ? (
              <p role="status" className={muted}>
                {search
                  ? "No matching changes. Try a different title or change number."
                  : day
                    ? "No changes start on this day."
                    : "No changes start this month."}
              </p>
            ) : (
              <ChangeList rows={data.changes} focus={linked} target={target} />
            )}
          </>
        )}
      </section>
    </div>
  );
}

function MonthHeader({ month, onMove }: { month: string; onMove: (delta: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Button
        variant="outline"
        size="icon"
        onClick={() => onMove(-1)}
        disabled={month === "0001-01"}
        aria-label="Previous month"
      >
        <ChevronLeft aria-hidden />
      </Button>
      <h2 className="font-semibold text-center" aria-live="polite">
        {new Date(month + "-01T00:00Z").toLocaleDateString(undefined, {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        })}
      </h2>
      <Button
        variant="outline"
        size="icon"
        onClick={() => onMove(1)}
        disabled={month === "9999-12"}
        aria-label="Next month"
      >
        <ChevronRight aria-hidden />
      </Button>
    </div>
  );
}

export function ChangeList({
  rows,
  focus,
  target,
}: {
  rows: (ChangeSummary | ChangeCalendarEntry)[];
  focus?: number;
  target?: React.Ref<HTMLAnchorElement>;
}) {
  if (!rows.length) return <p className={muted}>No changes in this view.</p>;
  return rows.map((c) => (
    <Link
      key={c.id}
      ref={c.id === focus ? target : undefined}
      aria-current={c.id === focus ? "true" : undefined}
      href={`/changes/${c.id}`}
      className={
        "flex flex-wrap gap-2 justify-between items-center border-t pt-3 hover:text-primary " +
        (c.id === focus ? "border-l-2 border-primary bg-primary/5 p-3" : "")
      }
    >
      <div className="min-w-0">
        <p className="font-semibold">
          #{c.id} · {c.title} v{c.version}
        </p>
        <p className={muted}>
          {new Date(c.due).toLocaleString(undefined, { timeZoneName: "short" })} ·{" "}
          {"ids" in c ? c.ids.length : c.deviceCount} devices
          {c.sourceId ? ` · Recovery of #${c.sourceId}` : ""}
        </p>
      </div>
      <Status state={c.paused ? "paused" : c.state} />
    </Link>
  ));
}
