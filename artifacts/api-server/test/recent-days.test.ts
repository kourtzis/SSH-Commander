import { expect, it } from "vitest";
import { recentDays } from "../src/lib/recent-days.js";

it("starts each of the last seven local dates where a minute-by-minute search finds it", () => {
  for (const [zone, now, first, hours] of [
    ["UTC", "2026-12-31T00:00:00Z", "2026-12-25", 24],
    // One second before and after midnight in Athens are different windows.
    ["Europe/Athens", "2026-12-30T21:59:59Z", "2026-12-24", 24],
    ["Europe/Athens", "2026-12-30T22:00:00Z", "2026-12-25", 24],
    // Clocks go forward on March 29 and back on October 25.
    ["Europe/Athens", "2026-03-31T12:00:00Z", "2026-03-25", 23],
    ["Europe/Athens", "2026-10-27T12:00:00Z", "2026-10-21", 25],
    // Midnight itself is skipped in Havana on March 8.
    ["America/Havana", "2026-03-10T12:00:00Z", "2026-03-04", 23],
    ["Pacific/Kiritimati", "2026-12-30T12:00:00Z", "2026-12-25", 24],
    ["Etc/GMT+12", "2026-12-30T12:00:00Z", "2026-12-24", 24],
    // PostgreSQL reads this name as a fixed offset, without summer time.
    ["CET", "2026-07-05T22:30:00Z", "2026-06-30", 24],
  ] as const) {
    const days = recentDays(new Date(now), zone);
    const date = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short" });
    const where = `${zone} ${now}`;
    expect([days.first, days.last, days.starts.length], where).toEqual([first, date.format(new Date(now)), 7]);
    let at = Date.parse(first) - 30 * 3_600_000;
    for (const start of days.starts) {
      const wanted = date.format(start);
      while (date.format(at) < wanted) at += 60_000;
      expect(start.toISOString(), where).toBe(new Date(at).toISOString());
      expect(date.format(+start - 1) < wanted, where).toBe(true);
    }
    const lengths = days.starts.slice(1).map((start, i) => (+start - +days.starts[i]) / 3_600_000);
    expect(new Set(lengths.filter((h) => h !== 24)), where).toEqual(new Set(hours === 24 ? [] : [hours]));
    expect(+days.starts[6] <= Date.parse(now), where).toBe(true);
  }
});
