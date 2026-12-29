import { z } from "zod/v4";
import { isIP as requireAddress } from "node:net";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  runbooks,
  changes,
  jobTemplatesTable as templates,
  routersTable,
  routerGroupsTable,
  jobTasksTable,
} from "@workspace/db";
import type {
  BookVersion,
  BookDraft,
  JobBlueprint,
  ChangePreviewInput,
  Proposal,
  SaveRunbookInput,
  ProposedDevice,
  WindowOverlap,
} from "@workspace/api-zod";
import { access, actor, positive, denied } from "../governance/access.js";
import { results } from "../governance/compliance.js";
import { batchSizes, compile, windowOpen, planningEnd, PolicyError } from "../rollout-policy.js";
import { fingerprint, type Tx } from "../operations/queue.js";
import { resolveRouterIds } from "../resolve-routers.js";
import { health, signal } from "./inventory.js";
import { baseline, checkDefinition, directives, sensitive } from "./config.js";
export type Change = typeof changes.$inferSelect;
// The ordinal advances only on an operator retry. A crash or repeated
// scheduler tick cannot open a second capture for the same attempt.
export function captureKey(c: Change) {
  const attempt = (c.history as { label: string }[]).filter((e) => e.label === "retry").length;
  return `change:${c.id}:${c.state}:${attempt}`;
}
export type Stored = {
  definition: BookDraft;
  version: number;
  preview: Proposal;
  values: Record<string, string>;
  seal: string;
  endpoints: string[];
};
export const done = [
  "completed",
  "failed",
  "cancelled",
  "stopped",
  "expired",
  "rejected",
  "withdrawn",
  "invalidated",
];
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const invalid = () =>
  new PolicyError(
    "The template, inventory, baseline, policy or authorization changed. Preview a new request.",
  );
