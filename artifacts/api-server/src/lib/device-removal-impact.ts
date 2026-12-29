import { createHash } from "node:crypto";
import { inArray, isNotNull, sql } from "drizzle-orm";
import { routersTable, routerGroupsTable } from "@workspace/db";
import {
  PreviewDeviceRemovalResponse,
  type DeviceRemovalEffect,
  type DeviceRemovalTarget,
} from "@workspace/api-zod";
import type { Tx } from "./operations/queue.js";
import { inventoryFacts, members } from "./smart-groups.js";

// Effects describe existing FK actions, not a cleanup plan. Only routers
// themselves are explicitly deleted. Soft references retain their original IDs.
const effects = {
  membership: ["removed", "Direct group memberships"],
  monitor: ["removed", "Health monitor settings"],
  samples: ["removed", "Health samples"],
  outages: ["removed", "Outage periods"],
  uptime: ["removed", "Daily reachability records"],
  sites: ["removed", "Site assignments"],
  links: ["removed", "Topology links"],
  groups: ["review", "Parent or Smart Groups losing this device"],
  jobs: ["review", "Jobs with a saved device ID"],
  groupJobs: ["review", "Jobs targeting a group that loses this device"],
  schedules: ["review", "Schedules with a direct device target"],
  groupSchedules: ["review", "Schedules whose group targets shrink"],
  templates: ["review", "Job templates with a saved device ID"],
  books: ["review", "Runbook versions with a saved device ID"],
  grants: ["review", "Access rules with a saved device ID"],
  alerts: ["review", "Alert rules with a saved device ID"],
  exceptions: ["review", "Policies with a device exception"],
  backups: ["retained", "Configuration backup records"],
  tasks: ["retained", "Job task records"],
  upgrades: ["retained", "Firmware upgrade records"],
  drift: ["retained", "Drift results"],
  policy: ["retained", "Compliance results"],
  changes: ["retained", "Change records"],
  reviews: ["retained", "Approval records"],
  work: ["retained", "Operation records"],
  active: ["blocked", "Active work or open terminals"],
  waiting: ["blocked", "Reserved or queued work"],
  interrupted: ["blocked", "Interrupted operations awaiting verification"],
  liveJob: ["blocked", "Pending or running jobs"],
  liveUpgrade: ["blocked", "Upgrades in progress"],
  liveChange: ["blocked", "Open or scheduled changes"],
  liveReview: ["blocked", "Open approval requests"],
} as const satisfies Record<string, readonly [DeviceRemovalEffect["effect"], string]>;

type Impact = {
  device: number;
  kind: keyof typeof effects;
  count: number;
  examples: string[];
  stamp: string;
};

// Resolve the same dynamic leaves as the job launcher without scanning unrelated
// inventory or initiating probes. Fail closed rather than truncating membership.
async function smartMemberships(tx: Tx, ids: number[]) {
  const groups = await tx
    .select({ id: routerGroupsTable.id, rules: routerGroupsTable.smartRules })
    .from(routerGroupsTable)
    .where(isNotNull(routerGroupsTable.smartRules))
    .limit(1001);
  if (groups.length > 1000) throw new Error("Smart group limit");
  if (!groups.length) return [];
  const facts = await inventoryFacts(tx, ids);
  const now = Date.now();
  return groups.flatMap((group) =>
    members(group.rules, facts, now).map(({ id }) => ({ device: id, gid: group.id })),
  );
}

