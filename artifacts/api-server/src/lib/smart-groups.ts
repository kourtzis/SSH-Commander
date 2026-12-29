import {
  db,
  routersTable as routers,
  deviceReachabilityTable as reach,
  configBackupsTable as backups,
  driftResultsTable as drift,
} from "@workspace/db";
import { and, eq, desc, sql, isNotNull, inArray } from "drizzle-orm";
import { PreviewSmartGroupBody, type SmartFilter } from "@workspace/api-zod";

// Read only inventory metadata. A rule must never initiate a scan or load a
// configuration, credential, connection log or diff into a membership preview.
export async function inventoryFacts(
  source: Pick<typeof db, "select" | "selectDistinctOn"> = db,
  ids?: number[],
) {
  const queries = [
    source
      .select({
        id: routers.id,
        name: routers.name,
        ipAddress: routers.ipAddress,
        model: routers.model,
        vendor: routers.vendor,
        osVersion: routers.osVersion,
      })
      .from(routers)
      .where(ids && inArray(routers.id, ids))
      .orderBy(routers.id),
    source
      .selectDistinctOn([reach.routerId], { id: reach.routerId, value: reach.lastReachable })
      .from(reach)
      .where(and(isNotNull(reach.lastCheckedAt), ids && inArray(reach.routerId, ids)))
      .orderBy(reach.routerId, desc(reach.lastCheckedAt)),
    source
      .select({
        id: backups.routerId,
        at: sql<number>`extract(epoch from max(coalesce(${backups.lastSeenAt},${backups.createdAt})))*1000`.mapWith(
          Number,
        ),
      })
      .from(backups)
      .where(and(eq(backups.status, "success"), ids && inArray(backups.routerId, ids)))
      .groupBy(backups.routerId),
    source
      .select({ id: drift.routerId, value: sql<boolean>`bool_or(not ${drift.inSync})` })
      .from(drift)
      .where(ids && inArray(drift.routerId, ids))
      .groupBy(drift.routerId),
  ] as const;
  // A transaction owns one pg connection. Never submit overlapping reads
  // on that connection; keep the normal pooled lookup parallel.
  const [devices, latest, dates, checks] = source === db
    ? await Promise.all(queries)
    : [await queries[0], await queries[1], await queries[2], await queries[3]] as const;
  const online = new Map(latest.map((x) => [x.id, x.value])),
    saved = new Map(dates.map((x) => [x.id, x.at])),
    changed = new Map(checks.map((x) => [x.id, x.value]));
  return devices.map((d) => ({
    ...d,
    reachable: online.get(d.id),
    backupOlderDays: saved.get(d.id),
    drift: changed.get(d.id),
  }));
}
export function validRules(raw: unknown): raw is SmartFilter {
  const parsed = PreviewSmartGroupBody.safeParse(raw);
  return (
    parsed.success &&
    parsed.data.rules.every(({ field, value }) => {
      if (value === "?") return true;
      if (field === "reachable" || field === "drift") return ["true", "false"].includes(value);
      if (field === "backupOlderDays") return /^\d{1,5}$/.test(value);
      return !!value.trim();
    })
  );
}
export function members(
  filter: unknown,
  inventory: Awaited<ReturnType<typeof inventoryFacts>>,
  now = Date.now(),
) {
  if (!validRules(filter)) return [];
  return inventory
    .filter((device) => {
      const matches = ({ field, value }: SmartFilter["rules"][number]) => {
        const fact = device[field];
        if (fact == null || fact === "") return value === "?";
        if (value === "?") return false;
        if (field === "backupOlderDays") return now - Number(fact) > Number(value) * 86400000;
        if (typeof fact === "boolean") return String(fact) === value;
        return String(fact).toLowerCase().includes(value.trim().toLowerCase());
      };
      return filter.match === "all" ? filter.rules.every(matches) : filter.rules.some(matches);
    })
    .map(({ id, name, ipAddress }) => ({ id, name, ipAddress }));
}
