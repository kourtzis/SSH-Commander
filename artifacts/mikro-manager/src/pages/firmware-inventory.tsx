import { useEffect, useRef } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Cpu, RefreshCw, ArrowLeft } from "lucide-react";
import { useGetFirmwareInventory, getGetFirmwareInventoryQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/contexts/auth-context";
import { checkedInventory, defaults, inventoryLink, readSelection } from "@/lib/firmware-selection";
import {
  InventoryFilterBar,
  InventoryTotals,
  NoMatches,
  overLimit,
  quantity,
} from "@/components/fleet/firmware-filters";
import { FirmwareRows, MatchingDevices } from "@/components/fleet/firmware-rows";

export default function FirmwareInventory() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const search = useSearch();
  const selection = readSelection(search);
  const { page, bucket, from, ...filters } = selection ?? defaults;
  const { mixed, observed, days } = filters;
  const params = { ...filters, page, bucket };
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
  const back = inventoryLink({ ...filters, page: from });
  const condition = {
    any: "",
    older: ` ${overLimit(days)}`,
    undated: " with no observation date",
  }[observed];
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
              ? `The matching devices have changed${mixed ? ", or this model no longer has mixed versions" : ""}. Return to the breakdown for a fresh count.`
              : "Inventory unavailable. Check your selection or access and try again."}
          </p>
          <Button asChild variant="outline">
            <Link href="/firmware">Reset selection</Link>
          </Button>
        </Card>
      ) : (
        <>
          <InventoryFilterBar
            groups={data.groups}
            filters={filters}
            change={(next) => navigate(inventoryLink({ ...filters, ...next }))}
          />
          <InventoryTotals data={data} />
          <Card className="glass-panel">
            <div className="space-y-1 border-b px-4 py-4">
              <h2 className="font-semibold [overflow-wrap:anywhere]">
                {selected
                  ? `${selected.vendor ?? "Unknown vendor"} · ${selected.model ?? "Unknown model"} · ${selected.version ?? "Unknown version"}`
                  : "Recorded versions"}
              </h2>
              <p role="status" data-testid="status-inventory-page" className="text-sm text-muted-foreground">
                {selected
                  ? quantity(selected.count, "matching device") + condition
                  : quantity(data.totalBuckets, "combination")}
                {!selected &&
                  mixed &&
                  observed === "any" &&
                  data.mixedModels > 0 &&
                  ` from ${quantity(data.mixedModels, "mixed model")}`}{" "}
                · Page {data.page} of {data.pages}
              </p>
              {observed !== "any" && !selected && data.listedDevices > 0 && (
                <p data-testid="text-observed-devices" className="text-sm text-muted-foreground">
                  {quantity(data.listedDevices, "device")}
                  {mixed && " of mixed models"}
                  {condition}.
                </p>
              )}
              {mixed && observed === "any" && !selected && data.mixedModels > 0 && (
                <p data-testid="text-mixed-devices" className="text-sm text-muted-foreground">
                  {quantity(data.mixedDevices, "device")} in total.
                  {data.mixedMissingVersion > 0 &&
                    ` This includes ${quantity(data.mixedMissingVersion, "device")} with no recorded version, listed as Unknown.`}
                </p>
              )}
              {selected?.mixed && selected.version === null && (
                <p className="text-sm text-muted-foreground">
                  These devices belong to a mixed model. Unknown does not count as a version.
                </p>
              )}
            </div>
            {!data.totalDevices ? (
              <p className="p-6 text-sm">No permitted devices in this selection.</p>
            ) : selected ? (
              <MatchingDevices rows={data.devices} />
            ) : !data.totalBuckets ? (
              <NoMatches data={data} />
            ) : (
              <FirmwareRows rows={data.buckets} filters={filters} page={data.page} />
            )}
            {data.pages > 1 && (
              <nav
                aria-label="Inventory pages"
                className="flex items-center justify-between gap-2 border-t p-3"
              >
                <Button
                  variant="outline"
                  disabled={data.page === 1}
                  onClick={() => navigate(inventoryLink({ ...filters, page: data.page - 1, bucket, from }))}
                >
                  Previous
                </Button>
                <span className="text-xs text-muted-foreground">
                  Page {data.page} of {data.pages}
                </span>
                <Button
                  variant="outline"
                  disabled={data.page === data.pages}
                  onClick={() => navigate(inventoryLink({ ...filters, page: data.page + 1, bucket, from }))}
                >
                  Next
                </Button>
              </nav>
            )}
          </Card>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {selected
              ? "Observation dates are the last saved device identification times, not installation dates."
              : "Select a count to see devices. Missing values appear as Unknown."}{" "}
            <span id="mixed-definition" className={selected ? "sr-only" : undefined}>
              Mixed models have more than one known version for the same recorded vendor and model.
            </span>{" "}
            <span id="observation-definition">
              Ages count back from the snapshot time in 24-hour days. An old or missing observation date means
              the record needs checking, not that the firmware is out of date.
            </span>
          </p>
        </>
      )}
    </div>
  );
}
