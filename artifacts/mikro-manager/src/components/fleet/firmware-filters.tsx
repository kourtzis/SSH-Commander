import type { FirmwareInventoryPage } from "@workspace/api-client-react";
import type { InventoryFilters } from "@/lib/firmware-selection";
import { formatDate } from "@/lib/utils";

export const quantity = (count: number, label: string) => `${count} ${label}${count === 1 ? "" : "s"}`;
export const overLimit = (days: number) => `last observed over ${quantity(days, "day")} ago`;

const limits = [7, 14, 30, 60, 90, 180, 365];
const label = "grid min-w-0 gap-1.5 text-sm font-medium";
const field =
  "h-11 w-full rounded-lg border bg-card px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring";

export function InventoryFilterBar({
  groups,
  filters,
  change,
}: {
  groups: FirmwareInventoryPage["groups"];
  filters: InventoryFilters;
  change: (next: Partial<InventoryFilters>) => void;
}) {
  const { group, mixed, observed, days } = filters;
  // Keep a limit from a bookmarked address listed, even if it isn't a preset.
  const choices = [...new Set([...limits, days])].sort((a, b) => a - b);
  return (
    <div className="space-y-1.5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[2fr_2fr_1fr]">
        <label className={`${label} sm:max-lg:col-span-2`}>
          Device group
          <select className={field} value={group} onChange={(event) => change({ group: event.target.value })}>
            <option value="all">All permitted devices</option>
            {groups.map((g) => (
              <option key={g.key} value={g.key}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Last observed
          <select
            className={field}
            data-testid="filter-observed"
            value={observed}
            aria-describedby="observation-definition"
            onChange={(event) => change({ observed: event.target.value as InventoryFilters["observed"] })}
          >
            <option value="any">All devices</option>
            <option value="older">{`Over ${quantity(days, "day")} ago`}</option>
            <option value="undated">Date unavailable</option>
          </select>
        </label>
        <label className={label}>
          Age limit
          <select
            className={field}
            data-testid="filter-age-limit"
            value={days}
            aria-describedby="observation-definition"
            onChange={(event) => change({ days: Number(event.target.value) })}
          >
            {choices.map((n) => (
              <option key={n} value={n}>
                {quantity(n, "day")}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex min-h-10 w-fit cursor-pointer items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          data-testid="filter-mixed-versions"
          className="size-4 accent-primary"
          checked={mixed}
          aria-describedby="mixed-definition"
          onChange={(event) => change({ mixed: event.target.checked })}
        />
        Mixed versions only
      </label>
    </div>
  );
}

export function InventoryTotals({ data }: { data: FirmwareInventoryPage }) {
  const filtered = data.mixed || data.observed !== "any";
  return (
    <div className="space-y-1.5">
      <p data-testid="text-inventory-snapshot" className="text-sm font-medium">
        Group totals{filtered && " before filtering"}{" "}
        <span className="font-normal text-muted-foreground">
          · As of <time dateTime={data.asOf}>{formatDate(data.asOf)}</time>
        </span>
      </p>
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        {(
          [
            ["Devices", data.totalDevices],
            ["Mixed models", data.mixedModels],
            ["Unknown version", data.missingVersion],
            [`Last observed over ${quantity(data.days, "day")} ago`, data.olderDevices],
            ["Observation date unavailable", data.undatedDevices],
          ] as const
        ).map(([name, count]) => (
          <div key={name} className="rounded-xl border bg-card p-3 max-lg:first:col-span-2">
            <dt className="text-xs text-muted-foreground">{name}</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums">{count}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function NoMatches({ data }: { data: FirmwareInventoryPage }) {
  const { mixed, observed, days, mixedModels, missingVersion, undatedDevices } = data;
  const scope = mixed ? "of a mixed model in this selection" : "in this selection";
  return (
    <div className="space-y-1 p-6 text-sm">
      {mixed && !mixedModels ? (
        <>
          <p>No model in this selection has more than one known version.</p>
          {missingVersion > 0 && (
            <p className="text-muted-foreground">
              {quantity(missingVersion, "device")} with no recorded version{" "}
              {missingVersion === 1 ? "is" : "are"} left out. Unknown does not count as a version.
            </p>
          )}
        </>
      ) : observed === "undated" ? (
        <p>Every device {scope} has an observation date.</p>
      ) : (
        <>
          <p>
            No device {scope} was {overLimit(days)}.
          </p>
          {undatedDevices > 0 && (
            <p className="text-muted-foreground">
              {quantity(undatedDevices, "device")} in this selection{" "}
              {undatedDevices === 1 ? "has" : "have"} no observation date, so the age is unknown.
            </p>
          )}
        </>
      )}
    </div>
  );
}
