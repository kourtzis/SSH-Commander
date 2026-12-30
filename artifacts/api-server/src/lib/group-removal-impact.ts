import { createHash } from "node:crypto";
import { inArray, sql } from "drizzle-orm";
import { routerGroupsTable as groups } from "@workspace/db";
import {
  PreviewGroupRemovalResponse,
  type GroupRemovalEffect,
  type GroupRemovalTarget,
} from "@workspace/api-zod";
import type { Tx } from "./operations/queue.js";
import { limitsKey } from "./operations/queue.js";
import { done } from "./orchestration/plan.js";
import { inventoryFacts, members } from "./smart-groups.js";

type Wording = readonly [GroupRemovalEffect["effect"], string];
// Describes what deletion already does; it is not a cleanup plan. Records that
// name the group keep its ID. Records that name a parent group still resolve,
// but cover fewer devices. Display follows this order.
const effects = {
  memberships: { direct: ["removed", "Direct device memberships"] },
  links: { direct: ["removed", "Parent and child group links"] },
  baseline: {
    direct: ["removed", "Live baseline, retired with the group"],
    parent: ["changed", "Baselines of a parent group"],
  },
  schedules: {
    direct: ["unresolved", "Schedules targeting the group"],
    parent: ["changed", "Schedules targeting a parent group"],
  },
  jobs: {
    direct: ["unresolved", "Jobs targeting the group, including past runs"],
    parent: ["changed", "Jobs targeting a parent group, including past runs"],
  },
  templates: {
    direct: ["unresolved", "Job templates targeting the group"],
    parent: ["changed", "Job templates targeting a parent group"],
  },
  books: {
    direct: ["unresolved", "Runbook versions targeting the group"],
    parent: ["changed", "Runbook versions targeting a parent group"],
  },
  changes: {
    direct: ["unresolved", "Open changes that may stop"],
    parent: ["changed", "Open changes that may stop"],
  },
  reviews: {
    direct: ["unresolved", "Open approvals that may stop matching"],
    parent: ["changed", "Open approvals that may stop matching"],
  },
  grants: {
    direct: ["unresolved", "Accounts with access through the group"],
    parent: ["changed", "Accounts with access through a parent group"],
  },
  alerts: {
    direct: ["unresolved", "Alert rules scoped to the group"],
    parent: ["changed", "Alert rules scoped to a parent group"],
  },
  policies: {
    direct: ["unresolved", "Compliance policies using its baseline"],
    parent: ["changed", "Compliance policies using a parent group’s baseline"],
  },
  limits: {
    direct: ["unresolved", "Concurrency limits on the group"],
    parent: ["changed", "Concurrency limits on a parent group"],
  },
  parents: { direct: ["changed", "Parent groups that lose devices"] },
  driftGroups: { direct: ["changed", "Smart Groups that check drift results"] },
  devices: { direct: ["retained", "Devices, including those in child groups"] },
  children: { direct: ["retained", "Child groups"] },
  revisions: { direct: ["retained", "Baseline revisions"] },
  results: { direct: ["retained", "Drift results, kept in baseline history"] },
  checks: { direct: ["retained", "Compliance results"] },
} as const satisfies Record<string, { direct: Wording; parent?: Wording }>;
type Kind = keyof typeof effects;
const kinds = Object.keys(effects) as Kind[];

type Impact = {
  gid: number | null; // null: distinct records across the whole selection
  kind: Kind;
  direct: boolean;
  count: number;
  examples: string[];
  stamp: string;
};

// Resolve Smart Groups with the job launcher's own rules, but only those
// inside the selection or one of its parents. Fail closed, never truncate.
async function smartMembers(tx: Tx, ids: number[]) {
  const { rows } = await tx.execute<{ id: number; rules: unknown }>(sql`
    with recursive up(gid) as (
      select id from router_groups where ${inArray(groups.id, ids)}
      union select l.parent_group_id from up join group_subgroups l on l.child_group_id=up.gid
    ), down(gid) as (
      select gid from up union select l.child_group_id from down join group_subgroups l on l.parent_group_id=down.gid
    )
    select g.id, g.smart_rules rules from down join router_groups g on g.id=down.gid
      where g.smart_rules is not null limit 1001
  `);
  if (rows.length > 1000) throw new Error("Smart group limit");
  if (!rows.length) return [];
  const facts = await inventoryFacts(tx);
  const now = Date.now();
  const pairs = rows.flatMap(({ id, rules }) => members(rules, facts, now).map((d) => ({ gid: id, device: d.id })));
  if (pairs.length > 200000) throw new Error("Smart group member limit");
  return pairs;
}

