import { describe, expect, it } from "vitest";
import { nameSearch, scheduleCalendar, type CalendarSource } from "../src/lib/schedule-calendar.js";
import { computeNextRun } from "../src/lib/schedule-math.js";

const selection = { year: 2028, month: 1, zone: "UTC", day: 31 };
const source = (props: Partial<CalendarSource> = {}) =>
  ({
    id: 1,
    name: "Heartbeat",
    jobName: "Collect status",
    enabled: true,
    type: "interval",
    nextRunAt: new Date("2020-01-01T00:00Z"),
    intervalMinutes: 5,
    window: null,
    ...props,
  }) as CalendarSource;
const before = Date.parse("2026-01-01T00:00Z");

describe("Recurring schedule calendar", () => {
  it("matches part of either name literally, in any alphabet, and nothing across the two", () => {
    const names = ["Nightly 50%_backup (A+B)", "Έλεγχος ΔΙΚΤΥΟΥ"] as const;
    for (const q of [undefined, "", "  ", "NIGHT", " 50%_b ", "(a+b)", "δικτύου".replace("ύ", "υ"), "έλεγχ"])
      expect(nameSearch(q)(...names), String(q)).toBe(true);
    for (const q of ["%", "_"].map((c) => c + c).concat(".*", "50 backup", "(A+B) Έλεγχος", "\\"))
      expect(nameSearch(q)(...names), q).toBe(false);
  });
  it("opens the first start at or after a local time, exactly as a minute-by-minute search would", () => {
    for (const [zone, year, month, day, clock, time] of [
      ["Europe/Athens", 2028, 12, 31, "once", "23:41"],
      ["Europe/Athens", 2028, 3, 26, "skipped", "03:30"],
      ["Europe/Athens", 2028, 10, 29, "twice", "03:30"],
      ["Europe/Athens", 2028, 10, 29, "once", "04:00"],
      ["Australia/Lord_Howe", 2028, 4, 2, "twice", "01:45"],
      // Midnight itself is skipped here, and the last hour of a day repeats there.
      ["America/Havana", 2028, 3, 12, "skipped", "00:00"],
      ["America/Nuuk", 2028, 10, 28, "twice", "23:10"],
      ["UTC", 2028, 1, 31, "once", "00:00"],
    ] as const) {
      const local = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "short" });
      const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      let from = Date.UTC(year, month - 1, day - 1);
      while (!(local.format(from).startsWith(date) && local.format(from).slice(11) >= time)) from += 60_000;
      const read = (more: object) => {
        const view = scheduleCalendar({ year, month, zone, day, ...more }, before);
        // 37 schedules share each start, so one start always spans two pages.
        for (let id = 37; id > 0; id--) view.add(source({ id, intervalMinutes: 7 }));
        view.add(source({ id: 99, type: "once", nextRunAt: new Date(from) }));
        return view.result();
      };
      const jumped = read({ time });
      const all = [];
      for (let page = 1; page <= jumped.pages; page++) all.push(...read({ page }).entries);
      const rank = all.findIndex((entry) => Date.parse(entry.datetime) >= from);
      const where = `${zone} ${date} ${time}`;
      expect(jumped.jump, where).toEqual({ from: new Date(from).toISOString(), clock, index: rank % 30 });
      expect(jumped.page, where).toBe(Math.floor(rank / 30) + 1);
      expect(jumped.entries, where).toEqual(all.slice((jumped.page - 1) * 30, jumped.page * 30));
      expect(jumped, where).toMatchObject({ dayTotal: all.length, total: read({}).total });
    }
  });
  it("says when no start is left, starts from now today, and survives a date that never happened", () => {
    const morning = source({ type: "daily", timeOfDay: "09:00", nextRunAt: new Date("2028-01-01T09:00Z") });
    const view = scheduleCalendar({ ...selection, time: "09:01" }, before);
    for (let id = 31; id > 0; id--) view.add({ ...morning, id });
    const none = view.result();
    expect(none).toMatchObject({ page: 2, pages: 2, dayTotal: 31 });
    expect(none.jump).toEqual({ from: "2028-01-31T09:01:00.000Z", clock: "once" });

    const today = scheduleCalendar({ ...selection, time: "08:00" }, Date.parse("2028-01-31T20:02Z"));
    today.add(source());
    expect(today.result().entries[today.result().jump!.index!].datetime).toBe("2028-01-31T20:05:00.000Z");

    // Samoa went from December 29 straight to December 31.
    const samoa = { year: 2011, month: 12, day: 30, zone: "Pacific/Apia", time: "10:00" };
    const missing = scheduleCalendar(samoa, Date.parse("2011-01-01T00:00Z"));
    missing.add(source({ nextRunAt: new Date("2011-01-01T00:00Z") }));
    expect(missing.result()).toMatchObject({ dayTotal: 0, entries: [], page: 1 });
    expect(missing.result().jump).toEqual({ from: "2011-12-30T10:00:00.000Z", clock: "skipped" });
  });
  it("counts all 8,928 five-minute slots and pages the last day through 23:55", () => {
    const all = [];
    for (let page = 1; page <= 10; page++) {
      const view = scheduleCalendar({ ...selection, page }, before);
      view.add(source());
      const data = view.result();
      expect(data).toMatchObject({
        total: 8928,
        dayTotal: 288,
        counts: Array(31).fill(288),
        page,
        pages: 10,
      });
      expect(data.entries.length).toBe(page === 10 ? 18 : 30);
      all.push(...data.entries.map((e) => Date.parse(e.datetime)));
    }
    expect(all).toEqual(Array.from({ length: 288 }, (_, i) => Date.UTC(2028, 0, 31, 0, i * 5)));
  });
  it("preserves cadence and actual anchors, skips past, disabled and unscheduled rows", () => {
    const view = scheduleCalendar(selection, Date.parse("2028-01-31T23:50:10Z"));
    view.add(source({ enabled: false }));
    view.add(source({ nextRunAt: null }));
    view.add(source({ nextRunAt: new Date("2027-01-01T01:02:10Z") }));
    view.add(source({ type: "once", nextRunAt: new Date("2028-01-31T23:50:10Z") }));
    view.add(source({ type: "once", nextRunAt: new Date("2028-02-01T00:00Z") }));
    view.add(source({ type: "daily", timeOfDay: "23:55", nextRunAt: new Date("2028-02-01T23:55Z") }));
    expect(view.result().entries.map((e) => e.datetime.slice(11, 19))).toEqual([
      "23:50:10",
      "23:52:10",
      "23:57:10",
    ]);
  });
  it("pages through simultaneous starts late in a large month without expanding each run", () => {
    const view = scheduleCalendar({ ...selection, page: 2147483647 }, before);
    for (let id = 2000; id > 0; id--) view.add(source({ id, intervalMinutes: 1 }));
    const page = view.result();
    expect(page).toMatchObject({ total: 89_280_000, dayTotal: 2_880_000, page: 96000, pages: 96000 });
    expect(page.entries.map((e) => e.scheduleId)).toEqual(Array.from({ length: 30 }, (_, i) => 1971 + i));
    expect(page.entries.every((e) => e.datetime === "2028-01-31T23:59:00.000Z")).toBe(true);
  });
  it.each([
    ["America/New_York", 3, 8, 23],
    ["America/New_York", 11, 1, 25],
    ["Australia/Lord_Howe", 10, 4, 23.5],
    ["Australia/Lord_Howe", 4, 5, 24.5],
  ] as const)("counts local day lengths in %s month %s", (zone, month, day, hours) => {
    const view = scheduleCalendar({ year: 2026, month, day, zone }, before);
    view.add(source({ intervalMinutes: 30 }));
    expect(view.result().dayTotal).toBe(hours * 2);
    const instants = new Set(view.result().entries.map((e) => e.datetime));
    expect(instants.size).toBe(30);
    if (hours === 25) {
      expect(instants.has("2026-11-01T05:30:00.000Z")).toBe(true);
      expect(instants.has("2026-11-01T06:30:00.000Z")).toBe(true);
    }
  });
  it.each([
    ["Pacific/Kiritimati", 14],
    ["America/Los_Angeles", -8],
  ] as const)("includes only local month boundaries in %s", (zone, offset) => {
    const view = scheduleCalendar({ ...selection, zone }, before);
    const start = Date.UTC(2028, 0, 1, -offset),
      end = Date.UTC(2028, 1, 1, -offset);
    for (const instant of [start - 1, start, end - 1, end])
      view.add(source({ type: "once", nextRunAt: new Date(instant) }));
    const data = view.result();
    expect(data).toMatchObject({ total: 2, dayTotal: 1 });
    expect(data.counts[0]).toBe(1);
    expect(data.entries[0].datetime).toBe(new Date(end - 1).toISOString());
  });
  it("follows scheduler wall time for weekly, daily, clamped month ends and nonexistent fifth weekdays", () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const view = scheduleCalendar({ year: 2028, month: 2, day: 29, zone }, before);
    const rows = [
      source({ type: "daily", timeOfDay: "16:45" }),
      source({ id: 2, type: "weekly", daysOfWeek: [2], timeOfDay: "12:00" }),
      source({ id: 3, type: "monthly", monthlyMode: "dayOfMonth", dayOfMonth: 31, timeOfDay: "01:00" }),
      source({
        id: 4,
        type: "monthly",
        monthlyMode: "nthWeekday",
        nthWeek: 5,
        nthWeekday: 2,
        timeOfDay: "01:00",
      }),
      source({
        id: 5,
        type: "monthly",
        monthlyMode: "nthWeekday",
        nthWeek: 5,
        nthWeekday: 3,
        timeOfDay: "01:00",
      }),
    ];
    rows.forEach(view.add);
    const data = view.result();
    expect(data).toMatchObject({ total: 36, dayTotal: 4 });
    expect(data.entries.map((e) => e.scheduleId)).toEqual([3, 4, 2, 1]);
    for (const entry of data.entries)
      expect(entry.datetime).toBe(
        computeNextRun(rows[entry.scheduleId - 1], new Date(2028, 1, 29))?.toISOString(),
      );
  });
  it("keeps outside-window slots visible and evaluates overnight windows in their own zone", () => {
    const view = scheduleCalendar({ ...selection, day: 2 }, before);
    view.add(
      source({
        intervalMinutes: 60,
        window: { days: [6], start: "22:00", end: "04:00", zone: "Europe/Athens" },
      }),
    );
    const result = view.result();
    expect(result.dayTotal).toBe(24);
    expect(result.entries.slice(0, 3).map((e) => e.windowOpen)).toEqual([true, true, false]);
  });
});
