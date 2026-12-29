import type { ChannelOutcome } from "@workspace/db";

type Reason = NonNullable<ChannelOutcome["reason"]>;
type Channel = { id: number; type: "telegram" | "email" | "webhook"; enabled: boolean };

// A cooldown key can contain arbitrary text. Only return the canonical
// numeric source for the event type; never pass the key through to a client.
const sources = new Map([
  ["device_down", "router"],
  ["device_up", "router"],
  ["backup_failed", "router"],
  ["job_completed", "job"],
  ["job_failed", "job"],
  ["schedule_failed", "job"],
  ["upgrade_completed", "upgrade"],
  ["upgrade_failed", "upgrade"],
  ["drift_detected", "golden"],
  ["fleet_change", "change"],
]);
export function identifyAlert(eventType: string, key: string | null) {
  const kind = sources.get(eventType);
  const match = key?.match(/^(router|job|upgrade|golden|change):([1-9]\d{0,9})$/);
  if (!kind || !match || match[1] !== kind || Number(match[2]) > 2147483647) {
    return { eventType: kind ? eventType : "other" };
  }
  return { eventType, source: { kind, id: Number(match[2]) } };
}

// Drizzle wraps the PostgreSQL error. Only recognize fixed categories, not
// arbitrary names, SQL, values or provider-controlled error messages.
export function alertDiagnostic(err: unknown) {
  const cause = err instanceof Error && err.cause ? err.cause : err;
  const code = cause && typeof cause === "object" && "code" in cause ? cause.code : null;
  switch (code) {
    case "42703":
      return "missing_column";
    case "42P01":
      return "missing_table";
    case "22P02":
      return "invalid_value";
    case "57014":
      return "query_cancelled";
    case "ECONNREFUSED":
      return "connection_refused";
    case "ETIMEDOUT":
      return "timeout";
    default:
      return err instanceof Error && err.name === "ZodError" ? "invalid_record" : "unknown";
  }
}

// No provider-supplied text crosses this boundary, including for test sends.
const messages: Record<Reason, string> = {
  timeout: "Timed out; acceptance unknown",
  unavailable: "Could not confirm delivery",
  rejected: "Provider rejected the notification",
  configuration: "Check channel configuration",
  some_rejected: "Some recipients were rejected",
};
export class DeliveryError extends Error {
  constructor(readonly reason: Reason) {
    super(messages[reason]);
  }
}
export function failureReason(err: unknown): Reason {
  if (err instanceof DeliveryError) return err.reason;
  if (err && typeof err === "object") {
    const e = err as { name?: unknown; code?: unknown; responseCode?: unknown };
    if (
      e.name === "AbortError" ||
      e.name === "TimeoutError" ||
      e.code === "ETIMEDOUT" ||
      e.code === "ESOCKETTIMEDOUT"
    )
      return "timeout";
    if (e.code === "EAUTH" || e.code === "EENVELOPE" || typeof e.responseCode === "number") return "rejected";
  }
  return "unavailable";
}
export function safeChannelError(raw: string | null) {
  if (!raw) return null;
  return Object.values(messages).includes(raw) ? raw : messages.unavailable;
}

export function summarize(channels: ChannelOutcome[]) {
  let sent = 0,
    partial = 0,
    failed = 0;
  for (const { outcome } of channels) {
    if (outcome === "sent") sent++;
    else if (outcome === "partial") partial++;
    else if (outcome === "failed") failed++;
  }
  return {
    intended: channels.length,
    sent,
    partial,
    failed,
    skipped: channels.length - sent - partial - failed,
    channels,
  };
}

// Count each intended ID once, including stale IDs. Cooldown applies to the
// rule as a whole, even if no destination is currently available.
export async function deliverRule<T extends Channel>(
  ids: number[],
  channels: T[],
  suppressed: boolean,
  send: (channel: T) => Promise<void>,
  remember: (channel: T, error: string | null) => Promise<void>,
) {
  const lookup = new Map(channels.map((c) => [c.id, c]));
  const outcomes: ChannelOutcome[] = [];
  for (const channelId of new Set(ids)) {
    const ch = lookup.get(channelId);
    const type = ch?.type ?? "unknown";
    if (suppressed || !ch || !ch.enabled) {
      outcomes.push({ channelId, type, outcome: suppressed ? "suppressed" : ch ? "disabled" : "missing" });
      continue;
    }
    let reason: Reason | undefined;
    try {
      await send(ch);
      outcomes.push({ channelId, type, outcome: "sent" });
    } catch (error) {
      reason = failureReason(error);
      outcomes.push({ channelId, type, outcome: reason === "some_rejected" ? "partial" : "failed", reason });
    }
    // Recording last-use metadata is not another delivery attempt.
    await remember(ch, reason ? messages[reason] : null);
  }
  const { sent, partial, failed, intended } = summarize(outcomes);
  const status = suppressed
    ? "suppressed"
    : !sent && !partial
      ? failed
        ? "failed"
        : "no_destination"
      : sent === intended
        ? "sent"
        : "partial";
  return { status, outcomes } as const;
}
