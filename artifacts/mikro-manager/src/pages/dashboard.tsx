import {GovernanceSummary} from '@/components/governance/summary';
import { useState } from "react";
import {
  useGetFleetSummary,
  getGetFleetSummaryQueryKey,
  setFleetPreferences,
  type FleetPreferences,
} from "@workspace/api-client-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Activity,
  Network,
  Server,
  Code2,
  ArrowUpRight,
  SlidersHorizontal,
  MessageCircleWarning,
  Unplug,
  CircleX,
  GitCompare,
  Archive,
  ArrowUpCircle,
} from "lucide-react";
import { Link } from "wouter";
import { issues, LateChecks, RecordLink, selectStyle } from "@/components/fleet/health-lists";
import { Trends } from "@/components/fleet/health-trends";
import { FirstSetupChecklist } from "@/components/fleet/first-setup";
import { OperatorGuide } from "@/components/fleet/operator-guide";
import { useAuth } from "@/contexts/auth-context";
const icons = {
  prompts: MessageCircleWarning,
  outages: Unplug,
  failures: CircleX,
  drift: GitCompare,
  backups: Archive,
  upgrades: ArrowUpCircle,
};
const options = {
  inventory: "Inventory",
  trends: "Availability and job success",
  coverage: "Backup and firmware coverage",
  frequent: "Frequent failures",
  activity: "Recent activity",
  upcoming: "Upcoming maintenance",
};
export default function Dashboard() {
  const { user } = useAuth();
  const { data, isError, refetch } = useGetFleetSummary({
    query: { queryKey: getGetFleetSummaryQueryKey(), refetchInterval: 30000, refetchOnMount: "always" },
  });
  const [edit, setEdit] = useState<FleetPreferences>(),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  async function save(p: FleetPreferences) {
    setSaving(true);
    setError("");
    try {
      await setFleetPreferences(p);
      await refetch();
      setEdit(undefined);
    } catch {
      setError("Unable to save your dashboard. Try again.");
    } finally {
      setSaving(false);
    }
  }
  if (isError)
    return (
      <div role="alert">
        Dashboard unavailable. <Button onClick={() => refetch()}>Retry</Button>
      </div>
    );
  if (!data?.preferences) return <p role="status">Loading dashboard…</p>;
  const { days, widgets } = data.preferences;
  const stats = [
    { label: "Total Devices", value: data.devices, icon: Server, href: "/routers" },
    { label: "Device Groups", value: data.groups, icon: Network, href: "/groups" },
    { label: "Code Snippets", value: data.snippets, icon: Code2, href: "/snippets" },
    { label: "Active Jobs", value: data.active, icon: Activity, href: "/jobs" },
  ];
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap gap-3 items-center">
        <div className="mr-auto">
          <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">Current issues and recent fleet activity</p>
        </div>
        <select
          aria-label="Dashboard time range"
          disabled={saving || !!edit}
          className={selectStyle}
          value={days}
          onChange={(e) => save({ ...data.preferences, days: Number(e.target.value) })}
        >
          {[7, 14, 30].map((n) => (
            <option key={n} value={n}>
              Last {n} days
            </option>
          ))}
        </select>
        <Button
          variant="outline"
          aria-expanded={!!edit}
          onClick={() => setEdit(edit ? undefined : data.preferences)}
        >
          <SlidersHorizontal className="mr-2 size-4" />
          Customize
        </Button>
        {user?.role === "admin" && (
          <FirstSetupChecklist key={`${user.id}:${user.accessRevision}`} viewerId={user.id} />
        )}
        <OperatorGuide />
      </header>
      <GovernanceSummary/>
      {error && <p role="alert">{error}</p>}
      {edit && (
        <fieldset className="p-4 rounded-xl border bg-card/80 space-y-3" disabled={saving}>
          <legend>Dashboard widgets</legend>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(options).map(([id, label]) => (
              <label key={id} className="flex gap-2 items-center text-sm">
                <input
                  type="checkbox"
                  checked={edit.widgets.includes(id)}
                  onChange={(e) =>
                    setEdit({
                      ...edit,
                      widgets: e.target.checked
                        ? [...edit.widgets, id]
                        : edit.widgets.filter((x) => x !== id),
                    })
                  }
                />
                {label}
              </label>
            ))}
          </div>
          <div className="flex gap-3">
            <Button onClick={() => save(edit)}>Save dashboard</Button>
            <Button variant="outline" onClick={() => setEdit(undefined)}>
              Cancel
            </Button>
          </div>
        </fieldset>
      )}
      {!data.devices && (
        <div className="rounded-lg border p-4 text-sm">
          No managed devices yet.{" "}
          <Link href="/routers" className="underline">
            Open Devices
          </Link>
        </div>
      )}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Needs Attention</h2>
          <Link className="text-sm text-primary underline" href="/alerts">
            Open inbox
          </Link>
        </div>
        <LateChecks lastCheckAt={data.lastCheckAt} serverTime={data.serverTime} />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {(Object.keys(issues) as Array<keyof typeof issues>).map((kind) => {
            const Icon = icons[kind],
              n = data.counts[kind];
            return (
              <Link
                key={kind}
                href={`/attention/${kind}?days=${days}`}
                className="min-w-0 rounded-xl border bg-card/70 p-4 hover:border-primary focus-visible:ring-2 focus-visible:ring-primary"
              >
                <div className="flex justify-between items-center mb-2">
                  <Icon
                    aria-hidden
                    className={n ? "size-5 text-amber-400" : "size-5 text-muted-foreground"}
                  />
                  <ArrowUpRight aria-hidden className="size-4 text-muted-foreground" />
                </div>
                <strong className="text-3xl font-bold tabular-nums">{n}</strong>
                <span className="block mt-1 text-sm">{issues[kind]}</span>
              </Link>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">
          Failed jobs cover {days} UTC days. Other counts reflect the latest records. Backups are overdue
          after 24 hours or if none succeeded.
        </p>
      </section>
      {widgets.includes("inventory") && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {stats.map((stat) => (
            <Link key={stat.label} href={stat.href}>
              <Card className="glass-panel h-full hover:border-primary">
                <CardContent className="p-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm text-muted-foreground">{stat.label}</p>
                    <span className="text-2xl font-semibold">{stat.value}</span>
                  </div>
                  <stat.icon aria-hidden className="size-5 text-primary" />
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {widgets.includes("trends") && <Trends days={data.trend} />}
        {widgets.includes("coverage") && (
          <Card className="glass-panel p-5 space-y-5">
            <h2 className="font-semibold text-lg">Coverage</h2>
            {(
              [
                ["Successful backup in 24 hours", data.protectedDevices],
                ["Known firmware version", data.knownFirmware],
              ] as const
            ).map(([label, n]) => (
              <div key={label} className="space-y-2">
                <div className="flex flex-wrap justify-between gap-2 text-sm">
                  <span>{label}</span>
                  <strong>{data.devices ? `${n} / ${data.devices}` : "No devices"}</strong>
                </div>
                {!!data.devices && (
                  <progress
                    className="w-full accent-primary"
                    aria-label={label}
                    max={data.devices}
                    value={n}
                  />
                )}
              </div>
            ))}
            <p className="text-sm text-muted-foreground">
              Firmware coverage means a version is on record, not that it is current.
              {" "}<Link className="underline underline-offset-4 hover:text-primary" href="/firmware">View firmware inventory</Link>
            </p>
          </Card>
        )}
        {(["frequent", "activity", "upcoming"] as const)
          .filter((k) => widgets.includes(k))
          .map((k) => (
            <Card key={k} className="glass-panel min-w-0 p-5">
              <h2 className="text-lg font-semibold mb-2">
                {options[k]}
                {k === "upcoming" && ` · next ${days} days`}
              </h2>
              {!data[k].length && (
                <p className="text-sm text-muted-foreground">No matching records in this period.</p>
              )}
              <div className="divide-y">
                {data[k].map((row) => (
                  <RecordLink key={row.key} row={row} />
                ))}
              </div>
            </Card>
          ))}
      </div>
    </div>
  );
}
