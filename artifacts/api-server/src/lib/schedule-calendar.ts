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
type Span = { day: number; start: number; end: number };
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
      if (low < high) spans.push({ day: index + 1, start: low, end: high });
    }
    from = until;
    shift = next;
  }
  return { length, spans };
}

function before(series: Series, instant: number) {
  return Math.max(0, Math.min(series.count, Math.ceil((instant - series.first) / series.step)));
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
    const page = Math.min(pages, request.page ?? 1);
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
    };
  }
  return { add, result, end };
}
