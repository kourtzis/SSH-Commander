import { z } from "zod/v4";
import { and, eq, desc, sql, inArray, isNull } from "drizzle-orm";
import {
  db,
  compliancePolicies as policies,
  policyChecks as checks,
  routersTable as routers,
  goldenConfigsTable as gold,
  auditLogTable as audit,
} from "@workspace/db";
import { positive, type Actor, type Access } from "./access.js";
import { resolveRouterIds } from "../resolve-routers.js";
import { PolicyError } from "../rollout-policy.js";
import { childLogger } from "../logger.js";
const log = childLogger("compliance");
// Literal field names only: policy authors cannot execute arbitrary regexes.
const field = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
export const definition = z
  .strictObject({
    name: z.string().trim().min(1).max(90),
    goldenId: positive,
    maxAgeHours: positive.max(8760),
    ignore: z.array(field).max(20),
    required: z.array(field).max(20),
    exceptions: z
      .array(
        z.strictObject({ id: positive, until: z.iso.datetime(), reason: z.string().trim().min(3).max(240) }),
      )
      .max(100),
  })
  .refine((d) => !d.ignore.some((x) => d.required.includes(x)), "Ignored fields cannot also be required");
type Definition = z.infer<typeof definition>;
type Policy = typeof policies.$inferSelect;
function lines(content: string, d: Definition) {
  if (!content.trim() || content.length > 1000000) return null;
  // Preserve quoted values as a unit. Incomplete or oversized records do not
  // count as compliant. Neither side's raw values leave this function.
  const rows = content
    .replaceAll("\r", "")
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("#"));
  if (!rows.length || rows.length > 15000 || rows.some((row) => row.length > 8192)) return null;
  const fields = new Set<string>();
  const normalized: string[] = [];
  for (const row of rows) {
    let quoted = false,
      word = "";
    const tokens: string[] = [];
    const flush = () => {
      if (!word) return;
      const index = word.indexOf("=");
      const key = index > 0 ? word.slice(0, index) : "";
      if (key) fields.add(key);
      if (!d.ignore.includes(key)) tokens.push(word);
      word = "";
    };
    for (let i = 0; i < row.length; i++) {
      const c = row[i];
      if (c === "\\" && i + 1 < row.length) {
        word += c + row[++i];
        continue;
      }
      if (c === '"') quoted = !quoted;
      if (!quoted && /\s/.test(c)) flush();
      else word += c;
    }
    if (quoted) return null;
    flush();
    if (tokens.length) normalized.push(tokens.join(" "));
  }
  return normalized.length ? { normalized, fields } : null;
}
export async function evaluate(d: Definition, preview = false) {
  const [g] = await db.select().from(gold).where(eq(gold.id, d.goldenId));
  if (!g) throw new PolicyError("Baseline not found.", 404);
  const ids = await resolveRouterIds([], [g.groupId]);
  const now = Date.now();
  if (
    preview &&
    d.exceptions.some(
      (x) => !ids.includes(x.id) || Date.parse(x.until) <= now || Date.parse(x.until) > now + 366 * 86400000,
    )
  )
    throw new PolicyError("Exceptions require a current member and a future expiry within one year.", 400);
  const baseline = lines(g.content, d);
  if (!ids.length) return [];
  const out = [];
  for (let i = 0; i < ids.length; i += 40) {
    const { rows } = await db.execute<{
      id: number;
      name: string;
      backup: number | null;
      content: string | null;
      stamp: Date | string | null;
    }>(
      sql`select r.id,r.name,b.id backup,b.content,b.stamp from routers r left join lateral (select id,case when octet_length(content)<=1000000 then content end as content,coalesce(last_seen_at,created_at) stamp from config_backups where router_id=r.id and status='success' order by coalesce(last_seen_at,created_at) desc,id desc limit 1) b on true where r.id=any(${JSON.stringify(
        ids.slice(i, i + 40),
      )
        .replace("[", "{")
        .replace("]", "}")}::int[]) order by r.id`,
    );
    for (const r of rows) {
      const exception = d.exceptions.find((e) => e.id === r.id && Date.parse(e.until) > now);
      const actual = lines(r.content ?? "", d);
      const freshUntil = r.stamp ? new Date(+new Date(r.stamp) + d.maxAgeHours * 3600000) : null;
      let status = "unknown",
        evidence = "No successful backup available.",
        validUntil: Date | null = null;
      if (exception) {
        status = "exempt";
        validUntil = new Date(exception.until);
        evidence = `Administrator exception until ${exception.until}`;
      } else if (!baseline) evidence = "Baseline missing or outside safe comparison limits.";
      else if (!actual && r.backup) evidence = "Backup missing, malformed or outside safe comparison limits.";
      else if (actual && freshUntil && +freshUntil <= now)
        evidence = "Backup is older than the policy limit.";
      else if (actual && freshUntil && +freshUntil > now) {
        validUntil = freshUntil;
        const missing = d.required.filter((k) => !actual.fields.has(k));
        const first = baseline.normalized.findIndex((row, n) => actual.normalized[n] !== row);
        const equal = first === -1 && baseline.normalized.length === actual.normalized.length;
        status = equal && !missing.length ? "compliant" : "noncompliant";
        evidence = missing.length
          ? `Missing required fields: ${missing.join(", ")}`
          : equal
            ? "All compared lines match the approved baseline."
            : `First difference at normalized line ${(first === -1 ? baseline.normalized.length : first) + 1}; expected ${baseline.normalized.length} lines, found ${actual.normalized.length}. Values withheld.`;
      }
      out.push({ routerId: r.id, name: r.name, backupId: r.backup, status, evidence, validUntil });
    }
  }
  return out;
}
export async function checkPolicy(p: Policy, u?: Actor) {
  const d = definition.parse(p.definition);
  const [starting] = await db.select({revision:gold.revision}).from(gold).where(eq(gold.id,d.goldenId));
  const rows = await evaluate(d);
  await db.transaction(async (tx) => {
    // A concurrent baseline edit must not certify the old contents with a
    // timestamp after the edit. Serialize just publication, not evaluation.
    const [baseline]=await tx.select({revision:gold.revision}).from(gold).where(eq(gold.id,d.goldenId)).for("share");
    if(!baseline || baseline.revision!==starting?.revision)throw new PolicyError("Baseline changed. Recheck the policy.");
    const [current] = await tx
      .select()
      .from(policies)
      .where(and(eq(policies.id, p.id), eq(policies.revision, p.revision), isNull(policies.retiredAt)))
      .for("update");
    if (!current) throw new PolicyError("Policy was edited or retired. Refresh first.");
    for (let i = 0; i < rows.length; i += 500)
      await tx
        .insert(checks)
        .values(
          rows.slice(i, i + 500).map(({ name, ...r }) => ({ ...r, policyId: p.id, revision: p.revision, checkedAt:sql`clock_timestamp()` })),
        );
    await tx.insert(audit).values({
      action: "policy.checked",
      resourceType: "policy",
      resourceId: String(p.id),
      userId: u?.id,
      username: u?.username ?? "system",
      details: {
        revision: p.revision,
        checked: rows.length,
        alerts: rows.filter((r) => ["unknown", "noncompliant"].includes(r.status)).length,
      },
    });
  });
  return rows;
}
export async function activePolicy(id: number) {
  const [p] = await db
    .select()
    .from(policies)
    .where(and(eq(policies.id, id), isNull(policies.retiredAt)));
  if (!p) throw new PolicyError("Active policy not found.", 404);
  return p;
}
export async function policyMembers() {
  const membership = new Map<number, Set<number>>();
  {
    const groups = await db.execute<{ id: number; group_id: number }>(
      sql`select p.id,g.group_id from compliance_policies p join golden_configs g on g.id=(p.definition->>'goldenId')::int where p.retired_at is null`,
    );
    for (const g of groups.rows) membership.set(g.id, new Set(await resolveRouterIds([], [g.group_id])));
  }
  return membership;
}
export async function results(a: Access, history = false) {
  // Re-evaluate membership on display too: a removed member must not keep
  // showing a stale verdict, and deleted baselines cannot certify devices.
  const membership = history ? new Map<number, Set<number>>() : await policyMembers();
  const allowed = a.grants ? sql`and ${inArray(checks.routerId, a.ids("compliance"))}` : sql``;
  // Use only active revisions for alerts. Preserve the original verdict in
  // history and never present an expired exemption as current, even before a tick.
  const rows = await db.execute<
    Record<string, unknown> & {
      status: string;
      validUntil: string | null;
      policyId: number;
      routerId: number;
    }
  >(
    sql`select ${history ? sql`` : sql`distinct on (policy_id,router_id)`} policy_checks.id, exists(select 1 from golden_configs g where g.id=(p.definition->>'goldenId')::int and g.updated_at>policy_checks.checked_at) as outdated,policy_id as "policyId",p.definition->>'name' as policy,policy_checks.revision,router_id as "routerId",routers.name,backup_id as "backupId",status,evidence,valid_until as "validUntil",checked_at as "checkedAt" from policy_checks join compliance_policies p on p.id=policy_id join routers on routers.id=router_id where true ${allowed} ${history ? sql`order by policy_checks.id desc limit 500` : sql`and p.retired_at is null and p.revision=policy_checks.revision order by policy_id,router_id,policy_checks.id desc`}`,
  );
  return rows.rows
    .filter((r) => history || !membership.has(r.policyId) || membership.get(r.policyId)?.has(r.routerId))
    .map((r) =>
      !history && (!membership.has(r.policyId) || r.outdated)
        ? { ...r, status: "unknown", evidence: "Baseline changed or removed. Recheck the policy." }
        : !history && r.validUntil && +new Date(r.validUntil) <= Date.now()
          ? { ...r, status: "unknown", evidence: "Evidence or exemption expired. A fresh check is required." }
          : r,
    );
}
let next = 0;
export async function refreshPolicies(force = false) {
  if (!force && Date.now() < next) return;
  next = Date.now() + 60000;
  const membership = await policyMembers();
  const list = await db.select().from(policies).where(isNull(policies.retiredAt));
  for (const p of list) {
    try {
      const members = [...(membership.get(p.id) ?? [])];
      if (!members.length) continue;
      if (!force) {
        const { rows } = await db.execute(
          sql`select 1 from jsonb_array_elements_text(${JSON.stringify(members)}::jsonb) m(id)
          left join lateral (select valid_until,checked_at from policy_checks where policy_id=${p.id} and revision=${p.revision} and router_id=m.id::int order by id desc limit 1) a on true
          where checked_at is null or (valid_until>checked_at and valid_until<=now()) or checked_at<now()-interval '1 hour' limit 1`,
        );
        if (!rows.length) continue;
      }
      await checkPolicy(p);
    } catch {
      log.warn({ policyId: p.id }, "Unable to update compliance results");
    }
  }
}
