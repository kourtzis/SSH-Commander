import { sql } from "drizzle-orm";

// The deduplication marker records a real successful capture, not a new
// version. Age is measured in elapsed hours on the database clock. At
// exactly 24 hours a capture is still current.
export const captures = sql`
  select distinct on (router_id) router_id, id, coalesce(last_seen_at,created_at) captured
  from config_backups where status='success'
  order by router_id, coalesce(last_seen_at,created_at) desc, id desc`;
export const currentCapture = sql`coalesce(b.captured between now()-interval '24 hours' and now(), false)`;

// Read the newest attempt independently: a later failure does not discard
// the last usable version, and an unchanged recapture can clear a failure.
export const coverageEvidence = sql`
  with attempts as (
    select distinct on (router_id) router_id,id,status,
      case when status='success' then coalesce(last_seen_at,created_at) else created_at end attempted
    from config_backups order by router_id, attempted desc, id desc
  )
  select r.id,r.name,b.id "lastSuccessId", b.captured "lastSuccessAt",
    case when b.id is null then 'never' when ${currentCapture} then 'current' else 'overdue' end freshness,
    a.id "attemptId",a.attempted "attemptAt",coalesce(a.status='failed',false) "latestFailed"
  from routers r left join (${captures}) b on b.router_id=r.id
  left join attempts a on a.router_id=r.id order by lower(r.name),r.id`;
