import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, jobTemplatesTable as templates, runbooks } from "@workspace/db";
import type { RunbookComparison, RunbookSide } from "@workspace/api-zod";
import { PolicyError } from "../rollout-policy.js";
import { differences } from "./compare.js";

// Keep scripts and validation text out of the comparison read entirely.
// The presence of an output check is useful; its literal text is not.
const d = runbooks.definition;
const c = sql`${d}->'configuration'`;
const s = sql`${c}->'settings'`;
const projection = sql<{ templateId: unknown; revision: unknown; configuration: unknown }>`
  jsonb_build_object(
    'templateId', ${d}->'templateId', 'revision', ${d}->'revision',
    'bindings', ${d}->'bindings', 'steps', ${d}->'steps', 'age', ${d}->'age',
    'checkPolicy', ${d}->'checkPolicy', 'verifyBackup', ${d}->'verifyBackup','failure', ${d}->'failure',
    'configuration', case when jsonb_typeof(${c})='object' then jsonb_build_object(
      'inputs', ${c}->'inputs', 'targetRouterIds', ${c}->'targetRouterIds', 'targetGroupIds', ${c}->'targetGroupIds',
      'autoConfirm', ${c}->'autoConfirm', 'timeoutSeconds', ${c}->'timeoutSeconds',
      'retryCount', ${c}->'retryCount', 'retryBackoffSeconds', ${c}->'retryBackoffSeconds',
      'settings', case when jsonb_typeof(${s})='object' then jsonb_build_object(
        'strategy', ${s}->'strategy', 'canary', ${s}->'canary', 'batchSize', ${s}->'batchSize',
        'delaySeconds', ${s}->'delaySeconds', 'stopAt', ${s}->'stopAt', 'requireContinue', ${s}->'requireContinue',
        'preBackup', ${s}->'preBackup', 'notify', ${s}->'notify', 'window', ${s}->'window',
        'hasMatch', case when jsonb_typeof(${s}->'validateContains')='string' then (${s}->>'validateContains')<>'' end
      ) end
    ) end
  )`;

export async function compareSaved(owner: number, from: number, to: number): Promise<RunbookComparison> {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout='4s'`);
      // Even administrators only see their own runbook library. Compare in
      // request order, not query order. Equal selections need only one row.
      const rows = await tx
        .select({
          id: runbooks.id,
          series: runbooks.series,
          version: runbooks.revision,
          definition: projection,
        })
        .from(runbooks)
        .where(and(eq(runbooks.owner, owner), inArray(runbooks.id, [from, to])));
      const left = rows.find((r) => r.id === from),
        right = rows.find((r) => r.id === to);
      if (!left || !right || left.series !== right.series)
        throw new PolicyError("Choose two available versions of the same runbook.", 404);
      const ids = rows
        .map((r) => r.definition.templateId)
        .filter(
          (id): id is number => typeof id === "number" && Number.isInteger(id) && id > 0 && id <= 2147483647,
        );
      // Only read source availability. Never fill gaps with current settings
      // or expand groups against live inventory.
      const sources = ids.length
        ? await tx
            .select({ id: templates.id, revision: templates.revision })
            .from(templates)
            .where(
              and(eq(templates.createdBy, owner), inArray(templates.id, ids), isNull(templates.retiredAt)),
            )
        : [];
      function side(row: (typeof rows)[number]): RunbookSide {
        const source = sources.find((t) => t.id === row.definition.templateId);
        return {
          id: row.id,
          version: row.version,
          snapshot: !!row.definition.configuration,
          source: !source
            ? "unavailable"
            : source.revision === row.definition.revision
              ? "current"
              : "changed",
        };
      }
      return { from: side(left), to: side(right), rows: differences(left.definition, right.definition) };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
