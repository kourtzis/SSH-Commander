import { useState } from "react";
import {
  getGetDeviceHealthQueryKey,
  useGetDeviceHealth,
  setDeviceMonitor,
  type MonitorSettings,
} from "@workspace/api-client-react";
import { useAuth } from "@/contexts/auth-context";
import { formatDate } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { selectStyle } from "./health-lists";

const metrics = [
  "CPU load",
  "Free memory",
  "Total memory",
  "Free storage",
  "Total storage",
  "Temperature",
  "CPU temperature",
  "Board temperature",
  "Voltage",
  "RouterOS",
  "Board firmware",
  "Bundled firmware",
  "Pool addresses used",
  "Address pool utilization",
  "Enabled tunnels",
  "Tunnels not running",
  "Active IPv4 routes",
  "Inactive enabled routes",
  "Certificates",
  "Nearest certificate expiry",
];
function duration(start: string, end?: string) {
  const n = Math.max(0, Math.floor(((end ? Date.parse(end) : Date.now()) - Date.parse(start)) / 60000));
  return n < 1 ? "<1 min" : `${Math.floor(n / 60)} h ${n % 60} min`;
}
export function DeviceHealthPanel({ id }: { id: number }) {
  const { user } = useAuth();
  const { data, isError, refetch } = useGetDeviceHealth(id, {
    query: { queryKey: getGetDeviceHealthQueryKey(id), refetchInterval: 30000 },
  });
  const [editing, setEditing] = useState<MonitorSettings>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [stamp, setStamp] = useState("");
  async function save() {
    if (!editing) return;
    setBusy(true);
    setError("");
    try {
      await setDeviceMonitor(id, editing);
      await refetch();
      setEditing(undefined);
    } catch {
      setError("Could not save monitoring settings. Check the device type and try again.");
    } finally {
      setBusy(false);
    }
  }
  if (isError)
    return (
      <p role="alert">
        Health history unavailable.{" "}
        <Button variant="ghost" onClick={() => refetch()}>
          Retry
        </Button>
      </p>
    );
  if (!data?.settings) return <p role="status">Loading health history…</p>;
  const current = data.outages.find((x) => !x.endedAt);
  const sample =
    data.history.find((x) => x.at === stamp) ??
    data.history.find((x) => x.metrics.length || x.interfaces.length) ??
    data.history[0];
  const staleReach = data.lastCheckAt && Date.now() - Date.parse(data.lastCheckAt) > 900000;
  return (
    <Card className="glass-panel p-5 space-y-5 min-w-0">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h2 className="text-lg font-semibold">Device health</h2>
        <Button variant="outline" onClick={() => refetch()}>
          Refresh history
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 text-sm">
        <div className="space-y-2">
          <h3 className="font-medium">SSH reachability</h3>
          <p>
            {data.lastCheckAt
              ? `${staleReach ? "Stale · " : ""}${data.reachable == null ? "Unknown" : data.reachable ? "Reachable" : "Unreachable"} · ${formatDate(data.lastCheckAt)}`
              : "No checks recorded"}
          </p>
          {current && (
            <p className="text-amber-400">
              Outage observed for {duration(current.startedAt, data.lastCheckAt)} as of last check
            </p>
          )}
          <details>
            <summary className="cursor-pointer">Outage history ({data.outages.length})</summary>
            {data.outages.map((x) => (
              <p key={x.startedAt} className="py-1">
                {formatDate(x.startedAt)} – {x.endedAt ? formatDate(x.endedAt) : "Last check"} ·{" "}
                {duration(x.startedAt, x.endedAt ?? data.lastCheckAt)}
              </p>
            ))}
            {!data.outages.length && <p>No recorded outages.</p>}
          </details>
          <details>
            <summary className="cursor-pointer">Daily checks</summary>
            {data.uptime.map((x) => (
              <p key={x.day}>
                {x.day}: {x.reachable} of {x.checks} successful
              </p>
            ))}
          </details>
        </div>
        <div className="space-y-2">
          <h3 className="font-medium">RouterOS monitoring</h3>
          <p role="status">
            {data.supported ? data.status : "Unsupported or unidentified device"}
            {data.settings.enabled && ` · every ${data.settings.intervalMinutes} min`}
          </p>
          {data.nextAt && <p>Next attempt: {formatDate(data.nextAt)}</p>}
          {user?.role === "admin" && (data.supported || data.settings.enabled) && !editing && (
            <Button variant="outline" size="sm" onClick={() => setEditing(data.settings)}>
              Monitoring settings
            </Button>
          )}
          {editing && (
            <fieldset className="grid gap-3" disabled={busy}>
              <label>
                <input
                  type="checkbox"
                  checked={editing.enabled}
                  onChange={(e) => setEditing({ ...editing, enabled: e.target.checked })}
                />{" "}
                Collect read-only metrics over SSH
              </label>
              <label>
                Interval{" "}
                <select
                  className={selectStyle}
                  value={editing.intervalMinutes}
                  onChange={(e) => setEditing({ ...editing, intervalMinutes: Number(e.target.value) })}
                >
                  {[5, 15, 30, 60].map((n) => (
                    <option key={n} value={n}>
                      {n} minutes
                    </option>
                  ))}
                </select>
              </label>
              <p>
                Uses the existing device connection. Readings are retained for 30 days. Failures delay the
                next attempt.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={save}>Save monitoring</Button>
                <Button variant="outline" onClick={() => setEditing(undefined)}>
                  Cancel
                </Button>
              </div>
            </fieldset>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      </div>
      {sample && (
        <div className="space-y-4">
          <label className="flex flex-wrap items-center gap-2 text-sm">
            Recent readings
            <select
              className={selectStyle + " max-w-full"}
              value={sample.at}
              onChange={(e) => setStamp(e.target.value)}
            >
              {data.history.map((x) => (
                <option key={x.at} value={x.at}>
                  {formatDate(x.at)} · {x.status}
                </option>
              ))}
            </select>
          </label>
          <p className="text-sm text-muted-foreground">
            {data.stale ? "Stale reading. " : sample !== data.history[0] ? "Historical reading. " : ""}Values
            are from the selected time. Unsupported or missing values are not zero.
          </p>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {metrics.map((name) => (
              <div key={name} className="border rounded-lg p-3">
                <dt className="text-xs text-muted-foreground">{name}</dt>
                <dd className="text-sm break-words mt-1">
                  {sample.metrics.find((x) => x.name === name)?.value ?? "Unavailable"}
                </dd>
              </div>
            ))}
          </dl>
          <details>
            <summary className="cursor-pointer font-medium">Interfaces ({sample.interfaces.length})</summary>
            {sample.interfaces.length ? (
              <div className="overflow-x-auto">
                <table className="text-sm text-left w-full mt-3">
                  <caption>First 64 interfaces · cumulative errors</caption>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Running</th>
                      <th>RX errors</th>
                      <th>TX errors</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sample.interfaces.map((x, i) => (
                      <tr key={i}>
                        <td className="py-2 pr-3">{x.name}</td>
                        <td>{x.running == null ? "Unknown" : x.running ? "Yes" : "No"}</td>
                        <td>{x.rxErrors ?? "Unknown"}</td>
                        <td>{x.txErrors ?? "Unknown"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>Interface readings unavailable.</p>
            )}
          </details>
        </div>
      )}
    </Card>
  );
}
