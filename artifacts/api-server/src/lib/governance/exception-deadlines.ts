import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  compliancePolicies as policy,
  db,
  goldenConfigsTable as golden,
  routersTable as routers,
  usersTable,
} from "@workspace/db";
import type { ExceptionDeadline, ExceptionDeadlinePage } from "@workspace/api-zod";
import { inventoryMembership } from "../inventory-membership.js";
import { denied, positive } from "./access.js";
import { PolicyError } from "../rollout-policy.js";

const pageSize = 25;
const number = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .transform(Number)
  .pipe(positive);
const day = z.iso.date().refine((value) => !value.startsWith("0000"));
export const exceptionFilters = z
  .strictObject({
    policyId: number.optional(),
    page: number.default(1),
    state: z.enum(["upcoming", "expired"]).default("upcoming"),
    zone: z
      .string()
      .max(80)
      .regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/)
      .default("UTC"),
    from: day.optional(),
    to: day.optional(),
  })
  .refine(({ from, to }) => !from || !to || from <= to);

// Only the target and expiry matter here. Do not read justification, scripts,
// raw checks, credentials or configuration text into this report.
const entries = z.array(z.object({ id: positive, until: z.iso.datetime() })).max(100);
type Candidate = Omit<ExceptionDeadline, "device" | "check" | "checkedAt" | "validUntil">;
type Evidence = {
  policy_id: number;
  router_id: number;
  status: string;
  outdated: boolean;
  checked_at: string;
  valid_until: string | null;
};

