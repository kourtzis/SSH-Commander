import type { RunbookDifference } from "@workspace/api-zod";
import { sensitive } from "./config.js";

// Project only supported settings. Null means explicitly absent; undefined
// means the saved evidence is insufficient, not an addition or removal.
type Value = string | null | undefined;
type Fields = Record<string, unknown>;
const object = (v: unknown): Fields => (v && typeof v === "object" && !Array.isArray(v) ? (v as Fields) : {});
const integer = (v: unknown, low = 1, high = 2147483647) =>
  typeof v === "number" && Number.isInteger(v) && v >= low && v <= high ? String(v) : undefined;
const yesNo = (v: unknown) => (typeof v === "boolean" ? (v ? "Yes" : "No") : undefined);
const choice = (v: unknown, choices: Record<string, string>) =>
  typeof v === "string" && Object.hasOwn(choices, v) ? choices[v] : undefined;
const steps = {
  health: "Check reachability",
  backup: "Capture backup",
  review: "Independent review",
  change: "Apply change",
  validate: "Validate results",
  notify: "Notify",
  stop: "Record stop",
};
const sources = {
  input: "Ask at preview",
  name: "Device name",
  id: "Device ID",
  site: "Site",
  address: "Device address",
  model: "Model",
};
const kinds = { text: "Text", number: "Number", boolean: "Boolean", ip: "IP address" };
const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function windowText(v: unknown): Value {
  if (v == null) return null;
  const w = object(v);
  const time = (s: unknown) => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  if (
    !Array.isArray(w.days) ||
    !w.days.length ||
    w.days.length > 7 ||
    w.days.some((n) => !integer(n, 0, 6)) ||
    !time(w.start) ||
    !time(w.end) ||
    typeof w.zone !== "string" ||
    w.zone.length > 80
  )
    return;
  try {
    const zone = new Intl.DateTimeFormat("en", { timeZone: w.zone }).resolvedOptions().timeZone;
    return `${[...new Set(w.days)]
      .sort()
      .map((n) => days[n])
      .join(", ")} · ${w.start}–${w.end} ${zone}`;
  } catch {
    return;
  }
}

function named(v: unknown) {
  if (!Array.isArray(v) || v.length > 12) return;
  const result = new Map<string, Fields>();
  for (const item of v) {
    const input = object(item);
    if (typeof input.name !== "string" || input.name.length > 80 || result.has(input.name)) return;
    result.set(input.name, input);
  }
  return result;
}
function project(raw: unknown) {
  const d = object(raw),
    config = object(d.configuration),
    settings = object(config.settings);
  const bindings = named(d.bindings),
    inputs = named(config.inputs);
  const order =
    Array.isArray(d.steps) &&
    d.steps.length <= 7 &&
    new Set(d.steps).size === d.steps.length &&
    d.steps.every((k) => choice(k, steps))
      ? d.steps
      : undefined;
  function position(step: string): Value {
    if (!order) return;
    const index = order.indexOf(step);
    return index < 0 ? null : `Step ${index + 1}`;
  }
  function input(name: string): Value {
    if (!bindings) return;
    const value = bindings.get(name);
    if (!value) return null;
    const source = choice(value.source, sources);
    return source && `#${[...bindings.keys()].indexOf(name) + 1} · ${source}`;
  }
  function kind(name: string): Value {
    if (!inputs) return;
    const entry = inputs.get(name);
    return entry ? choice(entry.kind, kinds) : null;
  }
  return { d, config, settings, bindings, inputs, position, input, kind };
}

