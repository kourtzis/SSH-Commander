import { useEffect, useRef } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Cpu, RefreshCw, ArrowLeft } from "lucide-react";
import { useGetFirmwareInventory, getGetFirmwareInventoryQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/contexts/auth-context";
import { checkedInventory, inventoryLink, readSelection } from "@/lib/firmware-selection";
import { FirmwareRows, MatchingDevices } from "@/components/fleet/firmware-rows";

export default function FirmwareInventory() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const search = useSearch();
  const selection = readSelection(search);
  const { group, page, bucket, from } = selection ?? { group: "all", page: 1, from: 1 };
  const params = { group, page, bucket };
  const permitted = !!user && (!user.scoped || !!user.scopeOps?.includes("view"));
  const report = useGetFirmwareInventory(params, {
    query: {
      queryKey: [...getGetFirmwareInventoryQueryKey(params), user?.id, user?.accessRevision],
      enabled: permitted && !!selection,
      gcTime: 0,
      staleTime: 0,
      retry: false,
      refetchOnMount: "always",
    },
  });
  const data =
    permitted && selection && report.isSuccess && !report.isPlaceholderData
      ? checkedInventory(report.data, selection)
      : null;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [search]);
  const selected = bucket ? data?.buckets[0] : null;
  const back = inventoryLink(group, from);
  const status = (report.error as { status?: number } | null)?.status;
  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1
            ref={heading}
            tabIndex={-1}
            className="flex items-center gap-2 text-2xl font-bold tracking-tight outline-none sm:text-3xl"
          >
            <Cpu className="size-6 shrink-0 text-primary" aria-hidden />
            Firmware inventory
          </h1>
          <p className="max-w-xl text-sm text-muted-foreground">
            Saved observations only. This does not check for updates or indicate vendor support.
          </p>
        </div>
        {permitted && selection && (
          <Button variant="outline" disabled={report.isFetching} onClick={() => void report.refetch()}>
            <RefreshCw className="size-4" /> Refresh inventory
          </Button>
        )}
      </div>
      {bucket && permitted && (
        <Link
          href={back}
          className="inline-flex min-h-10 items-center gap-2 rounded-md text-sm underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Back to breakdown
        </Link>
      )}
      {!permitted || status === 403 || status === 401 ? (
        <p role="alert">You don’t have access to this inventory.</p>
      ) : report.isFetching ? (
        <p role="status">Reading saved inventory…</p>
      ) : !data ? (
        <Card className="space-y-4 p-5">
          <p role="alert">
            {status === 409
              ? "The matching devices have changed. Return to the breakdown for a fresh count."
              : "Inventory unavailable. Check your selection or access and try again."}
          </p>
          <Button asChild variant="outline">
            <Link href="/firmware">Reset selection</Link>
          </Button>
        </Card>
      ) : (
        <>
          <div className="grid items-end gap-4 lg:grid-cols-[minmax(12rem,1fr)_2fr]">
            <label className="grid min-w-0 gap-1.5 text-sm font-medium">
              Device group
              <select
                className="h-11 w-full rounded-lg border bg-card px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring"
                value={group}
                onChange={(event) => navigate(inventoryLink(event.target.value))}
              >
                <option value="all">All permitted devices</option>
                {data.groups.map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
            <dl className="grid grid-cols-3 divide-x rounded-xl border bg-card py-3">
              {(
                [
                  ["Devices", data.totalDevices],
                  ["Mixed models", data.mixedModels],
                  ["Unknown version", data.missingVersion],
                ] as const
              ).map(([label, count]) => (
                <div key={label} className="flex flex-col-reverse justify-end gap-1 px-3 sm:px-5">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="text-xl font-semibold tabular-nums">{count}</dd>
                </div>
              ))}
            </dl>
          </div>
          <Card className="glass-panel">
            <div className="space-y-1 border-b px-4 py-4">
              <h2 className="font-semibold [overflow-wrap:anywhere]">
                {selected
                  ? `${selected.vendor ?? "Unknown vendor"} · ${selected.model ?? "Unknown model"} · ${selected.version ?? "Unknown version"}`
                  : "Recorded versions"}
              </h2>
              <p role="status" className="text-sm text-muted-foreground">
                {selected
                  ? `${selected.count} matching ${selected.count === 1 ? "device" : "devices"}`
                  : `${data.totalBuckets} ${data.totalBuckets === 1 ? "combination" : "combinations"}`}{" "}
                · Page {data.page} of {data.pages}
              </p>
            </div>
            {!data.totalDevices ? (
              <p className="p-6 text-sm">No permitted devices in this selection.</p>
            ) : selected ? (
              <MatchingDevices rows={data.devices} />
            ) : (
              <FirmwareRows rows={data.buckets} group={group} page={data.page} />
            )}
            {data.pages > 1 && (
              <nav
                aria-label="Inventory pages"
                className="flex items-center justify-between gap-2 border-t p-3"
              >
                <Button
                  variant="outline"
                  disabled={data.page === 1}
                  onClick={() => navigate(inventoryLink(group, data.page - 1, bucket, from))}
                >
                  Previous
                </Button>
                <span className="text-xs text-muted-foreground">
                  Page {data.page} of {data.pages}
                </span>
                <Button
                  variant="outline"
                  disabled={data.page === data.pages}
                  onClick={() => navigate(inventoryLink(group, data.page + 1, bucket, from))}
                >
                  Next
                </Button>
              </nav>
            )}
          </Card>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {selected
              ? "Observation dates are the last saved device identification times, not installation dates."
              : "Select a count to see devices. Mixed models have more than one known version for the same recorded vendor and model. Missing values appear as Unknown."}
          </p>
        </>
      )}
    </div>
  );
}
