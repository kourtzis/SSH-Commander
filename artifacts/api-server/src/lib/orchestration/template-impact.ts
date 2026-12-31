import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db, jobTemplatesTable as templates, runbooks } from "@workspace/db";
import type { TemplateImpact } from "@workspace/api-zod";
import { PolicyError } from "../rollout-policy.js";

const pageSize = 10;
// Select only the title and template reference from the saved definition. The
// commands, bindings, targets and template copy never leave the database.
const d = runbooks.definition;
// Older or hand-imported rows may not hold a usable revision. Preview rejects
// those already, so report them apart instead of guessing what they used.
const recorded = sql<number | null>`case when jsonb_typeof(${d}->'revision')='number'
  and (${d}->>'revision') ~ '^[1-9][0-9]{0,8}$' then (${d}->>'revision')::int end`;
const title = sql<string | null>`case when jsonb_typeof(${d}->'title')='string'
  then nullif(left(btrim(${d}->>'title'),120),'') end`;
// Name the outer table explicitly: a bare column would bind to "newer".
const latest = sql<boolean>`not exists (select 1 from runbook_versions newer
  where newer.series=runbook_versions.series and newer.revision>runbook_versions.revision)`;

// Even administrators only see their own templates and runbooks. Counts and
// rows share one snapshot, pinned to the revision the caller is looking at.
export async function templateImpact(
  owner: number,
  templateId: number,
  revision: number,
  requested = 1,
): Promise<TemplateImpact> {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout='4s'`);
      const [source] = await tx
        .select({ revision: templates.revision })
        .from(templates)
        .where(
          and(eq(templates.id, templateId), eq(templates.createdBy, owner), isNull(templates.retiredAt)),
        );
      if (!source) throw new PolicyError("Template unavailable.", 404);
      if (source.revision !== revision)
        throw new PolicyError("Template changed. Reload to see its latest revision.");
      const linked = and(eq(runbooks.owner, owner), sql`${d}->'templateId'=to_jsonb(${templateId}::int)`);
      const [{ total, affected, unknown }] = await tx
        .select({
          total: sql<number>`count(*)::int`,
          affected: sql<number>`(count(*) filter (where ${recorded}=${revision}))::int`,
          unknown: sql<number>`(count(*) filter (where ${recorded} is null))::int`,
        })
        .from(runbooks)
        .where(linked);
      const pages = Math.max(1, Math.ceil(total / pageSize)),
        page = Math.min(requested, pages);
      const rows = await tx
        .select({ id: runbooks.id, version: runbooks.revision, title, latest, templateRevision: recorded })
        .from(runbooks)
        .where(linked)
        .orderBy(
          sql`case when ${recorded}=${revision} then 0 when ${recorded} is null then 2 else 1 end`,
          desc(runbooks.id),
        )
        .limit(pageSize)
        .offset((page - 1) * pageSize);
      return {
        templateId,
        revision,
        affected,
        unknown,
        outdated: total - affected - unknown,
        page,
        pages,
        items: rows.map((row) => ({
          id: row.id,
          version: row.version,
          latest: row.latest,
          title: row.title ?? undefined,
          templateRevision: row.templateRevision ?? undefined,
          state:
            row.templateRevision === null
              ? "unknown"
              : row.templateRevision === revision
                ? "affected"
                : "outdated",
        })),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
