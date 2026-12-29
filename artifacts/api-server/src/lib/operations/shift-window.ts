import { GetShiftHandoverQueryParams } from "@workspace/api-zod";

const hour = 3600000;

// Match both offsets on either side of a clock change. A skipped minute
// has no matching instant; a repeated one has two. Never silently normalize
// dates or choose one of two shifts with the same local boundary.
function resolve(wall: string, clock: Intl.DateTimeFormat) {
  const naive = Date.parse(`${wall}:00Z`);
  if (!Number.isFinite(naive)) return;
  const local = (ms: number) => clock.format(ms).replace(" ", "T");
  const candidates = new Set<number>();
  for (const hours of [-24, 0, 24]) {
    const sample = naive + hours * hour;
    const offset = Date.parse(`${local(sample)}:00Z`) - sample;
    if (local(naive - offset) === wall) candidates.add(naive - offset);
  }
  if (candidates.size === 1) return new Date([...candidates][0]);
  return undefined;
}

export function shiftWindow(input: Record<string, unknown>, now = Date.now()) {
  if (Object.values(input).some((v) => typeof v !== "string" || v.length > 80)) return;
  const parsed = GetShiftHandoverQueryParams.strict().safeParse(input);
  if (!parsed.success || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(parsed.data.zone)) return;
  try {
    const clock = new Intl.DateTimeFormat("sv-SE", {
      timeZone: parsed.data.zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const from = resolve(parsed.data.from, clock),
      to = resolve(parsed.data.to, clock);
    if (!from || !to || to <= from || +to > now || +to - +from > 48 * hour) return;
    return { from, to, zone: clock.resolvedOptions().timeZone };
  } catch {
    return;
  }
}

export type ShiftWindow = NonNullable<ReturnType<typeof shiftWindow>>;