export function checkId(id: unknown) {
  if (!positive.safeParse(id).success) throw new PolicyError("Invalid record number.", 400);
  return id as number;
}
export function version(b: typeof runbooks.$inferSelect): BookVersion {
  const { configuration, ...definition } = b.definition as BookDraft & { configuration?: JobBlueprint };
  return {
    id: b.id,
    version: b.revision,
    series: b.series,
    createdAt: b.createdAt.toISOString(),
    definition,
    configuration,
  };
}
async function template(owner: number, b: BookDraft) {
  const [row] = await db
    .select()
    .from(templates)
    .where(and(eq(templates.id, checkId(b.templateId)), eq(templates.createdBy, owner)));
  if (!row || row.retiredAt || row.revision !== b.revision) throw invalid();
  const t = row.definition as JobBlueprint;
  checkDefinition(b, t);
  return t;
}
export async function save(owner: number, x: SaveRunbookInput) {
  const configuration = await template(owner, x.definition);
  return db.transaction(async (tx) => {
    let series = randomUUID() as string,
      revision = 1;
    if (x.baseId !== undefined) {
      const [base] = await tx
        .select()
        .from(runbooks)
        .where(and(eq(runbooks.id, checkId(x.baseId)), eq(runbooks.owner, owner)))
        .for("update");
      if (!base) throw denied();
      series = base.series;
      revision = base.revision + 1;
    }
    const [b] = await tx
      .insert(runbooks)
      .values({ owner, series, revision, definition: { ...x.definition, configuration } })
      .onConflictDoNothing()
      .returning();
    if (!b) throw new PolicyError("A newer revision exists. Open it or duplicate this version.");
    return version(b);
  });
}
// Read only bounded exports and never materialize raw backup contents in a
// proposal. Health is a saved observation, not an active inventory probe.
export async function facts(ids: number[], age: number, owner: number) {
  const a = await access(await actor(owner));
  if (a.grants || !a.permits("run", ids)) throw denied();
  const checks = await results(a);
  const out = new Map<
    number,
    { health: string; policy: string; site: string; backup?: number; content: string | null }
  >();
  for (let i = 0; i < ids.length; i += 12) {
    const { rows } = await db.execute<{
      id: number;
      site: string;
      ok: boolean | null;
      at: string | null;
      backup: number | null;
      content: string | null;
    }>(
      sql`select r.id,coalesce(s.name,'') site,h.last_reachable ok,h.last_checked_at at,b.id backup,b.content from routers r left join device_sites s on s.router_id=r.id ${signal} left join lateral (select id,case when octet_length(content)<=262144 then content end content from config_backups where router_id=r.id and router_ip=r.ip_address and status='success' order by created_at desc,id desc limit 1) b on true where ${inArray(sql`r.id`, ids.slice(i, i + 12))}`,
    );
    for (const r of rows) {
      const statuses = checks.filter((x) => x.routerId === r.id).map((x) => x.status);
      out.set(r.id, {
        site: r.site,
        health: health(r.ok, r.at, age),
        policy: statuses.includes("noncompliant")
          ? "noncompliant"
          : statuses.includes("unknown")
            ? "unknown"
            : statuses.length
              ? "passed"
              : "unchecked",
        backup: r.backup ?? undefined,
        content: r.content,
      });
    }
  }
  return out;
}
export async function render(owner: number, x: ChangePreviewInput) {
  const [book] = await db
    .select()
    .from(runbooks)
    .where(and(eq(runbooks.id, checkId(x.bookId)), eq(runbooks.owner, owner)));
  if (!book) throw denied();
  const b = version(book).definition,
    d = await template(owner, b);
  const requested = b.bindings.filter((v) => v.source === "input").map((v) => v.name);
  if (
    Object.entries(x.values).some(
      ([key, v]) => !requested.includes(key) || v.length > 100 || sensitive.test(v),
    )
  )
    throw new PolicyError("Only declared, non-sensitive operator inputs are accepted.", 400);
  const ids = await resolveRouterIds(d.targetRouterIds, d.targetGroupIds);
  if (!ids.length || ids.length > 100) throw new PolicyError("Choose 1–100 managed devices for a change.");
  const groups = await db
    .select({ id: routerGroupsTable.id })
    .from(routerGroupsTable)
    .where(inArray(routerGroupsTable.id, d.targetGroupIds));
  if (groups.length !== new Set(d.targetGroupIds).size) throw invalid();
  if (x.sourceId !== undefined) {
    const [prior] = await db
      .select()
      .from(changes)
      .where(and(eq(changes.id, checkId(x.sourceId)), eq(changes.owner, owner)));
    if (!prior || !prior.jobId || !done.includes(prior.state))
      throw new PolicyError("Recovery needs a closed change with a job.");
    const allowed = (prior.plan as Stored).preview.devices.map((r) => r.id);
    if (ids.some((id) => !allowed.includes(id)))
      throw new PolicyError("Recovery targets must be a subset of the original change.");
  }
  const devices = await db.select().from(routersTable).where(inArray(routersTable.id, ids));
  if (devices.length !== ids.length) throw invalid();
  const rows = ids.map((id) => devices.find((r) => r.id === id)!);
  const observations = await facts(ids, b.age, owner);
  const batches = batchSizes(ids.length, d.settings).flatMap((n, i) => Array<number>(n).fill(i + 1));
  const missing = new Set<string>(),
    warnings = new Set<string>([
      "Configuration writes may interrupt service. Review each device. Backups are not automatic rollback.",
    ]);
  const proposed: ProposedDevice[] = rows.map((r, i) => {
    const f = observations.get(r.id);
    if (!f) throw invalid();
    const inventory = {
      id: String(r.id),
      name: r.name,
      address: r.ipAddress,
      site: f.site,
      model: r.model ?? "",
    };
    const vars = Object.fromEntries(
      b.bindings.map(({ source, name }) => [
        name,
        source === "input" ? (x.values[name] ?? "") : inventory[source],
      ]),
    );
    let after = "";
    try {
      after = compile(d, vars)
        .trim()
        .split("\n")
        .map((s) => s.trim())
        .join("\n");
      if (sensitive.test(after)) throw new PolicyError("Protected value not allowed.", 400);
      for (const { prefix, value } of directives(after)) {
        if (prefix.endsWith("servers=") && !requireAddress(value))
          throw new PolicyError("Use an IP address for DNS.", 400);
        if (prefix.endsWith("enabled=") && !["yes", "no", "true", "false"].includes(value))
          throw new PolicyError("Use a boolean for NTP.", 400);
        if (prefix.endsWith(" name=") && !/^[\w.-]{1,63}$/.test(value))
          throw new PolicyError("Provide a simple host name.", 400);
        if (!/mikrotik|routeros/i.test(r.vendor ?? ""))
          throw new PolicyError("Device vendor missing or incompatible with template.", 400);
      }
    } catch (err) {
      if (!(err instanceof PolicyError)) throw err;
      missing.add(`#${r.id}: ${err.message}`);
      after = "";
    }
    const before = after ? baseline(after, f.content) : "Not available";
    if (before.includes("[not observed]"))
      warnings.add("Some current settings are absent from saved backups. Unknown values are never inferred.");
    if (f.policy !== "passed") warnings.add("Not all devices have passing compliance evidence.");
    if (f.health !== "reachable") warnings.add("Some devices lack a recent reachable observation.");
    return {
      id: r.id,
      name: r.name,
      address: r.ipAddress,
      site: f.site,
      before,
      after,
      backup: f.backup,
      health: f.health,
      policy: f.policy,
      batch: batches[i],
    };
  });
  const endpoints = rows.map(fingerprint),
    seal = hash([
      owner,
      book.id,
      x.sourceId,
      d,
      endpoints,
      proposed.map((r) => [r.id, r.site, r.after, r.batch]),
    ]);
  const signature = hash([seal, proposed.map((r) => [r.before, r.backup, r.health, r.policy])]);
  const preview: Proposal = {
    devices: proposed,
    steps: b.steps,
    warnings: [...warnings],
    missing: [...missing],
    fingerprint: signature,
    windowOpen: windowOpen(d.settings.window),
    settings: d.settings,
    templateName: d.name,
    revision: b.revision,
    bookId: book.id,
  };
  return {
    data: {
      preview,
      seal,
      endpoints,
      definition: b,
      version: book.revision,
      values: x.values,
    } satisfies Stored,
    template: d,
  };
}

