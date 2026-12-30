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
