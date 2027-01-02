import { db, type User, fleetPreferences } from "@workspace/db";
import type {
  FleetSummary,
  FleetRecord,
  FleetDay,
  InboxAction,
  InboxSnoozeRequest,
  FleetPreferences,
} from "@workspace/api-zod";
import { eq, sql, type SQL } from "drizzle-orm";
import { captures, currentCapture } from "./backup-freshness.js";
import { resolveRouterIds, runConcurrent } from "./resolve-routers.js";
import { inventoryFacts } from "./smart-groups.js";

export const widgets = ["inventory", "trends", "coverage", "frequent", "activity", "upcoming"] as const;
export const kinds = ["prompts", "outages", "failures", "drift", "backups", "upgrades"] as const;
type Viewer = Pick<User, "id" | "role">;
const scope = (u: Viewer) => (u.role === "admin" ? sql`true` : sql`j.created_by=${u.id}`);
const cutoff = (days: number) =>
  sql`((now() at time zone 'UTC')::date - (${days}::integer - 1))::timestamp at time zone 'UTC'`;
const recentReach = sql`select distinct on (router_id) router_id, last_reachable, last_checked_at from device_reachability where last_checked_at is not null order by router_id,last_checked_at desc`;

// Issue lists only know devices that were checked, so an empty one proves nothing
// once checks stop. This is the newest saved check of any device, whatever its result.
// Null means that no check was ever saved. Without devices there is no row, and the
// undefined result leaves the field out, because there is nothing to check.
async function lastCheck() {
  const { rows } = await db.execute<{ at: string | null }>(
    sql`select to_json(max(a.last_checked_at)) as at
      from routers r left join device_reachability a on a.router_id=r.id having count(*)>0`,
  );
  return rows[0]?.at;
}

// Checks only cover current group members, and results outlive the membership
// and the device. Without this, a device that was removed would keep its last
// difference here forever. Resolve groups exactly as the Drift page and the
// checks do, including child and Smart Groups. Never delete the saved results.
async function driftMembers() {
  const { rows } = await db.execute<{ id: number; groupId: number }>(
    sql`select g.id,g.group_id as "groupId" from golden_configs g
      where exists(select 1 from drift_results d where d.golden_config_id=g.id and not d.in_sync)`,
  );
  let facts: ReturnType<typeof inventoryFacts> | undefined;
  const loadFacts = () => (facts ??= inventoryFacts());
  const members = await runConcurrent(
    rows,
    async ({ id, groupId }) =>
      (await resolveRouterIds([], [groupId], loadFacts)).map((router) => ({ baseline: id, router })),
    4,
  );
  return members.flat();
}

// One definition for counts, paged drill-downs and the live inbox. Days apply
// only to historical failures: a live outage or prompt must not age out.
function issues(u: Viewer, days: number, members: Awaited<ReturnType<typeof driftMembers>>) {
  return sql`
 select 'prompt:'||t.id as key,'prompts' as kind,j.name as title,t.router_name||' · Waiting for input' as detail,coalesce(t.started_at,j.created_at) as at,'/jobs/'||j.id as href,
   null::text as occurrence
 from job_tasks t join batch_jobs j on j.id=t.job_id where ${scope(u)} and j.status='running' and t.status='waiting_input'
 union all
 select 'down:'||r.id||':'||coalesce(o.id::text,'initial'),'outages',r.name,'Last check unreachable: '||r.ip_address,a.last_checked_at,'/routers/'||r.id,
   'outage:'||coalesce(o.id::text,'initial:'||extract(epoch from a.last_checked_at)::text)
 from routers r join (${recentReach}) a on a.router_id=r.id left join device_outages o on o.router_id=r.id and o.ended_at is null where not a.last_reachable
 union all
 select 'failed:'||j.id,'failures',j.name,j.failed_tasks||' of '||j.total_tasks||' tasks failed',coalesce(j.completed_at,j.created_at),'/jobs/'||j.id,
   'failure:'||extract(epoch from coalesce(j.completed_at,j.created_at))::text from batch_jobs j
 where ${scope(u)} and (j.status='failed' or (j.status='completed' and j.failed_tasks>0)) and coalesce(j.completed_at,j.created_at)>=${cutoff(days)}
 union all
 select 'drift:'||d.golden_config_id||':'||d.router_id,'drift',d.router_name,g.name||' · '||coalesce('Revision '||d.baseline_revision,'Revision unknown')||' · Configuration differs',d.checked_at,'/drift?baseline='||d.golden_config_id,
   'drift:'||d.id||':'||coalesce(d.incident_revision,0)
 from drift_results d join golden_configs g on g.id=d.golden_config_id
   join jsonb_to_recordset(${JSON.stringify(members)}::jsonb) as m(baseline int,router int)
     on m.baseline=d.golden_config_id and m.router=d.router_id where not d.in_sync
 union all
 select 'backup:'||r.id||':'||coalesce(extract(epoch from b.captured)::bigint::text,'none'),'backups',r.name,case when b.captured is null then 'No successful backup · added' else 'Last successful backup' end,coalesce(b.captured,r.created_at),'/backups?device='||r.id,
   'backup:'||extract(epoch from coalesce(b.captured,r.created_at))::text
 from routers r left join (${captures}) b on b.router_id=r.id where not ${currentCapture}
 union all
 select 'upgrade:'||t.id,'upgrades',t.router_name,r.name||' · '||replace(t.status::text,'_',' '),coalesce(t.started_at,r.created_at),'/upgrades?run='||r.id,null
 from upgrade_tasks t join upgrade_runs r on t.run_id=r.id where r.status='running' and t.status in ('pending','backing_up','upgrading','rebooting','verifying')`;
}