export const failedCheck = (s: Stored) =>
  s.preview.devices.some(
    (r) =>
      (s.definition.steps.includes("health") && r.health !== "reachable") ||
      (s.definition.checkPolicy && r.policy !== "passed"),
  );
export async function recheck(c: Change) {
  const prev = c.plan as Stored;
  const plan = await render(c.owner, {
    bookId: c.bookId,
    values: prev.values,
    sourceId: c.sourceId ?? undefined,
  });
  if (plan.data.seal !== prev.seal || plan.data.preview.missing.length) throw invalid();
  return plan;
}
// Bind the approval to its immutable book and all rendered commands. Repeat
// membership, permission and evidence checks at approval, release and send.
export async function assertCurrent(tx: Tx | typeof db, changeId: number, jobId: number, dispatch = false) {
  const [c] = await tx.select().from(changes).where(eq(changes.id, changeId));
  if (!c || c.jobId !== jobId || (!dispatch && c.paused) || c.state !== (dispatch ? "running" : "review"))
    throw invalid();
  const { data } = await recheck(c),
    original = c.plan as Stored;
  if (!dispatch && (failedCheck(data) || data.preview.fingerprint !== original.preview.fingerprint))
    throw invalid();
  const tasks = await tx
    .select({
      id: jobTasksTable.routerId,
      script: jobTasksTable.resolvedScript,
      status: jobTasksTable.status,
    })
    .from(jobTasksTable)
    .where(eq(jobTasksTable.jobId, jobId))
    .orderBy(jobTasksTable.id);
  if (
    tasks.length !== data.preview.devices.length ||
    tasks.some((t, i) => data.preview.devices[i].id !== t.id || data.preview.devices[i].after !== t.script)
  )
    throw invalid();
  // A completed canary can legitimately have new backups, health and
  // policy evidence. Keep scope, endpoints and scripts pinned for all,
  // but compare the mutable baseline only for devices still to be sent.
  if (dispatch)
    for (const [i, task] of tasks.entries()) {
      if (["success", "failed", "skipped", "needs_attention"].includes(task.status)) continue;
      const before = original.preview.devices[i],
        now = data.preview.devices[i];
      if (
        before.backup !== now.backup ||
        before.before !== now.before ||
        before.policy !== now.policy ||
        before.health !== now.health
      )
        throw invalid();
    }
  return original;
}

