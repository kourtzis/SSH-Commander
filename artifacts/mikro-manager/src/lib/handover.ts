import type { ShiftEntry, ShiftHandover } from "@workspace/api-client-react";

// Render only fixed labels, validated numeric references and formatted
// instants. Neither the DOM nor an API object is serialized into the file.
const labels: Record<ShiftEntry["code"], string> = {
  paused: "Queue paused",
  interrupted: "Waiting on interrupted device",
  busy: "Device busy",
  global: "Global limit",
  upgrade: "Upgrade limit",
  backup: "Backup limit",
  group: "Group limit",
  unknown: "Unknown",
  "run-paused": "Run paused",
  continue: "Awaiting continue",
  delay: "Between batches",
  previous: "Previous batch",
  preparing: "Pre-change backups",
  window: "Maintenance window closed",
  stopping: "Run stopping",
  "verify-device": "Interrupted · verify device",
  scheduled: "Scheduled",
  checking: "Checking",
  held: "Held",
  verify: "Verifying",
  missed: "Missed",
  skipped: "Skipped",
  deferred: "Check deferred",
  review: "Awaiting review",
  approved: "Awaiting release",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  expired: "Expired",
  queued: "Queued",
  running: "Running",
  completed: "Completed",
  partial: "Partial failure",
  failed: "Failed",
  cancelled: "Cancelled",
  unavailable: "Outcome unavailable",
  no_destination: "No enabled destination",
  legacy_failed: "Failed (legacy)",
  legacy_partial: "Partial failure (legacy)",
  legacy_no_destination: "No enabled destination (legacy)",
};
const sections = {
  queue: [
    "Queue blockers",
    "Current",
    "Waiting items by reason, plus interrupted work. Clear items excluded.",
  ],
  changes: ["Open changes", "Current", "Earliest due first, including paused and held changes."],
  schedules: [
    "Schedule outcomes",
    "During shift",
    "Planned during the shift. Latest known result, newest slot first.",
  ],
  deliveries: [
    "Delivery failures",
    "During shift",
    "Failed, partial or no destination. Counted by event, newest first.",
  ],
} as const;
type Kind = keyof typeof sections;
export const warning =
  "Incomplete data. Some records are missing, uncertain or not shown. Check the marked sections.";
const caution = {
  queue: "Some blocker evidence is unavailable.",
  schedules: "Recording, retention or job evidence may be incomplete. Gaps do not prove a missed run.",
  changes: "A change state is unknown.",
  deliveries: "Legacy results lack channel evidence.",
};

function requireSafe(condition: boolean): asserts condition {
  if (!condition) throw Error("Invalid handover");
}
const positive = (n: number | undefined): n is number =>
  Number.isSafeInteger(n) && n! > 0 && n! <= 2147483647;

export function formatHandover(data: ShiftHandover) {
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: data.zone,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "shortOffset",
  });
  const zone = clock.resolvedOptions().timeZone;
  const stamp = (value: string) => {
    requireSafe(typeof value === "string" && new Date(value).toISOString() === value);
    return clock.format(new Date(value));
  };
  const created = `Created ${stamp(data.generatedAt)} · ${zone}`;
  const range = `${stamp(data.from)} to ${stamp(data.to)} (end excluded)`;
  function render(kind: Kind, entry: ShiftEntry) {
    const { id, code, at, count } = entry;
    requireSafe(typeof code === "string" && Object.hasOwn(labels, code) && positive(count));
    let label = labels[code];
    if (kind === "queue") {
      const keyed = code === "group" || code === "busy";
      if (keyed) {
        requireSafe(positive(id));
        label += ` #${id}`;
      }
      const reason = keyed ? `${code}:${id}` : code;
      return {
        label,
        detail: `${count} ${count === 1 ? "item" : "items"}`,
        href:
          code === "verify-device"
            ? "/admin/operations?state=interrupted"
            : `/admin/operations?reason=${encodeURIComponent(reason)}`,
      };
    }
    requireSafe(positive(id) && typeof at === "string" && count === 1);
    const time = stamp(at);
    if (kind === "changes") {
      if (code === "backup") label = "Backing up";
      if (code === "review") label = "In review";
      return {
        label: `Change #${id} · ${label}${entry.paused ? " · Paused" : ""}`,
        detail: `Due ${time}`,
        href: `/changes/${id}`,
      };
    }
    if (kind === "schedules")
      return {
        label: `Schedule #${id} · ${label}`,
        detail: time,
        href: `/scheduler?history=${id}&planned=${encodeURIComponent(at)}`,
      };
    return { label: `Event #${id} · ${label}`, detail: time, href: `/alerts?tab=history&event=${id}` };
  }
  const blocks = (Object.keys(sections) as Kind[]).map((kind) => {
    const [title, timing, description] = sections[kind];
    const { total, entries, incomplete } = data[kind];
    requireSafe(
      (total === null || total === 0 || positive(total)) &&
        typeof incomplete === "boolean" &&
        Array.isArray(entries) &&
        entries.length <= 20,
    );
    const rows = entries.map((row) => render(kind, row));
    const shown = entries.reduce((n, r) => n + r.count, 0);
    requireSafe(shown <= (total ?? 0));
    const issue =
      total === null
        ? "Unavailable. No count could be verified."
        : shown < total
          ? `Showing ${shown} of ${total}. Details limited to 20 rows.`
          : incomplete
            ? caution[kind]
            : "";
    return { kind, title, timing, description, total, rows, issue };
  });
  const incomplete = blocks.some((b) => !!b.issue);
  const text = [
    "SSH Commander · Shift handover",
    created,
    range,
    ...(incomplete ? [warning] : []),
    ...blocks.flatMap((b) => [
      "",
      `${b.timing} — ${b.title}: ${b.total ?? "Unavailable"}`,
      b.description,
      ...(b.issue ? [b.issue] : []),
      ...b.rows.map((row) => `  ${row.label} | ${row.detail}`),
    ]),
    "",
    "Based on retained records only. Deleted schedules and their history are not included.",
  ].join("\n");
  return { created, range, blocks, incomplete, text };
}

export function downloadText(text: string) {
  const file = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.download = "ssh-commander-handover.txt";
  link.href = file;
  try {
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(file), 1000);
  }
}

// Use an isolated text-only print document: no account menu, notifications,
// device names, surrounding UI or navigable links are included.
export function printText(text: string) {
  const frame = document.createElement("iframe");
  frame.title = "Printable handover";
  frame.className = "fixed left-0 top-0 size-0 border-0";
  frame.setAttribute("aria-hidden", "true");
  document.body.appendChild(frame);
  try {
    const page = frame.contentDocument,
      target = frame.contentWindow;
    if (!page || !target) throw Error("Print unavailable");
    page.title = "Shift handover";
    page.body.style.cssText =
      "font:11pt/1.6 sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;color:black;background:white";
    page.body.textContent = text;
    target.addEventListener("afterprint", () => frame.remove(), { once: true });
    target.print();
    window.setTimeout(() => frame.remove(), 60000);
  } catch (error) {
    frame.remove();
    throw error;
  }
}
