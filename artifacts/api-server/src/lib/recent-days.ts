// The last seven local dates, today included, and the instant each one starts.
// Counting whole dates keeps "days affected" at seven or fewer; a rolling
// 168 hours would touch eight.
const count = 7;
const hour = 3_600_000;

export function recentDays(asOf: Date, zone: string) {
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const today = Date.parse(local.format(asOf));
  const dates = Array.from({ length: count }, (_, i) =>
    new Date(today - (count - 1 - i) * 24 * hour).toISOString().slice(0, 10),
  );
  // Find each start by searching, because a clock change can make a day 23 or
  // 25 hours long or skip midnight itself. PostgreSQL is not asked: it can read
  // a zone name such as CET as a fixed offset without summer time.
  const starts = dates.map((date) => {
    let before = Date.parse(date) - 15 * hour;
    let within = Date.parse(date) + 15 * hour;
    while (within - before > 1) {
      const middle = Math.floor((before + within) / 2);
      if (local.format(middle) >= date) within = middle;
      else before = middle;
    }
    return new Date(within);
  });
  return { zone, first: dates[0], last: dates[count - 1], starts };
}