export function requestedStart(input?: string) {
  if (input === undefined) return new Date();
  if (
    !z.iso.datetime({ offset: true }).safeParse(input).success ||
    !Number.isFinite(Date.parse(input)) ||
    Date.parse(input) <= Date.now()
  )
    throw new PolicyError("Choose a future start with a valid time zone offset.", 400);
  return new Date(input);
}
// This is an advisory projection. Keep it out of Stored, the approval digest,
// and worker state. Never count, hash or send another operator's records.
export async function forecast(owner: number, plan: Proposal, start: Date, scheduled: boolean) {
  const a = await access(await actor(owner));
  const ids = plan.devices.map((r) => r.id);
  if (a.grants || !a.permits("run", ids)) throw denied();
  const end = planningEnd(start, plan.settings.window);
  const overlaps: WindowOverlap[] = [];
  if (+end === +start) return { windowOpen: false, overlaps };
  // Only the selected projection is fetched, including on a busy calendar.
  // Existing requests keep their reviewed device snapshots; new proposals
  // get freshly resolved direct targets and nested Smart Groups from render.
  const { rows } = await db.execute<{
    id: number;
    title: string;
    due: string;
    paused: boolean;
    window: Proposal["settings"]["window"];
    shared: number[];
  }>(sql`
 select c.id,c.due,c.paused,c.plan->'definition'->>'title' as title,
 c.plan->'preview'->'settings'->'window' as "window",m.shared
 from fleet_changes c cross join lateral (
   select array_agg((dev->>'id')::int order by (dev->>'id')::int) as shared
   from jsonb_array_elements(c.plan->'preview'->'devices') dev
   where ${inArray(sql`(dev->>'id')::int`, ids)}
 ) m where c.state='scheduled' and m.shared is not null
 and ${a.user.role === "admin" ? sql`true` : eq(sql`c.owner`, owner)}
 and c.due >= ${new Date(+start - 26 * 3600000).toISOString()}::timestamptz
 and c.due < ${end.toISOString()}::timestamptz
 order by c.due desc,c.id desc limit 101`);
  const more = rows.length > 100;
  for (const row of rows.slice(0, 100)) {
    const from = new Date(row.due),
      until = planningEnd(from, row.window);
    if (+until <= +start || +until <= +from) continue;
    overlaps.push({
      id: row.id,
      title: row.title,
      due: from.toISOString(),
      end: until.toISOString(),
      deviceIds: row.shared,
      paused: row.paused,
      estimated: !row.window,
    });
  }
  overlaps.reverse();
  return {
    windowOpen: true,
    overlaps,
    overlapMore: more,
    plannedEnd: end.toISOString(),
    overlapToken: hash([owner, scheduled ? start.toISOString() : "now", plan.fingerprint, overlaps, more]),
  };
}
export async function previewChange(owner: number, x: ChangePreviewInput) {
  const start = requestedStart(x.due);
  const {
    data: { preview },
  } = await render(owner, x);
  return { ...preview, ...(await forecast(owner, preview, start, x.due !== undefined)) };
}
