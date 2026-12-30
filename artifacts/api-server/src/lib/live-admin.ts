import type { Request } from "express";
import { and, eq, sql } from "drizzle-orm";
import { usersTable } from "@workspace/db";
import type { ApiTokenAuthInfo } from "./api-token-auth.js";
import type { Tx } from "./operations/queue.js";

// Recheck the administrator, and the API token if one was used, inside the
// caller's transaction. A confirmation also holds both until it commits, so a
// demotion or revocation cannot slip in between the check and the deletion.
export async function liveAdmin(tx: Tx, req: Request, id: number, confirm: boolean) {
  const token = (req as { apiTokenAuth?: ApiTokenAuthInfo }).apiTokenAuth;
  const query = tx
    .select({ id: usersTable.id, username: usersTable.username })
    .from(usersTable)
    .where(and(eq(usersTable.id, id), eq(usersTable.role, "admin")));
  const [actor] = await (confirm ? query.for("share") : query);
  if (!actor || !token) return actor;
  const { rowCount } = await tx.execute(sql`
    select 1 from api_tokens where id=${token.tokenId} and user_id=${id} and scope='write'
      and revoked_at is null and (expires_at is null or expires_at>now())
    ${confirm ? sql`for share` : sql``}
  `);
  return rowCount ? actor : undefined;
}