export function exceptionDeadlines(
  viewerId: number,
  filters: z.infer<typeof exceptionFilters>,
): Promise<ExceptionDeadlinePage> {
  // Compare local calendar days, not elapsed 24-hour periods. Both instances
  // of a repeated hour belong to the same day; UTC still orders the instants.
  let clock: Intl.DateTimeFormat;
  try {
    clock = new Intl.DateTimeFormat("sv-SE", {
      timeZone: filters.zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    throw new PolicyError("Choose a valid time zone.", 400);
  }
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      const [viewer] = await tx
        .select({ role: usersTable.role })
        .from(usersTable)
        .where(eq(usersTable.id, viewerId));
      if (viewer?.role !== "admin") throw denied();
      const active = await tx
        .select({
          id: policy.id,
          revision: policy.revision,
          name: sql<string>`${policy.definition}->>'name'`,
          group: golden.groupId,
          exceptions: sql<unknown>`(select jsonb_agg(jsonb_build_object('id', x->'id', 'until', x->'until') order by n)
        from jsonb_array_elements(${policy.definition}->'exceptions') with ordinality as e(x,n))`,
        })
        .from(policy)
        .leftJoin(golden, eq(golden.id, sql`(${policy.definition}->>'goldenId')::int`))
        .where(and(isNull(policy.retiredAt), sql`jsonb_array_length(${policy.definition}->'exceptions') > 0`))
        .orderBy(sql`${policy.definition}->>'name'`, policy.id)
        .limit(501);
      if (active.length > 500) throw Error("Incomplete policy selection");
      const selected = active.filter((p) => !filters.policyId || p.id === filters.policyId);
      const policies = active.map(({ id, revision, name }) => ({ id, revision, name }));
      const base = {
        policies,
        page: 1,
        pages: 1,
        upcoming: 0,
        expired: 0,
        omitted: 0,
        asOf: new Date().toISOString(),
        nextExpiry: null,
        items: [],
      };
      if (!selected.length) return base;

      const [{ size }] = await tx.select({ size: count() }).from(routers);
      if (size > 20000) throw Error("Incomplete inventory");
      const asOf = new Date();
      const { groupsByDevice } = await inventoryMembership(tx, size, asOf);
      const candidates: Candidate[] = [];
      let omitted = 0,
        upcoming = 0,
        expired = 0,
        next = Infinity;
      for (const p of selected) {
        // evaluate() uses the first still-unexpired entry per device in
        // definition order. Calculate this *before* applying date filters.
        const applied = new Set<number>();
        for (const [position, item] of entries.parse(p.exceptions).entries()) {
          const at = Date.parse(item.until);
          const future = at > +asOf;
          const effective = future && !applied.has(item.id);
          if (effective) applied.add(item.id);
          const present = !!p.group && groupsByDevice.get(item.id)?.has(p.group);
          // Even an entry outside the selected dates can change which entry
          // for this device is effective. Check the earliest across pages.
          if (present && effective) next = Math.min(next, at);
          if (filters.from || filters.to) {
            const local = clock.format(at);
            if ((filters.from && local < filters.from) || (filters.to && local > filters.to)) continue;
          }
          if (!present) {
            omitted++;
            continue;
          }
          if (future) {
            upcoming++;
            next = Math.min(next, at);
          } else expired++;
          const status = future ? "upcoming" : "expired";
          if (status !== filters.state) continue;
          candidates.push({
            policyId: p.id,
            revision: p.revision,
            policy: p.name,
            routerId: item.id,
            position,
            status,
            effective,
            until: new Date(at).toISOString(),
          });
        }
      }
      const direction = filters.state === "upcoming" ? 1 : -1;
      candidates.sort(
        (a, b) =>
          direction * a.until.localeCompare(b.until) ||
          a.policyId - b.policyId ||
          a.routerId - b.routerId ||
          a.position - b.position,
      );
      const pages = Math.max(1, Math.ceil(candidates.length / pageSize));
      const page = Math.min(filters.page, pages);
      const slice = candidates.slice((page - 1) * pageSize, page * pageSize);
      const items: ExceptionDeadline[] = [];
      if (slice.length) {
        const targets = await tx
          .select({ id: routers.id, name: routers.name })
          .from(routers)
          .where(
            inArray(
              routers.id,
              slice.map((row) => row.routerId),
            ),
          );
        const names = new Map(targets.map((d) => [d.id, d.name]));
        // Same latest-check and baseline freshness rules as Findings, but no
        // historical revision can certify a current exception.
        const pairs = slice.map((r) => ({ p: r.policyId, d: r.routerId }));
        const { rows } = await tx.execute<Evidence>(sql`
        select c.policy_id,c.router_id,c.status,c.checked_at,c.valid_until,g.updated_at>c.checked_at as outdated
        from jsonb_to_recordset(${JSON.stringify(pairs)}::jsonb) as pair(p int,d int)
        join compliance_policies p on p.id=pair.p
        join golden_configs g on g.id=(p.definition->>'goldenId')::int
        join lateral (select policy_id,router_id,status,checked_at,valid_until from policy_checks
          where policy_id=p.id and revision=p.revision and router_id=pair.d order by id desc limit 1) c on true`);
        for (const r of slice) {
          const device = names.get(r.routerId);
          if (device === undefined) throw Error("Incomplete target metadata");
          const check = rows.find((x) => x.policy_id === r.policyId && x.router_id === r.routerId);
          const until = check?.valid_until ? new Date(check.valid_until) : null;
          const result = check?.status;
          let state: ExceptionDeadline["check"] = "missing";
          if (check) {
            if (check.outdated || (until && +until <= +asOf)) state = "recheck";
            else if (until && (result === "compliant" || result === "noncompliant" || result === "exempt")) {
              state = result;
              next = Math.min(next, +until);
            } else state = "unknown";
          }
          items.push({
            ...r,
            device,
            check: state,
            checkedAt: check ? new Date(check.checked_at).toISOString() : null,
            validUntil: until?.toISOString() ?? null,
          });
        }
      }
      return {
        asOf: asOf.toISOString(),
        nextExpiry: Number.isFinite(next) ? new Date(next).toISOString() : null,
        policies,
        upcoming,
        expired,
        omitted,
        items,
        page,
        pages,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