// One set-based projection for the whole selection. Each recursive UNION
// deduplicates overlapping paths and ends even on a legacy cycle.
//   reach / kept: what each group contains now / once the selection is gone.
//   touched: the group itself, plus every parent that loses one of its devices
//   and has no other path to it.
async function related(tx: Tx, ids: number[]) {
  const smart = JSON.stringify(await smartMembers(tx, ids));
  return (
    await tx.execute<Impact>(sql`
    with recursive selected(gid) as (
      select id from router_groups where ${inArray(groups.id, ids)}
    ), members(gid,device) as (
      select group_id,router_id from group_routers
      union select gid,device from jsonb_to_recordset(${smart}::jsonb) s(gid int,device int)
    ), up(gid) as (
      select gid from selected
      union select l.parent_group_id from up join group_subgroups l on l.child_group_id=up.gid
    ), reach(root,gid) as (
      select gid,gid from up
      union select r.root,l.child_group_id from reach r join group_subgroups l on l.parent_group_id=r.gid
    ), kept(root,gid) as (
      select gid,gid from up where gid not in (select gid from selected)
      union select k.root,l.child_group_id from kept k join group_subgroups l on l.parent_group_id=k.gid
        where l.child_group_id not in (select gid from selected)
    ), before(root,device) as (
      select distinct root,device from reach join members using(gid)
    ), lost(root,device) as (
      select root,device from before where root not in (select gid from selected)
      except select root,device from kept join members using(gid)
    ), touched(gid,target,direct) as (
      select gid,gid,true from selected
      union all select distinct s.gid,l.root,false from selected s
        join before b on b.root=s.gid join lost l on l.device=b.device
        join reach r on r.root=l.root and r.gid=s.gid
    ), live as (
      select t.gid,t.direct,c.id,c.name,c.revision from touched t join golden_configs c on c.group_id=t.target
    ), linked as (
      select l.gid,l.direct,p.id,p.revision,p.definition->>'name' as name from live l
        join compliance_policies p on (p.definition->>'goldenId')::int=l.id where p.retired_at is null
    ), job_matches as (
      select t.gid,t.direct,j.id,j.name,
        md5(concat_ws(':',j.name,j.target_group_ids::text,j.target_router_ids::text)) ver
      from batch_jobs j cross join lateral json_array_elements_text(j.target_group_ids) x(id)
        join touched t on t.target::text=x.id
    ), matches(gid,kind,id,direct,ver,example) as (
      select gid,'memberships',m.id,true,null,r.name from selected
        join group_routers m on m.group_id=gid join routers r on r.id=m.router_id
      union all select s.gid,'links',l.id,true,null,
        case when l.parent_group_id=s.gid then 'Child: ' else 'Parent: ' end||o.name
        from selected s join group_subgroups l on s.gid in (l.parent_group_id,l.child_group_id)
        join router_groups o on o.id=case when l.parent_group_id=s.gid then l.child_group_id else l.parent_group_id end
      union all select gid,'baseline',id,direct,concat_ws(':',revision,name),name||' · revision '||revision from live
      union all select gid,'policies',id,direct,revision::text,'#'||id||' '||name from linked
      union all select gid,'jobs',id,direct,ver,'#'||id||' '||name from job_matches
      union all select j.gid,'schedules',s.id,j.direct,concat_ws(':',s.name,s.enabled,s.job_id),
        '#'||s.id||case when s.enabled then ' (enabled) ' else ' (disabled) ' end||s.name
        from job_matches j join schedules s on s.job_id=j.id
      union all select t.gid,'templates',j.id,t.direct,j.revision::text,'#'||j.id||' '||(j.definition->>'name')
        from touched t join job_templates j on j.definition->'targetGroupIds' @> to_jsonb(t.target)
        where j.retired_at is null
      union all select t.gid,'books',b.id,t.direct,null,'#'||b.id||' '||(b.definition->>'title')||' v'||b.revision
        from touched t join runbook_versions b
          on b.definition->'configuration'->'targetGroupIds' @> to_jsonb(t.target)
      union all select t.gid,'changes',c.id,t.direct,c.state,'#'||c.id||' ('||c.state||')'
        from touched t join job_templates j on j.definition->'targetGroupIds' @> to_jsonb(t.target)
        join fleet_changes c on c.plan->'definition'->'templateId'=to_jsonb(j.id)
        where c.state not in (${sql.join(done.map((state) => sql`${state}`), sql`,`)})
      union all select t.gid,'reviews',r.id,t.direct,r.state,'#'||r.id||' ('||r.state||')'
        from touched t join change_reviews r on r.state in ('pending','approved')
        left join batch_jobs j on j.id=r.job_id
        where j.target_group_ids::jsonb @> to_jsonb(t.target)
          or r.scope->'firmware'->'groups' @> to_jsonb(t.target)
      union all select t.gid,'grants',a.user_id,t.direct,md5(a.grants::text),u.username
        from touched t join access_rules a on a.grants @> jsonb_build_array(jsonb_build_object('type','group','id',t.target))
        join users u on u.id=a.user_id
      union all select t.gid,'alerts',a.id,t.direct,concat_ws(':',a.name,a.enabled,a.group_ids::text),a.name
        from touched t join alert_rules a on t.target=any(a.group_ids)
      union all select t.gid,'limits',t.target,t.direct,x.item->>'limit',g.name||' · limit '||(x.item->>'limit')
        from app_settings s cross join lateral jsonb_array_elements(s.value->'groups') x(item)
        join touched t on to_jsonb(t.target)=x.item->'id' join router_groups g on g.id=t.target
        where s.key=${limitsKey}
      union all select t.gid,'parents',g.id,true,null,g.name
        from touched t join router_groups g on g.id=t.target where not t.direct
      union all select l.gid,'driftGroups',g.id,true,null,g.name
        from live l join router_groups g on g.smart_rules->'rules' @> '[{"field":"drift"}]'
        where l.direct and g.id not in (select gid from selected)
          and exists(select 1 from drift_results d where d.golden_config_id=l.id)
      union all select b.root,'devices',b.device,true,null,r.name
        from before b join selected s on s.gid=b.root join routers r on r.id=b.device
      union all select s.gid,'children',c.id,true,(c.parent_id=s.gid)::text,
        c.name||case when c.parent_id=s.gid then ' (moves to top level)' else ' (stays in place)' end
        from selected s join router_groups c on c.parent_id=s.gid
          or c.id in (select child_group_id from group_subgroups where parent_group_id=s.gid)
        where c.id not in (select gid from selected)
      union all select l.gid,'revisions',v.id,true,null,null
        from live l join golden_revisions v on v.baseline_id=l.id where l.direct
      union all select l.gid,'revisions',-l.id,true,null,null from live l
        where l.direct and not exists(select 1 from golden_revisions v where v.baseline_id=l.id and v.revision=l.revision)
      union all select l.gid,'results',d.id,true,null,null
        from live l join drift_results d on d.golden_config_id=l.id where l.direct
      union all select l.gid,'results',-e.id,true,null,null
        from live l join drift_evidence e on e.baseline_id=l.id where l.direct
    ), evidence as (
      -- A record naming both the group and its parent stops resolving in part.
      select gid,kind,id,bool_or(direct) direct,min(ver) ver,min(example) example from matches group by gid,kind,id
    ), checks as (
      -- Never expand this table into evidence. Policies are checked hourly.
      select l.gid,count(*)::int as count from linked l join policy_checks c on c.policy_id=l.id where l.direct group by l.gid
    )
    select gid,kind,direct,count(*)::int as count,
      coalesce((array_agg(left(example,100) order by id) filter(where example is not null))[1:3],array[]::text[]) examples,
      encode(sha256(convert_to(string_agg(id||':'||coalesce(ver,''),',' order by id),'UTF8')),'hex') stamp
      from evidence group by gid,kind,direct
    union all select null,kind,direct,count(*)::int,array[]::text[],''
      from (select kind,id,bool_or(direct) direct from evidence group by kind,id) d group by kind,direct
    union all select gid,'checks',true,count,array[]::text[],'' from checks
    union all select null,'checks',true,sum(count)::int,array[]::text[],'' from checks having count(*)>0
  `)
  ).rows;
}

