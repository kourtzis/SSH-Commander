// Only successful, superseded output from plain jobs is eligible. Never
// discard review, retry, rollout, backup, policy, active or uncertain evidence.
import { createHash } from "node:crypto";
import { sql, eq } from "drizzle-orm";
import { z } from "zod/v4";
import { db, appSettingsTable as settings, auditLogTable as audit, type User } from "@workspace/db";
import { PolicyError } from "../rollout-policy.js";
import type { Tx } from "./queue.js";
import { getSetting } from "../app-settings.js";
export const policy = z.strictObject({
  archiveDays: z.number().int().min(7).max(3650),
  purgeDays: z.number().int().min(30).max(3650),
  purge: z.boolean(),
  automatic: z.boolean(),
});
type Policy = z.infer<typeof policy>;
const key = "output_retention";
export const getPolicy = () =>
  getSetting<Policy>(key, { archiveDays: 90, purgeDays: 365, purge: false, automatic: false });
const eligible = sql`t.status='success' and j.status='completed' and j.failed_tasks=0 and j.rollout is null
 and not exists(select 1 from change_reviews where job_id=j.id)
 and not exists(select 1 from job_retry_targets where source_job_id=j.id or retry_job_id=j.id)
 and not exists(select 1 from work_queue where kind='job' and run_key=j.id::text and state<>'completed')
 and exists(select 1 from job_tasks later where later.router_id=t.router_id and later.status='success' and later.completed_at>t.completed_at)`;
async function candidates(tx: Tx, p: Policy) {
  const move = await tx.execute<{ id: number }>(
    sql`select t.id from job_tasks t join batch_jobs j on j.id=t.job_id where ${eligible} and (t.output is not null or t.connection_log is not null) and t.completed_at<now()-make_interval(days=>${p.archiveDays}) order by t.id limit 500 for update of t`,
  );
  const expire = p.purge
    ? await tx.execute<{ id: number }>(
        sql`select t.id from output_archive a join job_tasks t on t.id=a.task_id join batch_jobs j on j.id=t.job_id where ${eligible} and a.archived_at<now()-make_interval(days=>${p.purgeDays}) order by a.archived_at,t.id limit 500 for update of a`,
      )
    : { rows: [] };
  const ids = move.rows.map((x) => x.id),
    remove = expire.rows.map((x) => x.id);
  return {
    ids,
    remove,
    preview: {
      archive: ids.length,
      purge: remove.length,
      revision: createHash("sha256")
        .update(JSON.stringify([p, ids, remove]))
        .digest("hex"),
    },
  };
}
export async function retention(p: Policy, user?: User, revision?: string, confirm?: string) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(51740026)`);
    if (!user) {
      const [saved] = await tx.select().from(settings).where(eq(settings.key, key));
      if (!saved) return;
      p = policy.parse(saved.value);
      if (!p.automatic) return;
      const [last] = await tx.select().from(settings).where(eq(settings.key, "output_sweep"));
      if (last?.value.date === new Date().toISOString().slice(0, 10)) return;
    }
    const { ids, remove, preview } = await candidates(tx, p);
    if (user && !revision) return preview;
    if (user && (revision !== preview.revision || confirm !== (p.purge ? "DELETE" : "ARCHIVE")))
      throw new PolicyError("Confirm the latest preview before applying.");
    if (remove.length)
      await tx.execute(
        sql`delete from output_archive where task_id in (select value::int from jsonb_array_elements_text(${JSON.stringify(remove)}::jsonb))`,
      );
    if (ids.length)
      await tx.execute(
        sql`with moved as (insert into output_archive(task_id,job_id,output,connection_log) select id,job_id,output,connection_log from job_tasks where id in (select value::int from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)) returning task_id) update job_tasks set output=null,connection_log=null where id in (select task_id from moved)`,
      );
    const value = user ? p : { date: new Date().toISOString().slice(0, 10) };
    await tx
      .insert(settings)
      .values({ key: user ? key : "output_sweep", value })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
    await tx.insert(audit).values({
      userId: user?.id,
      username: user?.username ?? "system",
      action: "work.retention",
      resourceType: "output",
      details: { ...p, archived: ids.length, deleted: remove.length },
    });
    return preview;
  });
}
export async function restore(id: number, user: User) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(51740026)`);
    const rows = await tx.execute(
      sql`with restored as (update job_tasks t set output=a.output,connection_log=a.connection_log from output_archive a where a.task_id=t.id and t.id=${id} and t.output is null and t.connection_log is null returning t.id) delete from output_archive where task_id in (select id from restored) returning task_id`,
    );
    if (!rows.rows.length) throw new PolicyError("Archived output unavailable");
    await tx.insert(audit).values({
      userId: user.id,
      username: user.username,
      action: "work.restore",
      resourceType: "task",
      resourceId: String(id),
    });
  });
}