// Legacy deliveries without a job identity cannot prove ownership. Keep them
// admin-only for job/schedule events; never guess ownership from subject text.
export const visibleAlert = (u: Viewer) =>
  u.role === "admin"
    ? sql`true`
    : sql`(case when alert_events.event_type='fleet_change' then exists(select 1 from fleet_changes c where 'change:'||c.id=alert_events.entity_key and c.owner=${u.id}) else (alert_events.event_type not in ('job_failed','job_completed','schedule_failed') or exists(select 1 from batch_jobs j where 'job:'||j.id=alert_events.entity_key and j.created_by=${u.id})) end)`;
// Runbook receipts are local inbox notices, not external sends. Rows without
// a channel snapshot cannot prove delivery, even if the old aggregate was sent.
export const deliveryStatus = sql<string>`case
  when event_type='fleet_change' and rule_id is null then 'inbox_only'
  when outcomes is null then 'legacy'
  else status::text end`;
export const recordedStatus = sql<string>`case
  when status='sent' and error='No enabled channels' then 'no_destination'
  else status::text end`;
// A logical row can represent several deliveries in a day. Only the latest
// occurrence may be snoozed. Unknown/urgent kinds have no occurrence token.
// An open outage keeps its ID across polling ticks, unlike a new incident.
async function feed(u: Viewer, clock: SQL = sql`now()`) {
  const members = await (await import("./governance/compliance.js")).policyMembers();
  const pairs = JSON.stringify(
    [...members].flatMap(([policy, ids]) => [...ids].map((router) => ({ policy, router }))),
  );
  return sql`
 with live as (${issues(u, 30, await driftMembers())}), deliveries as (
 select distinct on (identity) identity as key,'alerts' as kind,subject as title,replace(event_type,'_',' ')||' · '||
 case delivery when 'partial' then 'partially sent' when 'no_destination' then 'no enabled destination'
 when 'inbox_only' then 'inbox only' when 'legacy' then 'legacy · unverified' else delivery end as detail,created_at as at,
 case when entity_key ~ '^change:[0-9]+$' then '/changes/'||split_part(entity_key,':',2) when entity_key ~ '^job:[0-9]+$' then '/jobs/'||split_part(entity_key,':',2)
 when entity_key ~ '^router:[0-9]+$' then '/routers/'||split_part(entity_key,':',2)
 when entity_key ~ '^upgrade:[0-9]+$' then '/upgrades?run='||split_part(entity_key,':',2)
 when entity_key ~ '^golden:[0-9]+$' then '/drift?baseline='||split_part(entity_key,':',2)
 else '/alerts?tab=history' end as href,
 case when event_type in ('device_down','device_up','job_failed','job_completed','schedule_failed',
   'backup_failed','drift_detected','upgrade_completed','upgrade_failed') then 'delivery:'||id end as occurrence
 from (select a.*,case when event_type in ('job_failed','schedule_failed') and entity_key like 'job:%' then 'failed:'||split_part(entity_key,':',2)
 else 'event:'||event_type||':'||coalesce(entity_key,md5(subject))||':'||(created_at at time zone 'UTC')::date end as identity
 from (select event_type,subject,${deliveryStatus} as delivery,created_at,entity_key,id from alert_events where status<>'suppressed' and ${visibleAlert(u)} and created_at>=${cutoff(30)}) a) events
 order by identity,created_at desc,id desc),
 findings as (select distinct on (c.policy_id,c.router_id) c.*,r.name,p.definition->>'name' policy from policy_checks c join jsonb_to_recordset(${pairs}::jsonb) as current_members(policy int,router int) on current_members.policy=c.policy_id and current_members.router=c.router_id join compliance_policies p on p.id=c.policy_id and p.revision=c.revision join routers r on r.id=c.router_id where p.retired_at is null order by c.policy_id,c.router_id,c.id desc),
 combined as (
   select * from live
   union all select 'policy:'||policy_id||':'||revision||':'||router_id||':'||status,'alerts',policy||' · '||name,
     case when valid_until<=now() then 'Evidence expired' else status||' · '||evidence end,checked_at,
     '/governance?tab=findings&device='||router_id,null from findings
     where status in ('noncompliant','unknown') or valid_until<=now()
   union all select d.* from deliveries d where not exists(
     select 1 from live l where l.key=d.key or (l.kind='outages' and d.key like 'event:device_down:%' and d.href=l.href))
 )
 select c.*,coalesce(m.seen,false) as seen,coalesce(m.acknowledged,false) as acknowledged,
   case when m.occurrence=c.occurrence and not m.acknowledged and m.snoozed_until>${clock}
     then m.snoozed_until end as "snoozedUntil"
 from combined c left join inbox_marks m on m.user_id=${u.id} and m.event_key=c.key`;
}

