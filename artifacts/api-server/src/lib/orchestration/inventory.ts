// Inventory only. Link endpoints and all derived flags are independently scoped.
import { db, routersTable as routers, sites, links } from "@workspace/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { TopologyEdit, TopologyInventory } from "@workspace/api-zod";
import { denied, positive, type Access } from "../governance/access.js";
import { PolicyError } from "../rollout-policy.js";
export const signal = sql`left join lateral (select last_reachable, last_checked_at from device_reachability where router_id=r.id and last_checked_at is not null order by last_checked_at desc limit 1) h on true`;
// The map's limit. Same as STALE_CHECK_MINUTES in the web app's lib/utils.ts, which
// its introduction names. Change plans pass the age chosen in their runbook instead.
const STALE_CHECK_MINUTES = 15;
export function health(value: boolean | null, at: string | null, age: number) {
  if (!at || value === null) return "unknown";
  if (Date.now() - Date.parse(at) > age * 60000) return "stale";
  return value ? "reachable" : "unreachable";
}
export async function topology(a: Access): Promise<TopologyInventory> {
  const visible = a.grants ? a.ids("view") : undefined;
  if (visible && !visible.length) return { devices: [], links: [] };
  const { rows } = await db.execute<{
    id: number;
    name: string;
    address: string;
    site: string;
    ok: boolean | null;
    at: string | null;
  }>(
    sql`select r.id,r.name,r.ip_address address,coalesce(s.name,'') site,h.last_reachable ok,h.last_checked_at at from routers r left join device_sites s on s.router_id=r.id ${signal} where ${visible ? inArray(sql`r.id`, visible) : sql`true`} order by site,r.name`,
  );
  const ids = rows.map((r) => r.id);
  const documented = await db
    .select({ a: links.a, b: links.b, label: links.label })
    .from(links)
    .where(and(inArray(links.a, ids), inArray(links.b, ids)));
  const affected = new Set<number>();
  if (!a.grants) {
    const active = await db.execute<{ id: number }>(
      sql`select distinct (d->>'id')::int id from fleet_changes c cross join lateral jsonb_array_elements(c.plan->'preview'->'devices') d where c.state in ('scheduled','checking','held','backup','review','running','verify') and ${a.user.role === "admin" ? sql`true` : eq(sql`c.owner`, a.user.id)}`,
    );
    active.rows.forEach((r) => affected.add(r.id));
  }
  return {
    links: documented,
    devices: rows.map(({ ok, at, ...d }) => ({
      ...d,
      health: a.can("health", d.id) ? health(ok, at, STALE_CHECK_MINUTES) : "restricted",
      affected: affected.has(d.id),
    })),
  };
}
export async function document(a: Access, x: TopologyEdit) {
  if (a.user.role !== "admin") throw denied();
  const label = x.label?.trim() ?? "";
  if (!positive.safeParse(x.a).success || label.length > 64 || /[^\p{L}\p{N} .:_\/-]/u.test(label))
    throw new PolicyError("Use a short site or connection label.", 400);
  const ids = x.action === "site" ? [x.a] : [x.a, x.b!];
  if (ids.some((i) => !positive.safeParse(i).success) || new Set(ids).size !== ids.length)
    throw new PolicyError("Choose distinct managed devices.", 400);
  await db.transaction(async (tx) => {
    const matched = await tx
      .select({ id: routers.id })
      .from(routers)
      .where(inArray(routers.id, ids))
      .for("share");
    if (matched.length !== ids.length) throw new PolicyError("Device no longer available.");
    if (x.action === "site") {
      if (!label) await tx.delete(sites).where(eq(sites.routerId, x.a));
      else
        await tx
          .insert(sites)
          .values({ routerId: x.a, name: label })
          .onConflictDoUpdate({ target: sites.routerId, set: { name: label } });
    } else {
      const [left, right] = ids.sort((i, j) => i - j);
      if (x.action === "unlink") await tx.delete(links).where(and(eq(links.a, left), eq(links.b, right)));
      else {
        if (!label) throw new PolicyError("Describe this documented connection.", 400);
        await tx
          .insert(links)
          .values({ a: left, b: right, label })
          .onConflictDoUpdate({ target: [links.a, links.b], set: { label } });
      }
    }
  });
  return { id: x.a };
}
