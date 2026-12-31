import { Link } from "wouter";
import { ChevronRight } from "lucide-react";
import type { FirmwareInventoryBucket, FirmwareInventoryDevice } from "@workspace/api-client-react";
import { inventoryLink, type InventoryFilters } from "@/lib/firmware-selection";
import { formatDate } from "@/lib/utils";

const title = "bg-muted/50 px-4 py-3 text-left text-xs font-medium text-muted-foreground max-sm:sr-only";
const cell = "px-4 py-3 text-left [overflow-wrap:anywhere] max-sm:p-0";
function Recorded({ label, value }: { label: string; value: string | null }) {
  return (
    <>
      <span className="mr-2 text-xs text-muted-foreground sm:hidden">{label}</span>
      {value ?? <span className="italic text-muted-foreground">Unknown</span>}
    </>
  );
}

export function FirmwareRows({
  rows,
  filters,
  page,
}: {
  rows: FirmwareInventoryBucket[];
  filters: InventoryFilters;
  page: number;
}) {
  return (
    <table className="w-full table-fixed text-sm max-sm:block">
      <caption className="sr-only">Recorded combinations. Open a count to see the matching devices.</caption>
      <thead className="max-sm:sr-only">
        <tr>
          {["Vendor", "Model", "Recorded version", "Devices"].map((label) => (
            <th key={label} scope="col" className={title + " last:text-right last:w-28"}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y max-sm:block">
        {rows.map((r) => (
          <tr
            key={r.key}
            className="hover:bg-muted/30 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-2 max-sm:p-4"
          >
            <td className={cell}>
              <Recorded label="Vendor" value={r.vendor} />
            </td>
            <td className={`${cell} font-medium max-sm:col-start-1`}>
              <Recorded label="Model" value={r.model} />
              {r.mixed && (
                <span className="mt-1 block text-xs font-normal text-muted-foreground">Mixed versions</span>
              )}
            </td>
            <td className={`${cell} max-sm:col-start-1`}>
              <Recorded label="Version" value={r.version} />
              {r.mixed && r.version === null && (
                <span className="mt-1 block text-xs text-muted-foreground">Not counted as a version</span>
              )}
            </td>
            <td className="px-4 py-2 text-right max-sm:col-start-2 max-sm:row-start-1 max-sm:row-span-3 max-sm:self-center max-sm:p-0">
              <Link
                href={inventoryLink({ ...filters, bucket: r.key, from: page })}
                className="inline-flex min-h-10 min-w-16 items-center justify-end gap-2 rounded-lg border bg-primary/5 px-3 font-semibold tabular-nums hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`View ${r.count} matching devices: ${r.vendor ?? "unknown vendor"}, ${r.model ?? "unknown model"}, ${r.version ?? "unknown version"}`}
              >
                {r.count}
                <ChevronRight className="size-4" aria-hidden />
              </Link>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function MatchingDevices({ rows }: { rows: FirmwareInventoryDevice[] }) {
  return (
    <ul aria-label="Matching devices" className="divide-y">
      {rows.map((d) => (
        <li key={d.id} className="grid items-center gap-2 p-4 text-sm sm:grid-cols-3">
          <Link
            className="font-medium underline underline-offset-4 [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring hover:text-primary"
            href={`/routers/${d.id}`}
          >
            {d.name}
          </Link>
          <span className="font-mono text-xs [overflow-wrap:anywhere]">{d.address}</span>
          <span className="text-xs text-muted-foreground sm:text-right">
            {d.observedAt ? (
              <time dateTime={d.observedAt}>Last observation: {formatDate(d.observedAt)}</time>
            ) : (
              "Observation date unavailable"
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
