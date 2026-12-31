import { and, count, eq, sql, type SQL } from "drizzle-orm";
import { db, routersTable, usersTable } from "@workspace/db";
import {
  ListUnresolvedTargetsResponse,
  type UnresolvedTarget,
  type UnresolvedTargetJob,
  type UnresolvedTargetPage,
} from "@workspace/api-zod";
import { denied } from "./governance/access.js";
import { inventoryMembership } from "./inventory-membership.js";
import type { Tx } from "./operations/queue.js";

type View = UnresolvedTargetPage["view"];
const pageSize = 20;

// Only a job still saved as "scheduled" can start again. Every other status is
// a run that was already submitted, with its devices fixed at that time. A
// one-time schedule without a next start has used its only slot.
const ended = sql`(j.status<>'scheduled' or (s.type='once' and s.next_run_at is null))`;

// Saved IDs as text, so one unreadable entry cannot fail the whole check. An
// entry that is not a whole ID still counts, but is never returned.
const entries = (column: SQL) => sql`json_array_elements_text(
  case when json_typeof(${column})='array' then ${column} else '[]'::json end) e(value)`;
const distinct = (column: SQL) => sql`(select distinct value,
  case when value ~ '^[1-9][0-9]{0,9}$' then value::bigint end num
  from ${entries(column)} where value is not null) r`;
const missing = (devices: SQL) =>
  sql`exists (select 1 from ${entries(devices)} where value not in (select id::text from routers))`;

// The three views never overlap: a current record with both problems is
// listed under its missing device, which only mentions the group.
function matches(view: View, devices: SQL, groups: SQL) {
  return view === "groups"
    ? sql`(exists (select 1 from ${entries(groups)} where value not in (select ref from filled))
        and not ${missing(devices)})`
    : missing(devices);
}

type Row = {
  total: number;
  kind: UnresolvedTarget["kind"];
  id: number;
  name: string | null;
  own: boolean;
  owner: string | null;
  enabled: boolean | null;
  next_run_at: string | null;
  job_id: number;
  job_name: string;
  job_status: UnresolvedTargetJob["status"];
  pinned: boolean;
  devices: UnresolvedTarget["devices"];
  groups: UnresolvedTarget["groups"] | null;
};