const describe = (rows: Impact[]) =>
  kinds.flatMap((kind) =>
    rows
      .filter((row) => row.kind === kind)
      .sort((a, b) => +b.direct - +a.direct)
      .map((row): GroupRemovalEffect => {
        const wording: { direct: Wording; parent?: Wording } = effects[kind];
        const [effect, label] = (!row.direct && wording.parent) || wording.direct;
        return { effect, label, count: row.count, examples: row.examples };
      }),
  );

// Each group's revision covers the reviewer, the exact selection, the group's
// own settings and every related record except results that keep arriving from
// routine drift and policy checks. Those only add to retained history.
export async function groupRemovalImpact(tx: Tx, ids: number[], actor: number) {
  const rows = await tx
    .select({
      id: groups.id,
      name: groups.name,
      description: groups.description,
      parentId: groups.parentId,
      smartRules: groups.smartRules,
    })
    .from(groups)
    .where(inArray(groups.id, ids));
  const impact = await related(tx, ids);
  const selection = [...ids].sort((a, b) => a - b);
  return PreviewGroupRemovalResponse.parse({
    groups: ids.map((id): GroupRemovalTarget => {
      const row = rows.find((r) => r.id === id);
      if (!row) return { id, status: "missing", effects: [] };
      const own = impact.filter((r) => r.gid === id);
      const material = own
        .filter((r) => r.kind !== "results" && r.kind !== "checks")
        .map((r) => [r.kind, r.direct, r.count, r.stamp])
        .sort((a, b) => (String(a) < String(b) ? -1 : 1));
      return {
        id,
        name: row.name.slice(0, 200),
        smart: row.smartRules !== null,
        status: "ready",
        revision: createHash("sha256")
          .update(JSON.stringify([actor, selection, row, material]))
          .digest("hex"),
        effects: describe(own),
      };
    }),
    totals: describe(impact.filter((r) => r.gid === null)),
  });
}
