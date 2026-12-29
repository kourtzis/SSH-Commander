import { z } from "zod/v4";
import { PolicyError } from "./rollout-policy.js";

export const numberId = z.number().int().positive().max(2147483647);
export const queryId = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .transform(Number)
  .pipe(numberId);
const singleLine = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
// Reasons are displayed to other administrators. Reject likely pasted
// credentials, commands and assignments; never put these notes in the audit.
const reason = singleLine
  .min(3)
  .refine(
    (s) =>
      !/(?:[=]|:\/\/|-----BEGIN|\bbearer\s+\S+|\b(?:password|secret|token|passphrase|authorization|private[- ]?key)\s*:\s*\S+)/i.test(
        s,
      ),
  );
const content = z
  .string()
  .max(1_000_000)
  .refine((s) => !!s.trim() && !s.includes("\0"));
const ignorePatterns = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(512)
      .regex(/^[^\p{Cc}]+$/u)
      .refine((s) => {
        try {
          new RegExp(s);
          return true;
        } catch {
          return false;
        }
      }),
  )
  .max(100);
export const retireInput = z.strictObject({ expectedRevision: numberId, reason });
export const createInput = z.strictObject({
  groupId: numberId,
  name: singleLine,
  reason,
  content,
  ignorePatterns: ignorePatterns.optional(),
});
export const editInput = createInput.partial().extend(retireInput.shape);
export const previewInput = z.union([
  createInput,
  editInput.extend({ baselineId: numberId, groupId: numberId, name: singleLine }),
]);

export type Definition = { name: string; groupId: number; content: string; ignorePatterns: string[] };
// Match only complete, known headers. Never echo arbitrary headers, command
// arguments, multiline values, comments or regexes.
const known = new Set([
  "/ip address",
  "/ip route",
  "/ip dns",
  "/ip service",
  "/ip pool",
  "/ip dhcp-server",
  "/ip firewall filter",
  "/ip firewall nat",
  "/ip firewall mangle",
  "/ip firewall address-list",
  "/ipv6 address",
  "/ipv6 firewall filter",
  "/ipv6 route",
  "/ip neighbor discovery-settings",
  "/interface",
  "/interface ethernet",
  "/interface bridge",
  "/interface bridge port",
  "/interface vlan",
  "/interface wireguard",
  "/interface wireguard peers",
  "/interface list",
  "/system identity",
  "/system clock",
  "/system logging",
  "/system script",
  "/system scheduler",
  "/user",
  "/user group",
  "/routing bgp connection",
  "/routing ospf instance",
  "/ppp secret",
  "/snmp",
  "/radius",
  "/queue simple",
  "/tool mac-server",
  "/ip ssh",
  "/ip firewall raw",
  "/ip firewall service-port",
  "/ip dhcp-client",
  "/ip dhcp-server network",
  "/ip dhcp-server lease",
  "/ip dns static",
  "/ip ipsec peer",
  "/ip ipsec identity",
  "/interface wireless",
  "/interface wireless security-profiles",
  "/interface wifi",
  "/interface wifi security",
  "/interface bridge vlan",
  "/interface list member",
  "/interface pppoe-client",
  "/ppp profile",
  "/routing filter rule",
  "/routing table",
  "/system ntp client",
  "/system ntp client servers",
  "/system routerboard settings",
  "/certificate",
  "/snmp community",
]);
export function sectionName(line: string) {
  return known.has(line) ? line : "Other settings";
}
function sections(source: string) {
  const result = new Map<string, string[]>();
  let label = "Other settings";
  if (!source) return result;
  for (const line of source.split("\n")) {
    const header = line.trim();
    if (header.startsWith("/")) label = sectionName(header);
    if (!result.has(label)) result.set(label, []);
    result.get(label)!.push(line);
  }
  return result;
}

export function compare(before: Definition | null, after: Definition, from: number, to: number) {
  if (!after.content.trim() || (before && !before.content.trim()))
    throw new PolicyError("Configuration unavailable. Cannot compare these revisions.");
  const changes = [];
  if (!before) changes.push("Created");
  if (before && before.name !== after.name) changes.push("Name");
  if (before && before.groupId !== after.groupId) changes.push("Target group");
  if (before?.content !== after.content) changes.push("Configuration");
  if (JSON.stringify(before?.ignorePatterns ?? []) !== JSON.stringify(after.ignorePatterns))
    changes.push("Ignore rules");
  const first = sections(before?.content ?? ""),
    second = sections(after.content);
  const changed = [];
  for (const label of new Set([...first.keys(), ...second.keys()])) {
    const a = first.get(label) ?? [],
      b = second.get(label) ?? [];
    if (a.length !== b.length || a.some((s, i) => s !== b[i]))
      changed.push({ label, before: a.length, after: b.length });
  }
  if (changes.includes("Configuration") && !changed.length)
    changed.push({ label: "Section order", before: first.size, after: second.size });
  return {
    from,
    to,
    changes,
    beforeGroupId: before?.groupId ?? null,
    afterGroupId: after.groupId,
    beforeRules: before?.ignorePatterns.length ?? 0,
    afterRules: after.ignorePatterns.length,
    sections: changed,
  };
}