export async function fleetPage(
  u: Viewer,
  inbox: boolean,
  {
    kind,
    days = 7,
    offset = 0,
    filter = "all",
  }: { kind?: string; days?: number; offset?: number; filter?: string },
  asOf?: Date,
) {
  // Production uses the database clock. The optional instant is for controlled
  // expiry tests only; never accept a client clock or a requested end time.
  const clock = asOf ? sql`${asOf.toISOString()}::timestamptz` : sql`now()`;
  // Only the dashboard's backup, outage and drift lists are ranked by the longest wait.
  const backups = !inbox && kind === "backups";
  const outages = !inbox && kind === "outages";
  const drift = !inbox && kind === "drift";
  // The other lists never show a drift row, so they don't need the memberships.
  const members = !inbox && (drift || !kind) ? await driftMembers() : [];
  // A device without a capture has the date it was added as its time, so mark it.
  // An outage's time is the latest check, so add its saved start. The key names
  // the open outage. Without one the start stays null: never use the check time.
  // The same goes for drift, where the key names the baseline and the device.
  const source = inbox
    ? await feed(u, clock)
    : sql`select key,kind,title,detail,at,href,false as seen,false as acknowledged
      ${backups ? sql`,key like 'backup:%:none' as "neverBackedUp"` : sql``}
      ${outages ? sql`,o.started_at as "outageStartedAt"` : sql``}
      ${drift ? sql`,d.incident_started_at as "driftStartedAt"` : sql``} from (${issues(u, days, members)}) i
      ${outages ? sql`left join device_outages o on o.ended_at is null and i.key='down:'||o.router_id||':'||o.id` : sql``}
      ${drift ? sql`left join drift_results d on i.key='drift:'||d.golden_config_id||':'||d.router_id` : sql``}`;
  const active = inbox ? sql`"snoozedUntil" is null` : sql`true`;
  const bucket = inbox && filter === "snoozed" ? sql`"snoozedUntil" is not null` : active;
  const metadata = inbox
    ? sql`
    ${u.id}::integer as "viewerId", to_json(${clock}) as "serverTime",
    (select count("snoozedUntil")::int from records) as snoozed,
    (select to_json(min("snoozedUntil")) from records) as "nextReturnAt",`
    : sql``;
  const state =
    filter === "unread"
      ? sql`not seen`
      : filter === "acknowledged"
        ? sql`acknowledged`
        : filter === "open"
          ? sql`not acknowledged`
          : sql`true`;
  // Backups: the same order as Coverage, oldest capture in whole milliseconds, then
  // name and device ID. Devices that were never backed up follow, by name and ID.
  // Outages: oldest start, then name and device ID. Those without a start follow.
  // Drift: the same, then baseline ID, as a device can differ from several.
  const order = backups
    ? sql`"neverBackedUp",case when not "neverBackedUp" then date_trunc('milliseconds',at) end,
      lower(title),split_part(key,':',2)::int`
    : outages
      ? sql`"outageStartedAt" nulls last,lower(title),split_part(key,':',2)::int,key`
      : drift
        ? sql`"driftStartedAt" nulls last,lower(title),split_part(key,':',3)::int,split_part(key,':',2)::int`
        : sql`${inbox && filter === "snoozed" ? sql`"snoozedUntil",` : sql``} at desc,key`;
  const {
    rows: [page],
  } = await db.execute<{
    items: FleetRecord[];
    total: number;
    unread: number;
    viewerId?: number;
    serverTime?: string;
    snoozed?: number;
    nextReturnAt?: string | null;
    lastCheckAt?: string | null;
  }>(sql`with records as (${source}),filtered as (
    select * from records where ${bucket} and ${state} and ${kind ? sql`kind=${kind}` : sql`true`})
 select ${metadata} (select count(*)::int from filtered) as total,
 (select count(*)::int from records where ${active} and not seen) as unread,
 coalesce((select json_agg(p) from (select * from filtered order by ${order}
   limit 25 offset ${offset}) p),'[]') as items`);
  if (outages) {
    page.lastCheckAt = await lastCheck();
    // Browsers judge the age of a check by this, because their own clock can be wrong.
    // Use this process's clock, not the database's: the checks are saved with it.
    page.serverTime = new Date().toISOString();
  }
  return page;
}
export async function receipt(u: Viewer, { key, action, occurrence }: InboxAction) {
  // Read/acknowledged belong to the logical group, not to the snooze.
  // Validate a supplied occurrence against the live row before writing.
  const row =
    await db.execute(sql`with authorized as (
   select key,occurrence from (${await feed(u)}) f where key=${key} ${occurrence ? sql`and occurrence=${occurrence}` : sql``}
 )
 insert into inbox_marks(user_id,event_key,seen,acknowledged,changed_at)
 select ${u.id},key,${action !== "unread"},${action === "acknowledge"},now() from authorized where true
 on conflict(user_id,event_key) do update set seen=excluded.seen,
   acknowledged=case when ${action}='read' then inbox_marks.acknowledged else excluded.acknowledged end,
   snoozed_until=case when not excluded.acknowledged and inbox_marks.occurrence=(select occurrence from authorized)
     then inbox_marks.snoozed_until end,changed_at=now() returning user_id`);
  return row.rows.length === 1;
}

