// Read-only decisions shared by the locked claim path and the administrator
// snapshot. Callers, not these functions, own any state changes.
type Cap = {
  global: number;
  paused: boolean;
  groups: { id: number; limit: number; ids: Set<number> }[];
};
export const ceilings = { upgrade: 3, backup: 8 };

export function usage(cap: Cap, active: { id: number; kind: string }[]) {
  return {
    paused: cap.paused,
    global: cap.global,
    used: active.length,
    devices: new Set(active.map((a) => a.id)),
    upgrade: active.filter((a) => a.kind === "upgrade").length,
    backup: active.filter((a) => a.kind === "backup").length,
    groups: cap.groups.map((g) => ({ ...g, used: active.filter((a) => g.ids.has(a.id)).length })),
  };
}

export const capacityReasonKeys = [
  "paused",
  "interrupted",
  "busy",
  "global",
  "upgrade",
  "backup",
  "group",
  "unknown",
] as const;
export type CapacityReason = {
  key: (typeof capacityReasonKeys)[number];
  label: string;
  used?: number;
  limit?: number;
  group?: number;
};

export function capacityReason(
  rid: number,
  kind: string,
  load: ReturnType<typeof usage>,
  interrupted: boolean,
  membershipKnown = true,
): CapacityReason | undefined {
  if (load.paused) return { key: "paused", label: "Queue paused" };
  if (interrupted) return { key: "interrupted", label: "Verify interrupted device first" };
  if (load.devices.has(rid)) return { key: "busy", label: "Device busy", used: 1, limit: 1 };
  if (load.used >= load.global)
    return { key: "global", label: "Global limit", used: load.used, limit: load.global };
  if ((kind === "upgrade" || kind === "backup") && load[kind] >= ceilings[kind])
    return {
      key: kind,
      label: kind === "upgrade" ? "Upgrade limit" : "Backup limit",
      used: load[kind],
      limit: ceilings[kind],
    };
  if (!membershipKnown) return { key: "unknown", label: "Observation unavailable" };
  for (const g of load.groups)
    if (g.ids.has(rid) && g.used >= g.limit)
      return { key: "group", label: `Group #${g.id} limit`, group: g.id, used: g.used, limit: g.limit };
  return undefined;
}

export function rolloutHold(state: { paused?: boolean; phase?: string; readyAt?: string }, now: number) {
  if (state.paused) return "Paused";
  if (state.phase === "awaiting continue") return "Awaiting continue";
  if (state.readyAt && +new Date(state.readyAt) > now) return "Between batches";
  return undefined;
}

export function batchHold(
  item: { batch: number; prepared: boolean },
  first: { batch: number; preparing: boolean } | undefined,
  preBackup: boolean,
  inWindow: () => boolean,
) {
  if (first?.batch !== item.batch) return "Previous batch";
  if (!inWindow()) return "Maintenance window closed";
  if (preBackup && first.preparing && item.prepared) return "Other pre-change backups";
  return undefined;
}
