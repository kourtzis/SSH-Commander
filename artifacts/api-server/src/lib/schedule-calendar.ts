import type {
  GetScheduleCalendarParams,
  MaintenanceWindow,
  ScheduleCalendar,
  ScheduleCalendarEntry,
} from "@workspace/api-zod";
import { computeNextRun, type ScheduleRow } from "./schedule-math.js";
import { windowOpen } from "./rollout-policy.js";

const dayMs = 86_400_000;
const pageSize = 30;
export type CalendarSource = ScheduleRow & { jobName: string; window: MaintenanceWindow | null };
// Local midnight is where the day would begin at this span's offset, so an
// instant minus midnight is its local clock time.
type Span = { day: number; start: number; end: number; midnight: number };
type Series = { first: number; step: number; count: number; source: CalendarSource };

// Split UTC time at offset changes, then intersect each constant-offset
// span with local dates. This also covers skipped or repeated midnights,
// half-hour shifts and dates at the edges of the UTC month.
function localDays(year: number, month: number, zone: string) {
  const start = Date.UTC(year, month - 1, 1);
  const end = Date.UTC(year, month, 1);
  const length = (end - start) / dayMs;
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const offset = (at: number) => {
    const parts = Object.fromEntries(clock.formatToParts(at).map((p) => [p.type, Number(p.value)]));
    return (
      Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) -
      Math.floor(at / 1000) * 1000
    );
  };
  const spans: Span[] = [];
  let from = start - dayMs;
  let shift = offset(from);
  // IANA transitions are separated by more than six hours. Locate the
  // exact change in each affected block without walking occurrences.
  for (let probe = from + dayMs / 4; probe <= end + dayMs; probe += dayMs / 4) {
    const next = offset(probe);
    if (next === shift && probe < end + dayMs) continue;
    let until = probe;
    if (next !== shift) {
      let lo = probe - dayMs / 4;
      while (until - lo > 1) {
        const mid = Math.floor((lo + until) / 2);
        if (offset(mid) === shift) lo = mid;
        else until = mid;
      }
    }
    for (let index = 0; index < length; index++) {
      const midnight = start + index * dayMs - shift;
      const low = Math.max(midnight, from);
      const high = Math.min(midnight + dayMs, until);
      if (low < high) spans.push({ day: index + 1, start: low, end: high, midnight });
    }
    from = until;
    shift = next;
  }
  return { length, spans };
}

function before(series: Series, instant: number) {
  return Math.max(0, Math.min(series.count, Math.ceil((instant - series.first) / series.step)));
}

// Find the first moment of a day whose local clock shows this time or later.
// A repeated time means its first occurrence; a skipped one, the clock change.
function locate(spans: Span[], day: number, time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  const wall = (hours * 60 + minutes) * 60_000;
  const reached = spans.filter((s) => s.day === day && s.midnight + wall < s.end);
  const shown = reached.filter((s) => s.midnight + wall >= s.start).length;
  return {
    from: reached.length
      ? Math.max(reached[0].start, reached[0].midnight + wall)
      : // Past the last moment of the day, which can itself have been skipped.
        (spans.filter((s) => s.day <= day).at(-1)?.end ?? spans[0].start),
    clock: shown > 1 ? ("twice" as const) : shown ? ("once" as const) : ("skipped" as const),
  };
}

// Locate a page by rank, not by expanding earlier pages. Each series is
// either an arithmetic progression or a single instant. A schedule's ID
// breaks ties, including when a page starts partway through a tied instant.
function readPage(series: Series[], offset: number): ScheduleCalendarEntry[] {
  if (!series.length) return [];
  let low = Infinity,
    high = -Infinity;
  for (const s of series) {
    low = Math.min(low, s.first);
    high = Math.max(high, s.first + (s.count - 1) * s.step);
  }
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const rank = series.reduce((n, s) => n + before(s, mid + 1), 0);
    if (rank <= offset) low = mid + 1;
    else high = mid;
  }
  const cursors = series
    .map((s) => {
      const index = before(s, low);
      offset -= index;
      return { ...s, index, time: s.first + index * s.step };
    })
    .filter((s) => s.index < s.count)
    .sort((a, b) => a.source.id - b.source.id);
  const advance = (s: (typeof cursors)[number]) => {
    s.index++;
    s.time = s.index < s.count ? s.time + s.step : Infinity;
  };
  for (const s of cursors) {
    if (!offset) break;
    if (s.time === low) {
      advance(s);
      offset--;
    }
  }
  const result: ScheduleCalendarEntry[] = [];
  while (result.length < pageSize) {
    const current = cursors.reduce((a, b) => (b.time < a.time ? b : a));
    if (!Number.isFinite(current.time)) break;
    const { source, time } = current;
    const instant = new Date(time);
    result.push({
      scheduleId: source.id,
      scheduleName: source.name,
      jobName: source.jobName,
      datetime: instant.toISOString(),
      ...(source.window && { window: source.window, windowOpen: windowOpen(source.window, instant) }),
    });
    advance(current);
  }
  return result;
}