export async function snooze(u: Viewer, { key, occurrence, minutes, viewerId }: InboxSnoozeRequest) {
  if (viewerId !== u.id || ![0, 15, 60, 240, 1440].includes(minutes)) return null;
  // Authorize and write in one statement. Stale requests cannot hide a new
  // delivery in an existing group, resurrect an issue or undo another user’s mark.
  const eligible = sql`select key,occurrence,seen from (${await feed(u)}) f
    where key=${key} and occurrence=${occurrence} and not acknowledged
      and exists(select 1 from users u where u.id=${u.id} and u.role=${u.role}
        and (u.role='admin' or not exists(select 1 from access_rules a where a.user_id=u.id)))`;
  const result = await db.execute<{ snoozedUntil: string | null }>(
    minutes === 0
      ? sql`update inbox_marks m set snoozed_until=null,changed_at=now() from (${eligible}) f
        where m.user_id=${u.id} and m.event_key=f.key and m.occurrence=f.occurrence and m.snoozed_until>now()
        returning null::text as "snoozedUntil"`
      : sql`insert into inbox_marks (user_id,event_key,occurrence,seen,acknowledged,snoozed_until,changed_at)
        select ${u.id},key,occurrence,seen,false,now()+${minutes}::int*interval '1 minute',now()
        from (${eligible}) f where true
        on conflict(user_id,event_key) do update set occurrence=excluded.occurrence,
          -- A retry after a lost response must not extend an existing reminder.
          snoozed_until=case when inbox_marks.occurrence=excluded.occurrence and inbox_marks.snoozed_until>now()
            then inbox_marks.snoozed_until else excluded.snoozed_until end,changed_at=now()
        where not inbox_marks.acknowledged
        returning to_json(snoozed_until) as "snoozedUntil"`,
  );
  return result.rows[0] ?? null;
}
export async function savePreferences(u: Viewer, p: FleetPreferences) {
  await db
    .insert(fleetPreferences)
    .values({ ...p, userId: u.id })
    .onConflictDoUpdate({ target: fleetPreferences.userId, set: p });
}
const records = async (query: SQL) => (await db.execute<FleetRecord & Record<string, unknown>>(query)).rows;
export async function summary(u: Viewer): Promise<FleetSummary> {
  const [prefs] = await db
    .select({ days: fleetPreferences.days, widgets: fleetPreferences.widgets })
    .from(fleetPreferences)
    .where(eq(fleetPreferences.userId, u.id));
  const preferences = prefs ?? { days: 7, widgets: [...widgets] },
    days = preferences.days;
  const show = (key: string) => preferences.widgets.includes(key);
  const members = await driftMembers();
  const [totals, issueCounts, lastCheckAt, trend, activity, frequent, upcoming] = await Promise.all([
    db.execute<
      Record<string, number>
    >(sql`select count(*)::int as devices,count(*) filter(where nullif(trim(r.os_version),'') is not null)::int as firmware,
 count(*) filter(where ${currentCapture})::int as protected,
 (select count(*)::int from router_groups) as groups,(select count(*)::int from snippets) as snippets,
 (select count(*)::int from batch_jobs j where ${scope(u)} and j.status in ('pending','running')) as active from routers r left join (${captures}) b on b.router_id=r.id`),
    db.execute<{ kind: (typeof kinds)[number]; n: number }>(
      sql`select kind,count(*)::int n from (${issues(u, days, members)}) i group by kind`,
    ),
    lastCheck(),
    show("trends")
      ? db.execute<
          FleetDay & Record<string, unknown>
        >(sql`with axis as (select (now() at time zone 'UTC')::date-i as day from generate_series(0,${days}::int-1) i),
 reach as (select day,sum(total_checks)::int checks,sum(success_count)::int reachable from device_reachability where day>=(select min(day) from axis) group by day),
 runs as (select (coalesce(j.completed_at,j.created_at) at time zone 'UTC')::date as day,count(*)::int as finished,count(*) filter(where j.status='completed' and j.failed_tasks=0)::int as successful from batch_jobs j where ${scope(u)} and j.status in ('failed','completed') and coalesce(j.completed_at,j.created_at)>=${cutoff(days)} group by 1)
 select axis.day::text as day,coalesce(checks,0) checks,coalesce(reachable,0) reachable,coalesce(finished,0) finished,coalesce(successful,0) successful from axis left join reach using(day) left join runs using(day) order by axis.day`)
      : { rows: [] },
    show("activity")
      ? records(sql`select * from (
 (select 'job:'||j.id as key,'job' as kind,j.name as title,j.status::text as detail,coalesce(j.completed_at,j.created_at) as at,'/jobs/'||j.id as href from batch_jobs j where ${scope(u)} and coalesce(j.completed_at,j.created_at)>=${cutoff(days)} order by 5 desc limit 8)
 union all (select 'backup:'||id,'backup',router_name,status::text,coalesce(last_seen_at,created_at),'/backups?device='||router_id||'&backup='||id from config_backups where coalesce(last_seen_at,created_at)>=${cutoff(days)} order by 5 desc limit 8)
 union all (select 'upgrade:'||id,'upgrade',name,status::text,coalesce(completed_at,created_at),'/upgrades?run='||id from upgrade_runs where coalesce(completed_at,created_at)>=${cutoff(days)} order by 5 desc limit 8)) a order by at desc limit 8`)
      : [],
    show("frequent")
      ? records(
          sql`select 'failure:'||t.router_id as key,'failures' as kind,coalesce(r.name,max(t.router_name)) as title,count(*)||' failed tasks' as detail,max(t.completed_at) as at,case when r.id is null then '/jobs' else '/routers/'||r.id end as href from job_tasks t join batch_jobs j on j.id=t.job_id left join routers r on r.id=t.router_id where ${scope(u)} and t.status='failed' and t.completed_at>=${cutoff(days)} group by t.router_id,r.id order by count(*) desc,t.router_id limit 6`,
        )
      : [],
    show("upcoming")
      ? records(
          sql`select 'schedule:'||s.id as key,'schedule' as kind,s.name as title,coalesce(j.rollout#>>'{settings,window,zone}',s.type::text) as detail,s.next_run_at as at,'/scheduler' as href from schedules s join batch_jobs j on j.id=s.job_id where s.enabled and s.next_run_at>=now() and s.next_run_at<now()+${days}::int*interval '1 day' and ${u.role === "admin" ? sql`true` : sql`s.created_by=${u.id}`} order by s.next_run_at limit 8`,
        )
      : [],
  ]);
  const counts = { prompts: 0, outages: 0, failures: 0, drift: 0, backups: 0, upgrades: 0 };
  for (const { kind, n } of issueCounts.rows) counts[kind] = n;
  const { devices, groups, snippets, active, firmware, protected: protectedDevices } = totals.rows[0];
  return {
    preferences,
    counts,
    devices,
    groups,
    snippets,
    active,
    knownFirmware: firmware,
    protectedDevices,
    lastCheckAt,
    serverTime: new Date().toISOString(),
    trend: trend.rows,
    activity,
    frequent,
    upcoming,
  };
}
