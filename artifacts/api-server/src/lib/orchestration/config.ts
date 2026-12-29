// Only simple non-secret configuration directives can be composed. No shell,
// expressions, private values, or implicit variable overrides in a runbook.
import { PolicyError, validateDefinition } from "../rollout-policy.js";
import type { BookDraft, JobBlueprint } from "@workspace/api-zod";

export const sensitive =
  /pass(word|phrase)?|private|key|secret|credential|auth|token|community|bearer|pre.shared|:\/\/|[\u0000-\u0009\u000b-\u001f]/i;
const syntax =
  /^(\/system identity set name=|\/system clock set time-zone-name=|\/system ntp client set enabled=|\/ip dns set servers=|hostname )([a-zA-Z0-9.:_/-]{1,100}|\{\{[a-zA-Z][a-zA-Z0-9_]{0,39}\}\})$/;
export function directives(code: string) {
  const keys = new Set<string>();
  return code
    .trim()
    .split("\n")
    .map((line) => {
      const match = syntax.exec(line.trim());
      if (!match || keys.has(match[1]))
        throw new PolicyError(
          "Choose a configuration template with one supported setting per line, without duplicates.",
          400,
        );
      keys.add(match[1]);
      return { prefix: match[1], value: match[2] };
    });
}
export function checkDefinition(b: BookDraft, d: JobBlueprint) {
  validateDefinition(d);
  if (
    !b.title.trim() ||
    b.title.length > 90 ||
    sensitive.test(b.title) ||
    b.title.includes("\n") ||
    !Number.isSafeInteger(b.age) ||
    b.age < 1 ||
    b.age > 1440
  )
    throw new PolicyError("Use a short title and a health age of 1–1,440 minutes.", 400);
  // Review guards the only write. Conditional edges can only terminate or
  // hold at the same check for an explicit operator retry, never jump back.
  if (!/^(health )?(backup )?review change validate( notify)?( stop)?$/.test(b.steps.join(" ")))
    throw new PolicyError(
      "Use health and backup before review, then change, validate, optional notify and stop. No loops or skipped gates.",
      400,
    );
  if (
    sensitive.test(d.scriptCode) ||
    sensitive.test(d.settings.validateContains) ||
    d.inputs.some((i) => sensitive.test(i.name))
  )
    throw new PolicyError("Keep protected values in credential profiles, not templates or inputs.", 400);
  if (d.settings.preBackup && !b.steps.includes("backup"))
    throw new PolicyError("This template requires a backup step to establish the reviewed baseline.", 400);
  if (d.scriptCode.length > 1024 || d.inputs.length > 12 || b.bindings.length > 12)
    throw new PolicyError("Use a short configuration template with no more than 12 variables.", 400);
  directives(d.scriptCode.replace(/\{\{\w+\}\}/g, "x"));
  if (
    b.bindings.length !== d.inputs.length ||
    d.inputs.some((i) => b.bindings.filter((x) => x.name === i.name).length !== 1)
  )
    throw new PolicyError("Bind each template input exactly once.", 400);
}
// Split logical RouterOS lines into words outside quotes. Do not match
// key-looking text embedded in comments, even inside a string with escapes.
function words(line: string) {
  const tokens: string[] = [];
  let quoted = false,
    start = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === '"') quoted = !quoted;
    if (!quoted && (c === " " || c === "\t")) {
      if (start < i) tokens.push(line.slice(start, i));
      start = i + 1;
    }
  }
  if (quoted) return [];
  if (start < line.length) tokens.push(line.slice(start));
  return tokens;
}
// Match only the projected section/property, never publish adjacent fields.
export function baseline(code: string, content: string | null) {
  const keys = directives(code).map((x) => x.prefix),
    values = new Map<string, string>();
  function observe(key: string, raw: string) {
    if (!keys.includes(key)) return;
    const value = raw.replace(/^"([A-Za-z0-9.:_/-]+)"$/, "$1");
    if (!sensitive.test(value) && /^[A-Za-z0-9.:_/-]{1,100}$/.test(value)) values.set(key, value);
    else values.delete(key);
  }
  let section = "";
  for (const line of (content ?? "").replace(/\\[ \t]*\r?\n[ \t]*/g, "").split("\n")) {
    const tokens = words(line.trim());
    if (!tokens.length || tokens[0].startsWith("#")) continue;
    if (tokens[0] === "hostname" && tokens.length === 2) {
      observe("hostname ", tokens[1]);
      continue;
    }
    let command = 0;
    if (tokens[0].startsWith("/")) {
      command = tokens.indexOf("set");
      section = tokens.slice(0, command === -1 ? undefined : command).join(" ");
    }
    if (command < 0 || tokens[command] !== "set" || !section) continue;
    for (const token of tokens.slice(command + 1)) {
      if (token.startsWith("#")) break;
      const i = token.indexOf("=");
      if (i > 0) observe(`${section} set ${token.slice(0, i + 1)}`, token.slice(i + 1));
    }
  }
  return keys.map((k) => k + (values.get(k) ?? "[not observed]")).join("\n");
}
export function settingsMatch(proposal: string, content: string | null) {
  // RouterOS exports booleans as yes/no even if typed as true/false.
  const canonical = (s: string) =>
    s.replace(
      /^(\/system ntp client set enabled=)(true|false)$/gm,
      (_, prefix, v) => prefix + (v === "true" ? "yes" : "no"),
    );
  return canonical(baseline(proposal, content)) === canonical(proposal);
}