// Match either name, literally and ignoring case, as the Scheduler list does.
// Compare here, not in SQL: the database's lower() can skip non-Latin letters.
export function nameSearch(q = "") {
  const text = q.trim().toLowerCase();
  return (...names: string[]) => !text || names.some((name) => name.toLowerCase().includes(text));
}

// Fold authorized schedule batches into at most 31 counters plus a compact
// series per schedule intersecting the requested day. No dispatch or job I/O.
export function scheduleCalendar(request: GetScheduleCalendarParams, now = Date.now()) {
  const schedulerZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { year, month, day, zone = schedulerZone } = request;
  const { spans, length } = localDays(year, month, zone);
  const counts = Array<number>(length).fill(0);
  const selected: Series[] = [];
  const start = Math.max(spans[0].start, now);
  const end = spans[spans.length - 1].end;
  function add(source: CalendarSource) {
    if (!source.enabled || !source.nextRunAt || start >= end) return;
    const anchor = source.nextRunAt.getTime();
    if (anchor >= end) return;
    if (source.type === "interval") {
      const step = (source.intervalMinutes ?? 0) * 60_000;
      if (step <= 0 || !Number.isSafeInteger(step)) throw Error("Invalid interval");
      for (const span of spans) {
        const floor = Math.max(start, span.start, anchor);
        if (floor >= span.end) continue;
        const first = anchor + Math.ceil((floor - anchor) / step) * step;
        if (first >= span.end) continue;
        const count = Math.ceil((span.end - first) / step);
        counts[span.day - 1] += count;
        if (span.day === day) selected.push({ first, step, count, source });
      }
      return;
    }
    // nextRunAt is authoritative for the first slot. Later wall-clock
    // recurrences use the dispatcher’s local Date rules, not the display zone.
    let run = anchor >= start ? source.nextRunAt : computeNextRun(source, new Date(start - 1));
    let index = 0;
    while (run && +run < end) {
      const first = +run;
      while (index < spans.length && spans[index].end <= first) index++;
      const span = spans[index];
      if (span && first >= Math.max(start, span.start)) {
        counts[span.day - 1]++;
        if (span.day === day) selected.push({ first, step: 1, count: 1, source });
      }
      run = computeNextRun(source, run);
      if (run && +run <= first) throw Error("Invalid recurrence");
    }
  }
  function result(): ScheduleCalendar {
    const dayTotal = day ? counts[day - 1] : 0;
    const pages = Math.max(1, Math.ceil(dayTotal / pageSize));
    let page = Math.min(pages, request.page ?? 1);
    let jump: ScheduleCalendar["jump"];
    if (day && request.time) {
      const { from, clock } = locate(spans, day, request.time);
      // Rank the start among the day's runs. Earlier pages are never expanded.
      const rank = selected.reduce((n, s) => n + before(s, from), 0);
      const found = rank < dayTotal;
      page = found ? Math.floor(rank / pageSize) + 1 : pages;
      jump = { from: new Date(from).toISOString(), clock, ...(found && { index: rank % pageSize }) };
    }
    return {
      year,
      month,
      zone,
      schedulerZone,
      day,
      counts,
      total: counts.reduce((n, c) => n + c, 0),
      dayTotal,
      page,
      pages,
      pageSize,
      entries: readPage(selected, (page - 1) * pageSize),
      ...(jump && { jump }),
    };
  }
  return { add, result, end };
}
