import { sectionName } from "./baseline-comparison.js";

const hunk = /^@@ -(\d{1,9})(?:,\d{1,9})? \+(\d{1,9})(?:,\d{1,9})? @@$/;
const limit = 100;

// Resolve context while both normalized inputs still exist. Never look up a
// newer backup or baseline when opening a previous result. The stored patch
// itself remains identical for the inbox's incident comparison.
export function sectionHints(patch: string, expected: string, actual: string) {
  const sides = [expected.split("\n"), actual.split("\n")];
  const cursor = [0, 0],
    labels = ["Other settings", "Other settings"],
    hints: string[] = [];
  for (const line of patch.split("\n")) {
    const header = hunk.exec(line);
    if (!header) continue;
    for (const side of [0, 1]) {
      const stop = Math.min(Number(header[side + 1]) - 1, sides[side].length);
      while (cursor[side] < stop) {
        const text = sides[side][cursor[side]++].trim();
        if (text.startsWith("/")) labels[side] = sectionName(text);
      }
      hints.push(labels[side]);
    }
    if (hints.length >= 2 * limit) break;
  }
  return hints;
}

// Allowlist display vocabulary rather than trying to detect every RouterOS
// value. Free text, selectors, credentials and script bodies stay private.
const verbs = new Set("add set remove enable disable unset move comment reset".split(" "));
const fields = new Set(
  `name address addresses network interface interfaces list mac-address address-list
  protocol port src-address dst-address src-port dst-port chain action place-before disabled comment
  gateway distance routing-table routing-mark target scope target-scope check-gateway pref-src
  connection-state connection-nat-state connection-mark packet-mark new-packet-mark log log-prefix
  in-interface out-interface in-interface-list out-interface-list src-address-list dst-address-list
  to-ports to-addresses jump-target passthrough limit timeout type user group password secret
  public-key private-key preshared-key allowed-address endpoint-address endpoint-port listen-port
  mtu l2mtu default-name auto-negotiation speed advertise bridge vlan-id vlan-ids pvid tagged untagged
  frame-types ingress-filtering vlan-filtering mode protocol-mode ssid security-profile authentication-types
  wpa-pre-shared-key wpa2-pre-shared-key passphrase encryption authentication servers allow-remote-requests
  server address-pool ranges lease-time dns-server ntp-server time-zone-name enabled profile local-address
  remote-address service certificate authentication-password encryption-password community source on-event
  start-time start-date interval policy max-limit queue parent priority topics prefix`.split(/\s+/),
);

// Tokenize only to find assignment boundaries. Quoted values and escaped
// spaces are one token; words within them never become property labels.
function setting(text: string, values: Map<string, string>) {
  if (text.startsWith("/")) return sectionName(text);
  if (text.startsWith("#")) return "Comment [hidden]";
  if (text.length > 8192) return "[long line hidden]";
  let quoted = false,
    word = "",
    verb = "";
  const keys: string[] = [];
  function collect() {
    if (!word) return;
    if (!verb) verb = verbs.has(word) ? word : " ";
    const split = word.indexOf("=");
    const key = word.slice(0, split);
    if (split > 0 && fields.has(key) && keys.length < 24) {
      keys.push(`${key}=[hidden]`);
      values.set(key, word.slice(split + 1));
    }
    word = "";
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length) {
      word += c + text[++i];
      continue;
    }
    if (c === '"') quoted = !quoted;
    if (!quoted && /\s/.test(c)) collect();
    else word += c;
  }
  collect();
  return [verb.trim(), ...keys].filter(Boolean).join(" ") || "[setting hidden]";
}

export function safePatch(patch: string | null, hints?: string[] | null) {
  if (!patch) return null;
  const output: string[] = [];
  let header = "",
    index = 0,
    lines: string[] = [],
    labels = new Set<string>();
  let old = "",
    next = "";
  // A single replacement in one section can have identical masked text on
  // both sides. Identify which fields changed without printing either value.
  let before = new Map<string, string>(),
    after = new Map<string, string>();
  function context() {
    const value = hints?.[index];
    index++;
    return value ? sectionName(value) : "Section not recorded";
  }
  function flush() {
    if (lines.length) {
      output.push(`${header}  ${[...labels].join(" · ")}`);
      if (lines.length === 2 && labels.size === 1 && lines[0].startsWith("- ") && lines[1].startsWith("+ ")) {
        const names = [...new Set([...before.keys(), ...after.keys()])].filter(
          (k) => before.get(k) !== after.get(k),
        );
        if (names.length) output.push(`Changed: ${names.join(", ")}`);
      }
      output.push(...lines);
    }
    before.clear();
    after.clear();
    lines = [];
    labels = new Set();
  }
  let truncated = false;
  for (const line of patch.split("\n")) {
    if (hunk.test(line)) {
      flush();
      if (index >= limit * 2) {
        truncated = true;
        break;
      }
      header = line;
      old = context();
      next = context();
      continue;
    }
    if (!header || ![" ", "+", "-"].includes(line[0])) continue;
    const text = line.slice(1).trim();
    if (text.startsWith("/")) {
      if (line[0] !== "+") old = sectionName(text);
      if (line[0] !== "-") next = sectionName(text);
    }
    if (line[0] === " ") continue;
    if (output.length + lines.length >= 300) {
      truncated = true;
      break;
    }
    labels.add(line[0] === "-" ? old : next);
    lines.push(`${line[0]} ${setting(text, line[0] === "-" ? before : after)}`);
  }
  flush();
  if (truncated) output.push("Additional differences omitted.");
  return output.join("\n") || null;
}
