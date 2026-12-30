import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import {
  getGetScheduleCalendarQueryKey,
  useGetScheduleCalendar,
  type GetScheduleCalendarParams,
  type ScheduleCalendar,
} from "@workspace/api-client-react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  RefreshCw,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/auth-context";
import { windowLabel } from "../jobs/rollout-settings";
import ScheduleHistoryButton from "./history";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const monthName = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" });
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 0 });
const runs = (n: number, matching = false) =>
  `${n.toLocaleString()} ${matching ? "matching " : ""}${n === 1 ? "run" : "runs"}`;
// A page number or a time to start from, never both.
type Selection = { year: number; month: number; day: number; page?: number; time?: string };
function today(): Selection {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), page: 1 };
}

export default function ScheduleCalendarView() {
  const { user } = useAuth();
  const [selection, select] = useState(today);
  const { year, month, day, page, time } = selection;
  // Kept apart from the date, so choosing another one keeps the search.
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const pending = filter.trim() !== search;
  useEffect(() => {
    const timer = setTimeout(() => setSearch(filter.trim()), 300);
    return () => clearTimeout(timer);
  }, [filter]);
  function find(value: string) {
    setFilter(value);
    select({ year, month, day, page: 1 });
  }
  // The text stays when the date changes, to check the same time on another day.
  const [clockTime, setClockTime] = useState("");
  // Counts requests to jump. The number is kept until its row has had focus.
  const jumps = useRef({ asked: 0, done: 0 });
  function jump() {
    jumps.current.asked++;
    select({ year, month, day, time: clockTime });
  }
  function clear() {
    find("");
    setSearch("");
    field.current?.focus();
  }
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const params: GetScheduleCalendarParams = {
    year,
    month,
    zone,
    day,
    page,
    time,
    q: search || undefined,
  };
  const scope = `${user?.id}:${user?.role}:${user?.accessRevision}`;
  const query = useGetScheduleCalendar(params, {
    query: {
      queryKey: [...getGetScheduleCalendarQueryKey(params), scope],
      enabled: !pending,
      // Preserve focus on the pager, but never carry results between dates, searches or accounts.
      placeholderData: (previous, prior) =>
        previous &&
        prior?.queryKey.at(-1) === scope &&
        (prior.queryKey.at(-2) as GetScheduleCalendarParams).q === params.q &&
        previous.year === year &&
        previous.month === month &&
        previous.zone === zone &&
        previous.day === day
          ? previous
          : undefined,
      retry: false,
      staleTime: 0,
      gcTime: 0,
      refetchOnMount: "always",
      refetchInterval: 60_000,
    },
  });
  // Counts for an earlier search must not stand beside the new text.
  const failed = query.isError && !pending;
  const data = failed || pending ? undefined : query.data;
  const now = today();
  // Use UTC only to lay out the Gregorian grid. The API owns the actual
  // time-zone boundaries, per-day totals and chronological page.
  const first = new Date(Date.UTC(year, month - 1, 1));
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const name = monthName.format(first);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  function shiftMonth(delta: number) {
    const d = new Date(Date.UTC(year, month - 1 + delta, 1));
    select({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: 1, page: 1 });
  }
  function onKey(event: KeyboardEvent, date: number) {
    const target: Record<string, number> = {
      ArrowLeft: date - 1,
      ArrowRight: date + 1,
      ArrowUp: date - 7,
      ArrowDown: date + 7,
      Home: 1,
      End: days,
    };
    if (event.altKey || event.metaKey || event.ctrlKey || !Object.hasOwn(target, event.key)) return;
    event.preventDefault();
    buttons.current[Math.min(days, Math.max(1, target[event.key]))]?.focus();
  }
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <search className="flex min-w-0 flex-wrap items-end gap-2 xl:col-span-2">
        <label className="min-w-0 flex-1 basis-56 space-y-1 text-sm font-medium sm:max-w-md">
          Find a schedule or job in this month
          <Input
            ref={field}
            maxLength={100}
            autoComplete="off"
            placeholder="Part of a name"
            value={filter}
            onChange={(event) => find(event.target.value)}
          />
        </label>
        {filter && (
          <Button variant="outline" onClick={clear}>
            Clear search
          </Button>
        )}
      </search>
      <Card className="min-w-0 p-3 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold sm:text-xl" data-testid="calendar-month-title">
            {name} {year}
          </h2>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" onClick={() => select(today())}>
              Today
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Previous month"
              onClick={() => shiftMonth(-1)}
              disabled={year === 1900 && month === 1}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Next month"
              onClick={() => shiftMonth(1)}
              disabled={year === 9999 && month === 12}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
        <div className="mt-1 mb-4 flex items-center justify-between gap-2 text-sm">
          <div role="status" className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
            {data ? (
              data.total ? (
                <>
                  <strong className="font-semibold text-foreground">{runs(data.total, !!search)}</strong>{" "}
                  upcoming in {name}
                </>
              ) : search ? (
                `No upcoming runs in ${name} match “${search}”.`
              ) : (
                `No upcoming runs in ${name}.`
              )
            ) : failed ? (
              "Counts unavailable"
            ) : (
              "Loading upcoming runs…"
            )}
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Refresh calendar"
            onClick={() => query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw className={`size-4 ${query.isFetching ? "motion-safe:animate-spin" : ""}`} />
          </Button>
        </div>
        <div className="mb-2 grid grid-cols-7 text-center text-xs font-medium text-muted-foreground">
          {weekdays.map((w) => (
            <span key={w}>{w}</span>
          ))}
        </div>
        <div
          role="group"
          aria-label={`Choose a date in ${name} ${year}`}
          className="grid grid-cols-7 gap-0.5 sm:gap-1.5"
        >
          {Array.from({ length: days }, (_, i) => {
            const date = i + 1;
            const current = year === now.year && month === now.month && date === now.day;
            const active = day === date;
            const count = data?.counts[i];
            const label = `${name} ${date}, ${year}${count === undefined ? "" : `, ${runs(count, !!search)}`}`;
            return (
              <button
                type="button"
                key={date}
                data-testid={`calendar-day-${date}`}
                ref={(node) => {
                  buttons.current[date] = node;
                }}
                style={i === 0 ? { gridColumnStart: first.getUTCDay() + 1 } : undefined}
                title={label}
                aria-label={label}
                aria-pressed={active}
                aria-current={current ? "date" : undefined}
                aria-controls="scheduled-day"
                onKeyDown={(e) => onKey(e, date)}
                onClick={() => select({ year, month, day: date, page: 1 })}
                className={`flex h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-md border tabular-nums focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-16 ${
                  active
                    ? "border-primary bg-primary/15"
                    : `hover:bg-accent ${current ? "border-primary" : "border-border"}`
                }`}
              >
                <span className={`text-sm ${active || current ? "font-bold" : ""}`}>{date}</span>
                <span
                  aria-hidden
                  className={`min-h-4 rounded px-0.5 text-[10px] font-semibold leading-4 sm:px-1.5 sm:text-xs ${count ? "bg-primary/15 text-foreground" : ""}`}
                >
                  {count === undefined ? "–" : count ? (count >= 1000 ? compact.format(count) : count) : ""}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-4 space-y-1 border-t pt-3 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
          <p>
            Dates and times: <strong className="font-medium text-foreground">{zone}</strong>
            {data && data.schedulerZone !== zone && <> · Scheduler clock: {data.schedulerZone}</>}
          </p>
          <p>
            Counts include planned starts outside maintenance windows. Actual runs depend on checks at
            dispatch.
          </p>
        </div>
      </Card>
      <Card id="scheduled-day" className="min-w-0 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <CalendarDays aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <h3 className="text-lg font-semibold">
            {name} {day}, {year}
          </h3>
        </div>
        {failed ? (
          <div className="mt-4 space-y-3" role="alert">
            <p className="text-sm">Could not load the complete calendar. Try again.</p>
            <Button variant="outline" onClick={() => query.refetch()}>
              Retry
            </Button>
          </div>
        ) : data ? (
          <DayRuns
            data={data}
            loading={query.isPlaceholderData}
            matching={!!search}
            go={(page) => select({ year, month, day, page })}
            time={clockTime}
            setTime={setClockTime}
            jump={jump}
            jumps={jumps}
          />
        ) : (
          <p className="py-4 text-sm text-muted-foreground" role="status">
            Loading day…
          </p>
        )}
      </Card>
    </div>
  );
}

function DayRuns({
  data,
  loading,
  matching,
  go,
  time,
  setTime,
  jump,
  jumps,
}: {
  data: ScheduleCalendar;
  loading: boolean;
  matching: boolean;
  go: (n: number) => void;
  time: string;
  setTime: (value: string) => void;
  jump: () => void;
  jumps: RefObject<{ asked: number; done: number }>;
}) {
  const { entries, page, pages, pageSize, dayTotal, zone } = data;
  const found = loading ? undefined : data.jump;
  const form = useRef<HTMLFormElement>(null);
  const row = useRef<HTMLLIElement>(null);
  // Runs after every render, because repeating a jump loads nothing new.
  useEffect(() => {
    if (!found || jumps.current.done === jumps.current.asked) return;
    jumps.current.done = jumps.current.asked;
    // Leave focus alone if the user moved on while the page loaded.
    const active = document.activeElement;
    if (active === document.body || form.current?.contains(active)) row.current?.focus();
  });
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "shortOffset",
  });
  if (!dayTotal)
    return (
      <p className="mt-4 text-sm text-muted-foreground" role="status">
        {!matching
          ? "No upcoming runs on this day."
          : data.total
            ? "No matching runs on this day. Days with a number have matches."
            : "No matching runs on this day. Try part of the name, or another month."}
      </p>
    );
  const offset = (page - 1) * pageSize;
  const noun = matching ? "matching runs" : "runs";
  const from = found && clock.format(new Date(found.from)).split(" ");
  return (
    <>
      <form
        ref={form}
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          jump();
        }}
      >
        <label className="space-y-1 text-sm font-medium">
          Go to time
          <Input
            type="time"
            required
            className="w-36 [color-scheme:dark] [.light_&]:[color-scheme:light]"
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
        </label>
        <Button type="submit" variant="outline">
          Go
        </Button>
      </form>
      {/* Always present, so a new message is announced. */}
      <div role="status" className="text-sm">
        {found && from && (found.clock !== "once" || found.index === undefined) && (
          <p className="mt-2">
            {found.clock === "twice" &&
              `This time happens twice on this date. Searching from the first, ${from[1]}. `}
            {found.clock === "skipped" && "The clocks skip this time on this date. "}
            {found.index !== undefined
              ? found.clock === "skipped" && `Searching from ${from[0].slice(0, 5)}, ${from[1]}.`
              : `No ${noun} start at or after this time. Showing the last ones of the day.`}
          </p>
        )}
      </div>
      <p role="status" className="mt-1 text-sm tabular-nums text-muted-foreground">
        {loading
          ? "Loading page…"
          : `${(offset + 1).toLocaleString()}–${(offset + entries.length).toLocaleString()} of ${runs(dayTotal, matching)}`}
      </p>
      {pages > 1 && (
        <nav aria-label="Scheduled runs" className="mt-3 flex flex-wrap items-center justify-between gap-1">
          <Button
            variant="outline"
            size="icon"
            aria-label="First page"
            disabled={page <= 1}
            onClick={() => go(1)}
          >
            <ChevronsLeft className="size-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => go(page - 1)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="mx-auto text-sm tabular-nums">
            {page.toLocaleString()} / {pages.toLocaleString()}
          </span>
          <Button
            variant="outline"
            size="icon"
            aria-label="Next page"
            disabled={page >= pages}
            onClick={() => go(page + 1)}
          >
            <ChevronRight className="size-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Last page"
            disabled={page >= pages}
            onClick={() => go(pages)}
          >
            <ChevronsRight className="size-4" />
          </Button>
        </nav>
      )}
      {!loading && (
        <ol
          key={page}
          aria-label="Projected runs"
          tabIndex={0}
          className="mt-4 max-h-[28rem] divide-y overflow-y-auto border-t focus-visible:outline-ring"
        >
          {entries.map((entry, index) => {
            const target = found?.index === index;
            const [time, offset] = clock.format(new Date(entry.datetime)).split(" ");
            return (
              <li
                key={`${entry.scheduleId}:${entry.datetime}`}
                ref={target ? row : undefined}
                tabIndex={target ? -1 : undefined}
                aria-current={target ? "true" : undefined}
                className={`flex gap-3 py-3 pr-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:gap-5 ${
                  target ? "border-l-2 border-l-primary bg-primary/10 pl-2" : ""
                }`}
              >
                <time dateTime={entry.datetime} className="shrink-0 text-sm font-medium tabular-nums">
                  {time}
                  <span className="block text-xs font-normal text-muted-foreground">{offset}</span>
                </time>
                <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                  <p className="text-sm font-medium">{entry.scheduleName}</p>
                  <p className="text-xs text-muted-foreground">{entry.jobName}</p>
                  <ScheduleHistoryButton id={entry.scheduleId} name={entry.scheduleName} />
                  {entry.window && (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      <strong
                        className={
                          entry.windowOpen ? "text-foreground" : "text-amber-400 [.light_&]:text-amber-800"
                        }
                      >
                        {entry.windowOpen ? "Inside window" : "Outside window"}
                      </strong>{" "}
                      · {windowLabel(entry.window)}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
