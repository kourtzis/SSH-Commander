import type { JobBlueprint, MaintenanceWindow, RolloutSettings, RolloutStatus } from "@workspace/api-zod";
import { isIP } from "node:net";

export class PolicyError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}
// Compare local wall-clock minutes for the actual instant. Nonexistent DST
// minutes never match, repeated minutes do. An overnight window belongs to
// the weekday on which it opens; its end minute is exclusive.
export function windowOpen(w?: MaintenanceWindow, at = new Date()) {
  if (!w) return true;
  const parts = wallClock(w.zone).formatToParts(at);
  return inWindow(w, parts);
}
// Reuse the IANA formatter when checking consecutive instants around a clock change.
function wallClock(zone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}
function inWindow(w: MaintenanceWindow, parts: Intl.DateTimeFormatPart[]) {
  const part = (key: string) => parts.find((p) => p.type === key)!.value;
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(part("weekday"));
  const time = part("hour") + ":" + part("minute");
  return w.start < w.end
    ? w.days.includes(day) && time >= w.start && time < w.end
    : (w.days.includes(day) && time >= w.start) || (w.days.includes((day + 6) % 7) && time < w.end);
}
// The schedule has a start but no duration. Use the remaining *continuous*
// opening, not tomorrow's UTC offset. An unrestricted run gets one hour as
// a planning estimate, never a reservation. Intervals are [start, end).
export function planningEnd(start: Date, w?: MaintenanceWindow) {
  if (!w) return new Date(+start + 3600000);
  const clock = wallClock(w.zone);
  if (!inWindow(w, clock.formatToParts(start))) return start;
  let time = Math.floor(+start / 60000) * 60000;
  for (let i = 0; i < 26 * 60; i++) {
    time += 60000;
    if (!inWindow(w, clock.formatToParts(time))) break;
  }
  return new Date(time);
}
export function validateDefinition(d: JobBlueprint) {
  const s = d.settings,
    w = s.window;
  if (!d.name.trim() || !d.scriptCode.trim() || !(d.targetGroupIds.length + d.targetRouterIds.length))
    throw new PolicyError("Provide a name, a script and at least one target.", 400);
  // Request schemas also reject fractions, but not the 32-bit database limit,
  // and saved definitions do not pass through them again.
  if (
    ![
      ...d.targetGroupIds,
      ...d.targetRouterIds,
      d.retryCount,
      d.retryBackoffSeconds,
      d.timeoutSeconds,
      s.batchSize,
      s.canary,
      s.delaySeconds,
      s.stopAt,
      ...(w?.days ?? []),
    ].every((n) => Number.isSafeInteger(n) && n <= 2147483647)
  )
    throw new PolicyError("Use whole numbers within the allowed range.", 400);
  if (w) {
    try {
      if (!w.zone || w.start === w.end || !/^([A-Za-z_]+\/)*[A-Za-z0-9_+-]+$/.test(w.zone)) throw Error();
      windowOpen(w);
    } catch {
      throw new PolicyError("Choose an IANA time zone and different start and end times.", 400);
    }
  }
  const names = new Set(d.inputs.map((i) => i.name));
  const tags = Array.from(d.scriptCode.matchAll(/\{\{([a-zA-Z][a-zA-Z0-9_]{0,39})\}\}/g), (m) => m[1]);
  if (
    d.inputs.length !== names.size ||
    tags.some((t) => !names.has(t)) ||
    d.inputs.some((i) => !tags.includes(i.name)) ||
    d.scriptCode.replace(/\{\{\w+\}\}/g, "").includes("{{")
  )
    throw new PolicyError("Define each {{variable}} exactly once and use every input.", 400);
}
export function compile(d: JobBlueprint, values: Record<string, string>) {
  validateDefinition(d);
  if (Object.keys(values).length !== d.inputs.length)
    throw new PolicyError("Provide exactly the declared inputs.", 400);
  for (const { name, kind } of d.inputs) {
    const v = values[name];
    const ok =
      Object.hasOwn(values, name) &&
      !!v &&
      (kind === "boolean"
        ? ["true", "false"].includes(v)
        : kind === "ip"
          ? isIP(v) !== 0 && !v.includes("%")
          : kind === "number"
            ? /^-?\d+(\.\d+)?$/.test(v) && Number.isFinite(Number(v))
            : /^[A-Za-z0-9._:@/-]+$/.test(v));
    if (!ok) throw new PolicyError(`Invalid ${kind} value for ${name}.`, 400);
  }
  const script = d.scriptCode.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]);
  if (script.length > 32000) throw new PolicyError("Resolved script too long.", 400);
  return script;
}
export function batchSizes(total: number, s: RolloutSettings) {
  if (s.strategy === "parallel") return [total];
  const first = s.strategy === "sequential" ? 1 : Math.min(total, s.canary),
    size = s.strategy === "sequential" ? 1 : s.batchSize;
  const sizes = [first];
  for (let i = first; i < total; i += size) sizes.push(Math.min(size, total - i));
  return sizes;
}
export function event(s: RolloutStatus, message: string) {
  s.events.push(`${new Date().toISOString()} · ${message}`);
  s.events = s.events.slice(-250);
}
export function control(s: RolloutStatus, action: string, batch: number) {
  if (s.batch !== batch || s.cancelled || s.stopReason)
    throw new PolicyError("Rollout changed. Refresh before continuing.");
  if (action === "cancel") s.cancelled = true;
  else if (action === "pause" && !s.paused) s.paused = true;
  else if (action === "resume" && s.paused) s.paused = false;
  else if (action === "continue" && !s.paused && s.phase === "awaiting continue") s.phase = "ready";
  else throw new PolicyError("This action is not available.");
  event(s, `Operator: ${action} at batch ${batch}`);
}
