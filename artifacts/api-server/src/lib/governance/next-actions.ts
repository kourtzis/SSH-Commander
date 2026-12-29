import { db } from "@workspace/db";
import type { PersonalActionPage } from "@workspace/api-zod";
import { sql } from "drizzle-orm";
import type { Access } from "./access.js";
import { results } from "./compliance.js";

const size = 5;

// The same all-target rule as the inbox. Access.ids has already resolved group
// membership and requires view alongside the operation. Apply it before LIMIT:
// a hidden request must not influence a count, a page or the refresh deadline.
function permitsScope(a: Access, op: "review" | "run") {
  if (!a.grants) return sql`${a.user.role === "admin" || op === "run"}::boolean`;
  return sql`(r.scope->'ids') <@ ${JSON.stringify(a.ids(op))}::jsonb`;
}

export async function myNextActions(a: Access, page: number): Promise<PersonalActionPage> {
  const me = a.user.id;
  // Only full operators can open a change record. Don't even query the
  // runbooks table for delegated users. Admin emergency powers aren't tasks.
  const ownChanges = a.grants
    ? sql``
    : sql`
    union all
    select c.id, case when c.state='held' then 'held' else 'paused' end,
      'change', null, c.updated_at
    from fleet_changes c
    where c.owner=${me} and (c.state='held' or
      (c.paused and c.state in ('scheduled','checking','backup','running','verify')))
      and not exists (
        select 1 from approvals p where p.id=c.review_id or p.change_id=c.id::text
      )`;

  // This is a read-only projection, not a decision. In particular, do not
  // run the inbox's expiry sweep or inspect scripts/dispatch snapshots here.
  const query = sql`
    with approvals as (
      select r.id, r.scope->>'changeId' as change_id,
        case when r.state='pending' then 'review' else 'release' end as action,
        r.kind as subject, r.expires_at, r.created_at
      from change_reviews r
      where r.expires_at > now() and isfinite(r.expires_at)
        and (r.kind='job' or (r.kind='upgrade' and ${a.user.role === "admin"}::boolean))
        and jsonb_array_length(r.scope->'ids') > 0
        and (
          (r.state='pending' and r.requester<>${me} and ${permitsScope(a, "review")})
          or (r.state='approved' and r.requester=${me} and r.reviewer<>${me}
            and ${permitsScope(a, "run")}
            and (${!a.grants}::boolean or r.scope->>'changeId' is null))
        )
    ), actions as (
      select id, action, subject, expires_at, created_at from approvals
      ${ownChanges}
    ), totals as (
      select count(*)::int as total, greatest(1, ceil(count(*)::numeric/${size}))::int as pages,
        min(expires_at) as expiry from actions
    ), selected as (
      select *, least(pages, ${page}::int) as page from totals
    )
    select total, pages, page, expiry as "nextExpiry",
      coalesce((select json_agg(json_strip_nulls(row_to_json(item))) from (
        select id, action, subject, expires_at as "expiresAt" from actions
        order by expires_at asc nulls last, created_at, id, action
        limit ${size} offset (select (page - 1) * ${size} from selected)
      ) item), '[]'::json) as items
    from selected`;
  const [counts, findings] = await Promise.all([
    db.transaction(
      async (tx) => {
        await tx.execute(sql`set local statement_timeout = '5s'`);
        const {
          rows: [row],
        } = await tx.execute<{
          items: PersonalActionPage["items"];
          total: number;
          page: number;
          pages: number;
          nextExpiry: string | Date | null;
        }>(query);
        return { ...row, nextExpiry: row.nextExpiry ? new Date(row.nextExpiry).toISOString() : undefined };
      },
      { accessMode: "read only" },
    ),
    results(a),
  ]);
  return {
    ...counts,
    checked: findings.length,
    attention: findings.filter((f) => ["noncompliant", "unknown"].includes(f.status)).length,
  };
}
