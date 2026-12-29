import { createHash } from "node:crypto";
import { auditLogTable as events, usersTable, db } from "@workspace/db";
import { and, count, eq, sql } from "drizzle-orm";
import type { z } from "zod/v4";
import { auditOrder, auditWhere, type auditDownload, type auditSelection } from "./audit-selection.js";

type Selection = z.infer<typeof auditSelection>;
type Download = z.infer<typeof auditDownload>;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const limit = 5000;

// Repeatable read makes the high-water mark, count and pages agree. A later
// request also verifies the exact ordered membership, not just the count:
// retention or an old transaction committing late must not change the CSV.
export function readAudit<T>(read: (tx: Tx) => Promise<T>, writable = false) {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      return read(tx);
    },
    { isolationLevel: "repeatable read", accessMode: writable ? "read write" : "read only" },
  );
}

function revision(actor: number, filters: Selection, cutoff: number, asOf: string, rows: { id: number }[]) {
  // Change indicator, not an authorization grant. The log is append-only.
  const { from, to, q, action, userId, resourceType } = filters;
  return createHash("sha256")
    .update(
      JSON.stringify([actor, from, to, q, action, userId, resourceType, cutoff, asOf, rows.map((r) => r.id)]),
    )
    .digest("hex");
}

export function previewAudit(actor: number, filters: Selection) {
  return readAudit(async (tx) => {
    const [snapshot] = await tx
      .select({
        cutoff: sql<number>`coalesce(max(${events.id}), 0)`,
        at: sql<string>`transaction_timestamp()`,
      })
      .from(events);
    const cutoff = snapshot.cutoff;
    const asOf = new Date(snapshot.at);
    const where = auditWhere(filters, cutoff);
    const [{ total }] = await tx.select({ total: count() }).from(events).where(where);
    const rows =
      total > 0 && total <= limit
        ? await tx
            .select({ id: events.id })
            .from(events)
            .where(where)
            .orderBy(...auditOrder)
            .limit(limit)
        : null;
    return {
      total,
      limit,
      cutoff,
      asOf,
      revision: rows && revision(actor, filters, cutoff, asOf.toISOString(), rows),
    };
  });
}

// CSV quotes do not prevent spreadsheet formula interpretation. Check the
// first visible character including Unicode/full-width variants. Keep one
// physical record per line even when an actor label contains control bytes.
export function auditCell(input: string | number | null) {
  let text = String(input ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ");
  if (/^[\s\p{Cf}]*[=+@\-−]/u.test(text.normalize("NFKC")) || /^[\t\r\n]/.test(String(input)))
    text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
}

// Only these columns leave PostgreSQL. Resource names may themselves be
// addresses or untrusted sign-in text. Never select them, IP or details here.
const metadata = {
  id: events.id,
  at: sql<string>`to_char(${events.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  userId: events.userId,
  actor: sql<string>`case when ${events.userId} is null then
    case when ${events.username} = 'system' then 'system' else 'unknown' end
    when length(${events.username}) <= 128 then ${events.username} else '[omitted]' end`,
  action: sql<string>`case when ${events.action} ~ '^[a-z][a-z0-9_]{0,39}[.][a-z][a-z0-9_]{0,58}$'
    then ${events.action} else '[omitted]' end`,
  resourceType: sql<
    string | null
  >`case when ${events.resourceType} ~ '^[a-z][a-z0-9_]{0,79}$' then ${events.resourceType} end`,
  resourceId: sql<
    string | null
  >`case when ${events.resourceId} ~ '^[1-9][0-9]{0,9}$' then ${events.resourceId} end`,
};

export function exportAudit(actor: number, { filters, cutoff, asOf, revision: expected }: Download) {
  return readAudit(async (tx) => {
    // Hold the role check through the audit insert. A concurrent revocation
    // must either win first or wait until this authorized export commits.
    const [current] = await tx
      .select({ username: usersTable.username })
      .from(usersTable)
      .where(and(eq(usersTable.id, actor), eq(usersTable.role, "admin")))
      .for("share");
    if (!current) return { status: 403, error: "Administrator access required." } as const;
    const rows = await tx
      .select(metadata)
      .from(events)
      .where(auditWhere(filters, cutoff))
      .orderBy(...auditOrder)
      .limit(limit + 1);
    if (rows.length > limit) return { status: 413, error: "Narrow the audit filters." } as const;
    if (!rows.length || revision(actor, filters, cutoff, asOf, rows) !== expected)
      return { status: 409, error: "Audit selection changed. Preview again." } as const;

    const lines = ["event_id,timestamp_utc,actor_id,actor,action,resource_type,resource_id"];
    for (const r of rows)
      lines.push(
        [r.id, r.at, r.userId, r.actor, r.action, r.resourceType, r.resourceId].map(auditCell).join(","),
      );

    // Best-effort audit logging is not enough here. Fail closed before sending
    // any bytes, and omit search text and all selected record contents.
    await tx.insert(events).values({
      userId: actor,
      username: current.username,
      action: "audit.export",
      resourceType: "audit",
      details: {
        from: filters.from,
        to: filters.to,
        asOf,
        cutoff,
        count: rows.length,
        format: "redacted-csv",
      },
    });
    return { status: 200, csv: "\uFEFF" + lines.join("\r\n") + "\r\n" } as const;
  }, true);
}