// One set-based projection for the whole selection. The recursive UNION
// deduplicates overlapping group paths and terminates even for legacy cycles.
// Only bounded examples and aggregate evidence leave PostgreSQL. The stamp
// includes material row identities and versions, not just displayed examples.
async function related(tx: Tx, ids: number[]) {
  const smart = await smartMemberships(tx, ids);
  return (
    await tx.execute<Impact>(sql`
    with recursive selected(device) as (
      select id from routers where ${inArray(routersTable.id, ids)}
    ), direct as (
      select device, group_id gid, g.id, g.xmin::text ver from selected
        join group_routers g on g.router_id=device
    ), membership(device,gid) as (
      (select device,gid from direct union
       select device,gid from jsonb_to_recordset(${JSON.stringify(smart)}::jsonb) s(device int,gid int))
      union select m.device,l.parent_group_id from membership m join group_subgroups l on l.child_group_id=m.gid
    ), job_matches as (
      select device,j.id,j.name,j.status,j.xmin::text ver,
        j.target_router_ids::jsonb @> jsonb_build_array(device) explicit_id
      from selected join batch_jobs j on j.target_router_ids::jsonb @> jsonb_build_array(device)
        or exists (select 1 from membership m where m.device=selected.device
          and j.target_group_ids::jsonb @> jsonb_build_array(m.gid))
    ), tasks as (
      select device,t.id,t.xmin::text ver,t.job_id,t.status,j.status parent
      from selected join job_tasks t on t.router_id=device join batch_jobs j on j.id=t.job_id
    ), upgrades as (
      select device,t.id,t.xmin::text ver,t.run_id,t.status,r.status parent
      from selected join upgrade_tasks t on t.router_id=device join upgrade_runs r on r.id=t.run_id
    ), changes as (
      select device,c.id,c.state,c.xmin::text ver from selected join fleet_changes c
        on c.plan->'preview'->'devices' @> jsonb_build_array(jsonb_build_object('id',device))
    ), reviews as (
      select device,r.id,r.state,r.xmin::text ver from selected join change_reviews r
        on r.scope->'ids' @> jsonb_build_array(device)
    ), tickets as (
      select device,w.id,w.state,w.kind,w.xmin::text ver from selected join work_queue w on w.router_id=device
    ), evidence(device,kind,id,ver,example) as (
      select device,'membership',d.id,d.ver||':'||g.xmin::text,g.name from direct d join router_groups g on g.id=d.gid
      union all select device,'groups',g.id,g.xmin::text,g.name from membership m join router_groups g on m.gid=g.id
        where not exists(select 1 from direct d where d.device=m.device and d.gid=m.gid)
      union all select device,'monitor',device,concat_ws(':',m.enabled,m.interval_minutes,m.version),
        case when enabled then 'Enabled' else 'Disabled' end || ' · ' || interval_minutes || ' min'
        from selected join health_monitors m on m.router_id=device
      union all select device,'samples',h.id,null,null from selected join health_samples h on h.router_id=device
      union all select device,'outages',o.id,null,null from selected join device_outages o on o.router_id=device
      union all select device,'uptime',u.id,null,null from selected join device_reachability u on u.router_id=device
      union all select device,'sites',device,s.xmin::text,s.name from selected join device_sites s on s.router_id=device
      union all select device,'links',l.id,l.xmin::text,l.label from selected join device_links l on device in (l.a,l.b)
      union all select device,case when explicit_id then 'jobs' else 'groupJobs' end,id,ver,
        '#'||id||' '||name from job_matches
      union all select device,case when explicit_id then 'schedules' else 'groupSchedules' end,s.id,s.xmin::text,
        '#'||s.id||case when s.enabled then ' (enabled) ' else ' (disabled) ' end||s.name
        from job_matches j join schedules s on s.job_id=j.id
      union all select device,'templates',t.id,t.xmin::text,'#'||t.id from selected join job_templates t
        on t.definition->'targetRouterIds' @> jsonb_build_array(device)
      union all select device,'books',b.id,b.xmin::text,'#'||b.id from selected join runbook_versions b
        on b.definition->'targetRouterIds' @> jsonb_build_array(device)
      union all select device,'alerts',a.id,a.xmin::text,a.name from selected join alert_rules a on device=any(a.router_ids)
      union all select device,'grants',a.user_id,a.xmin::text,null from selected join access_rules a
        on a.grants @> jsonb_build_array(jsonb_build_object('type','device','id',device))
      union all select device,'exceptions',p.id,p.xmin::text,'#'||p.id from selected join compliance_policies p
        on p.definition->'exceptions' @> jsonb_build_array(jsonb_build_object('id',device))
      union all select device,'backups',b.id,b.xmin::text,null from selected join config_backups b on b.router_id=device
      union all select device,'policy',p.id,p.xmin::text,null from selected join policy_checks p on p.router_id=device
      union all select device,'drift',d.id,d.xmin::text,null from selected join drift_results d on d.router_id=device
      union all select device,'tasks',id,ver,'Job #'||job_id from tasks
      union all select device,'upgrades',id,ver,'Run #'||run_id from upgrades
      union all select device,'changes',id,ver,'#'||id||' ('||state||')' from changes
      union all select device,'reviews',id,ver,'#'||id||' ('||state||')' from reviews
      union all select device,'work',id,ver,null from tickets
      union all select device,case state when 'active' then 'active' when 'interrupted' then 'interrupted' else 'waiting' end,
        id,ver,kind||' #'||id||' ('||state||')' from tickets where state<>'completed'
      union all select device,'liveJob',job_id,'job','#'||job_id from (
        select device,job_id from tasks where parent in ('pending','running') or status in ('running','waiting_input')
        union select device,id from job_matches where status in ('pending','running')
      ) running
      union all select device,'liveUpgrade',id,ver,'Run #'||run_id from upgrades
        where parent='running' or status in ('backing_up','upgrading','rebooting','verifying')
      union all select device,'liveChange',id,ver,'#'||id||' ('||state||')' from changes
        where state not in ('completed','failed','cancelled','stopped','expired','rejected','withdrawn','invalidated')
      union all select device,'liveReview',id,ver,'#'||id from reviews where state in ('pending','approved')
    )
    select device, kind, count(*)::int as count,
      coalesce((array_agg(left(example,100) order by id) filter(where example is not null))[1:3],array[]::text[]) examples,
      coalesce(encode(sha256(convert_to(string_agg(id||':'||ver,',' order by id),'UTF8')),'hex'),'') stamp
    from evidence group by device,kind order by device,kind
  `)
  ).rows;
}

export async function removalImpact(tx: Tx, ids: number[], actor: number) {
  const rows = await tx
    .select({
      id: routersTable.id,
      name: sql<string>`left(name, 200)`,
      address: sql<string>`left(ip_address, 255)`,
      version: sql<string>`xmin::text`,
    })
    .from(routersTable)
    .where(inArray(routersTable.id, ids))
    .orderBy(routersTable.id);
  const impact = await related(tx, ids);
  const devices = ids.map((id): DeviceRemovalTarget => {
    const row = rows.find((r) => r.id === id);
    if (!row) return { id, status: "missing", effects: [] };
    const list = impact
      .filter((r) => r.device === id)
      .map(({ kind, count, examples }) => {
        const [effect, label] = effects[kind];
        return { effect, label, count, examples };
      });
    return {
      id,
      name: row.name,
      address: row.address,
      effects: list,
      status: list.some((item) => item.effect === "blocked") ? "blocked" : "ready",
    };
  });
  // The operator approves removing all readings, not a precise sample count.
  // Don't hash the display model: even the first or last reading will change it.
  // Smart membership derived from readings still counts as a target change.
  const material = impact.filter(({ kind }) => !["samples", "uptime", "outages"].includes(kind));
  const revision = createHash("sha256")
    .update(JSON.stringify([actor, ids, rows, material]))
    .digest("hex");
  return PreviewDeviceRemovalResponse.parse({ revision, devices });
}