async function read(tx: Tx, view: View, requested: number, viewer: number, asOf: Date) {
  const past = view === "history";
  // Resolve groups with the same membership rules as the launcher. A finished
  // run no longer resolves its groups, so History does not report on them.
  const filled = new Set<number>();
  if (!past) {
    const [{ size }] = await tx.select({ size: count() }).from(routersTable);
    const { groupsByDevice } = await inventoryMembership(tx, size, asOf);
    for (const groups of groupsByDevice.values()) for (const id of groups) filled.add(id);
  }
  const deviceIds = sql`coalesce(j.target_router_ids,(t.definition->'targetRouterIds')::json)`;
  const groupIds = sql`coalesce(j.target_group_ids,(t.definition->'targetGroupIds')::json)`;
  // Find the matching records first, then count only the page being shown.
  // Select targets and display metadata only: commands, inputs, spreadsheet
  // rows and rollout settings never leave the database. Another account's
  // template name stays private, as it does in Job Templates.
  const { rows } = await tx.execute<Row>(sql`
    with filled as (select value ref from jsonb_array_elements_text(${JSON.stringify([...filled])}::jsonb)),
    hits as materialized (
      select j.id from batch_jobs j where ${past ? sql`true` : sql`j.status='scheduled'`}
        and ${matches(view, sql`j.target_router_ids`, sql`j.target_group_ids`)}
    ), matched as (
      select 'schedule' kind, 1 place, s.id, s.job_id, s.enabled, s.next_run_at,
        coalesce(s.last_run_at,s.created_at) at
      from schedules s join batch_jobs j on j.id=s.job_id
      where s.job_id in (select id from hits) and ${past ? ended : sql`not ${ended}`}
      union all
      select 'job', 2, j.id, j.id, null, null, j.created_at from batch_jobs j
      where j.id in (select id from hits) and ${past ? sql`j.status<>'scheduled'` : sql`true`}
      ${
        past
          ? sql``
          : sql`union all
      select 'template', 3, t.id, null, null, null, null from job_templates t
      where t.retired_at is null and ${matches(
        view,
        sql`(t.definition->'targetRouterIds')::json`,
        sql`(t.definition->'targetGroupIds')::json`,
      )}`
      }
    ), counted as (select count(*)::int total from matched),
    page as (
      select *, row_number() over (order by ${
        past ? sql`at desc, place, id desc` : sql`place, enabled desc, next_run_at, id desc`
      }) n
      from matched order by n limit ${pageSize}
      offset least(${requested}::int-1, greatest((select (total-1)/${pageSize} from counted),0))*${pageSize}
    )
    select total, p.kind, p.id, own, u.username owner, p.enabled, p.next_run_at,
      left(case p.kind when 'schedule' then s.name when 'job' then j.name
        else case when own then t.definition->>'name' end end,200) as name,
      j.id job_id, left(j.name,200) job_name, j.status::text job_status, j.rollout is not null pinned,
      (select jsonb_build_object('saved',count(*),'missing',count(*) filter (where d.id is null),
          'ids',coalesce((array_agg(num order by num) filter (where d.id is null and num is not null))[1:10],'{}'))
        from ${distinct(deviceIds)} left join routers d on d.id=num) devices,
      ${
        past
          ? sql`null`
          : sql`(select case when count(*)>0 then jsonb_build_object('saved',count(*),
          'empty',count(*) filter (where g.id is not null and f.ref is null),
          'emptyNames',coalesce((array_agg(left(g.name,100) order by g.name,g.id)
            filter (where g.id is not null and f.ref is null))[1:5],'{}'),
          'removed',count(*) filter (where g.id is null),
          'removedIds',coalesce((array_agg(num order by num)
            filter (where g.id is null and num is not null))[1:5],'{}')) end
        from ${distinct(groupIds)} left join router_groups g on g.id=num left join filled f on f.ref=value)`
      } groups
    from page p cross join counted
      left join batch_jobs j on j.id=p.job_id
      left join schedules s on p.kind='schedule' and s.id=p.id
      left join job_templates t on p.kind='template' and t.id=p.id
      cross join lateral (select t.id is null or t.created_by=${viewer} own) access
      left join users u on not own and u.id=t.created_by
    order by p.n`);
  return rows;
}

function item(row: Row, view: View): UnresolvedTarget {
  const current = view !== "history";
  // Rollouts keep the targets that were reviewed, so their job has no editor.
  const editable = current && !row.pinned;
  const base = {
    kind: row.kind,
    id: row.id,
    devices: row.devices,
    groups: row.groups ?? undefined,
  };
  if (row.kind === "template")
    return { ...base, name: row.name ?? undefined, owner: row.owner ?? undefined, editable: row.own };
  const job = { id: row.job_id, name: row.job_name, status: row.job_status, editable };
  if (row.kind === "job") return { ...base, name: job.name, editable, job };
  return {
    ...base,
    name: row.name ?? undefined,
    editable: current,
    job,
    enabled: row.enabled ?? undefined,
    // Raw timestamps arrive as text, whatever the database time zone.
    nextRunAt: row.next_run_at ? new Date(row.next_run_at) : undefined,
  };
}

// A report only: nothing is reassigned, disabled or started. The saved rows,
// inventory and groups come from one read-only snapshot, and any failure
// rejects the whole check instead of returning a shorter list.
export function unresolvedTargets(viewer: number, view: View, requested: number) {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout='5s'`);
      await tx.execute(sql`set local jit=off`);
      await tx.execute(sql`set local work_mem='32MB'`);
      const [admin] = await tx
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(and(eq(usersTable.id, viewer), eq(usersTable.role, "admin")));
      if (!admin) throw denied();
      const checkedAt = new Date();
      const rows = await read(tx, view, requested, viewer, checkedAt);
      const total = rows[0]?.total ?? 0,
        pages = Math.max(1, Math.ceil(total / pageSize));
      return ListUnresolvedTargetsResponse.parse({
        view,
        checkedAt,
        total,
        page: Math.min(requested, pages),
        pages,
        items: rows.map((row) => item(row, view)),
      });
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
