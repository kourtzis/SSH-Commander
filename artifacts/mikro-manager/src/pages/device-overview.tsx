import {GovernanceSummary} from '@/components/governance/summary';
import { DeviceAccess } from "@/components/governance/device-access";
import { DeviceHealthPanel } from "@/components/fleet/device-health";
import { useState } from "react";
import { Link, useParams } from "wouter";
import {
  Activity,
  Archive,
  ArrowLeft,
  ChevronRight,
  Cpu,
  GitCompare,
  PlaySquare,
  Rocket,
  Server,
} from "lucide-react";
import {
  getGetRouterOverviewQueryKey,
  useGetRouterOverview,
  type DeviceActivity,
} from "@workspace/api-client-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DeviceActions } from "@/components/fleet/device-actions";
import { cn, formatDate } from "@/lib/utils";

const kinds = {
  job: { icon: PlaySquare, label: "Jobs" },
  backup: { icon: Archive, label: "Backups" },
  drift: { icon: GitCompare, label: "Configuration drift" },
  upgrade: { icon: Rocket, label: "Upgrades" },
};
function destination(row: DeviceActivity, id: number) {
  switch (row.kind) {
    case "job":
      return `/jobs/${row.recordId}`;
    case "backup":
      return `/backups?device=${id}&backup=${row.recordId}`;
    case "drift":
      return `/drift?baseline=${row.recordId}`;
    case "upgrade":
      return `/upgrades?run=${row.recordId}`;
  }
}

function History({ rows, id }: { rows: DeviceActivity[]; id: number }) {
  const [filter, setFilter] = useState("all");
  const visible = rows.filter((row) => filter === "all" || row.kind === filter);
  return (
    <Card className="glass-panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-5">
        <h2 className="text-lg font-semibold">Recent activity</h2>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Activity type">
          {Object.entries({ all: { label: "All" }, ...kinds }).map(([key, { label }]) => (
            <Button
              key={key}
              size="sm"
              variant={filter === key ? "secondary" : "ghost"}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      {visible.length === 0 && (
        <p className="border-t p-6 text-sm text-muted-foreground">
          No matching activity available for this device.
        </p>
      )}
      {visible.map((row) => {
        const Icon = kinds[row.kind].icon;
        return (
          <Link
            key={`${row.kind}-${row.recordId}-${row.at}`}
            href={destination(row, id)}
            className="flex items-center gap-3 border-t px-4 py-3 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 sm:px-5"
          >
            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1">
              <span className="block break-words text-sm font-medium">{row.name}</span>
              <span className="text-xs text-muted-foreground">
                {kinds[row.kind].label} · {formatDate(row.at)}
              </span>
            </div>
            <span
              className={cn(
                "max-w-[36%] text-right text-xs font-medium capitalize",
                ["success", "In sync"].includes(row.status) && "text-emerald-500",
                ["failed", "Drift detected", "needs_attention"].includes(row.status) && "text-amber-500",
              )}
            >
              {row.status.replaceAll("_", " ")}
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        );
      })}
    </Card>
  );
}

export default function DeviceOverview() {
  const { id: raw } = useParams<{ id: string }>();
  const id = Number(raw);
  const valid = /^[1-9]\d*$/.test(raw) && id <= 2147483647;
  const { data, isLoading, isError, refetch } = useGetRouterOverview(id, {
    query: {
      queryKey: getGetRouterOverviewQueryKey(id),
      enabled: valid,
      retry: false,
      staleTime: 0,
      refetchInterval: 30_000,
    },
  });
  const back = (
    <Link
      href="/routers"
      className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" />
      All devices
    </Link>
  );
  if (isLoading) return <p role="status">Loading device…</p>;
  if (!data || isError || !valid)
    return (
      <div className="space-y-4">
        {back}
        <h1 className="text-xl font-semibold">Device unavailable</h1>
        <p role="alert">This device could not be loaded. It may have been removed.</p>
        {valid && <Button onClick={() => refetch()}>Try again</Button>}
      </div>
    );

  const backup = data.activity.find((row) => row.kind === "backup");
  const drift = data.activity.filter((row) => row.kind === "drift");
  const changed = data.driftedCount;
  const status = data.reachable == null ? "Unavailable" : `${data.lastCheckAt && Date.now()-Date.parse(data.lastCheckAt)>900000 ? "Stale · " : ""}${data.reachable ? "Reachable" : "Unreachable"}`;
  const metrics = [
    {
      title: "Reachability",
      icon: Activity,
      value: status,
      note: data.lastCheckAt ? `Last check ${formatDate(data.lastCheckAt)}` : "Last check unavailable",
    },
    {
      title: "Firmware",
      icon: Cpu,
      value: data.osVersion,
      note: data.lastFingerprintAt && `Checked ${formatDate(data.lastFingerprintAt)}`,
    },
    {
      title: "Latest backup",
      icon: Archive,
      value: backup && (backup.status === "success" ? "Successful" : "Failed"),
      note: backup && formatDate(backup.at),
    },
    {
      title: "Configuration drift",
      icon: GitCompare,
      value: changed != null ? (changed ? `${changed} out of sync` : "In sync") : null,
      note: drift[0] && `Last checked ${formatDate(drift[0].at)}`,
    },
  ];
  return (
    <div className="space-y-6">
      {back}
      <header className="flex flex-wrap items-center justify-between gap-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="rounded-xl bg-primary/10 p-3 text-primary">
            <Server className="size-6" aria-hidden />
          </div>
          <div className="min-w-0 break-words">
            <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{data.name}</h1>
            <p className="mt-1 font-mono text-sm text-muted-foreground">
              {data.ipAddress}:{data.sshPort}
            </p>
          </div>
        </div>
        <DeviceActions ids={[id]} />
      </header>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(({ title, icon: Icon, value, note }) => (
          <Card key={title} className="glass-panel min-w-0 p-4">
            <h2 className="flex items-center gap-2 text-sm text-muted-foreground">
              <Icon className="size-4" aria-hidden />
              {title}
            </h2>
            <p className="mt-3 break-words text-xl font-semibold">{value || "Unavailable"}</p>
            {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
          </Card>
        ))}
      </div>
      <dl className="grid gap-4 rounded-xl border bg-card/50 p-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {Object.entries({
          Vendor: data.vendor,
          Model: data.model,
          Added: formatDate(data.createdAt),
          Description: data.description,
        }).map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="mt-1 break-words font-medium">{value || "Unavailable"}</dd>
          </div>
        ))}
      </dl>
      <DeviceAccess key={`access-${id}`} deviceId={id} />
      <GovernanceSummary device={id}/>
      <DeviceHealthPanel key={id} id={id} />
      <History rows={data.activity} id={id} />
    </div>
  );
}