export function differences(from: unknown, to: unknown): RunbookDifference[] {
  const a = project(from),
    b = project(to);
  const rows: RunbookDifference[] = [];
  function add(
    section: RunbookDifference["section"],
    label: string,
    get: (x: ReturnType<typeof project>) => Value,
  ) {
    const before = get(a),
      after = get(b);
    if (before === null && after === null) return;
    const display = (v: Value) => (v === null ? "Not included" : (v ?? "Not saved"));
    const change =
      before === undefined || after === undefined
        ? "unknown"
        : before === after
          ? "unchanged"
          : before === null
            ? "added"
            : after === null
              ? "removed"
              : "modified";
    rows.push({ section, label, before: display(before), after: display(after), change });
  }
  add("Template", "Template ID", (x) => integer(x.d.templateId));
  add("Template", "Template revision", (x) => integer(x.d.revision));
  // Numeric references are compared in saved order. No membership lookup,
  // and no arbitrary inventory fields or unsaved operator values.
  for (const [key, label] of [
    ["targetRouterIds", "Direct devices"],
    ["targetGroupIds", "Groups"],
  ]) {
    const ids = (x: ReturnType<typeof project>) => {
      const value = x.config[key];
      return Array.isArray(value) && value.length <= 5000 && value.every((n) => integer(n))
        ? value
        : undefined;
    };
    const left = ids(a),
      right = ids(b);
    const first = left?.findIndex((v, i) => right?.[i] !== v) ?? -1;
    add("Template", label, (x) => {
      const values = x === a ? left : right;
      if (!values) return;
      if (!values.length) return null;
      const i = first >= 0 && right && left ? first : 0;
      return `${values.length} selected${i < values.length ? ` · position ${i + 1}: #${values[i]}` : ""}`;
    });
  }
  if (!a.bindings || !b.bindings)
    add("Inputs", "Input bindings", (x) => (x.bindings ? `${x.bindings.size} saved` : undefined));
  const names = new Set([
    ...(a.bindings?.keys() ?? []),
    ...(b.bindings?.keys() ?? []),
    ...(a.inputs?.keys() ?? []),
    ...(b.inputs?.keys() ?? []),
  ]);
  let masked = 0;
  for (const name of [...names].sort()) {
    const label =
      /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(name) && !sensitive.test(name) ? name : `Masked input ${++masked}`;
    add("Inputs", `${label} · binding`, (x) => x.input(name));
    add("Inputs", `${label} · type`, (x) => x.kind(name));
  }
  for (const [key, label] of Object.entries(steps)) add("Steps", label, (x) => x.position(key));
  add("Rollout", "Strategy", (x) =>
    choice(x.settings.strategy, { parallel: "Parallel", staged: "Staged", sequential: "Sequential" }),
  );
  add("Rollout", "Canary size", (x) => integer(x.settings.canary, 1, 100));
  add("Rollout", "Batch size", (x) => integer(x.settings.batchSize, 1, 250));
  add("Rollout", "Delay (seconds)", (x) => integer(x.settings.delaySeconds, 0, 86400));
  add("Rollout", "Confirm each batch", (x) => yesNo(x.settings.requireContinue));
  add("Rollout", "Maintenance window", (x) =>
    x.config.settings ? windowText(x.settings.window) : undefined,
  );
  add("Rollout", "Automatic confirmation", (x) => yesNo(x.config.autoConfirm));
  add("Rollout", "Timeout (seconds)", (x) => integer(x.config.timeoutSeconds, 1, 3600));
  add("Rollout", "Notifications", (x) =>
    choice(x.settings.notify, { all: "All", failures: "Failures", none: "None" }),
  );
  add("Checks", "Max health age (minutes)", (x) => integer(x.d.age, 1, 1440));
  add("Checks", "Require compliance", (x) => yesNo(x.d.checkPolicy));
  add("Checks", "Pre-batch backup", (x) => yesNo(x.settings.preBackup));
  add("Checks", "Verify saved settings", (x) => yesNo(x.d.verifyBackup));
  add("Checks", "Output match", (x) =>
    typeof x.settings.hasMatch === "boolean"
      ? x.settings.hasMatch
        ? "Enabled · text masked"
        : null
      : undefined,
  );
  add("Failures", "On pre-check failure", (x) =>
    choice(x.d.failure, { hold: "Hold for retry", stop: "Stop", notify: "Notify and stop" }),
  );
  add("Failures", "Stop after failures", (x) => integer(x.settings.stopAt, 1, 5000));
  add("Failures", "Retries", (x) => integer(x.config.retryCount, 0, 10));
  add("Failures", "Retry delay (seconds)", (x) => integer(x.config.retryBackoffSeconds, 0, 300));
  return rows;
}
