import { useState } from "react";
import { Link, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { MapPinned } from "lucide-react";
import {
  getTopology,
  editTopology,
  type TopologyEdit,
  type MapDevice,
  type DocumentedLink,
} from "@workspace/api-client-react";
import { useAuth } from "@/contexts/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { selectClass } from "./jobs/rollout-settings";
import { muted, textLink, panel, Status, problem } from "./changes/shared";
const place = (r: MapDevice) => r.site || "Unassigned";
function MapView({ devices, links }: { devices: MapDevice[]; links: DocumentedLink[] }) {
  // Fixed node coordinates keep the graph usable without a pointer. All
  // edges come from inventory records; proximity never implies connectivity.
  const rows = new Map<number, { x: number; y: number }>(),
    sites: { name: string; top: number }[] = [];
  let y = 0;
  for (const name of new Set(devices.map(place))) {
    const members = devices.filter((d) => place(d) === name);
    sites.push({ name, top: y });
    y += 42;
    members.forEach((d, i) => rows.set(d.id, { x: 14 + (i % 3) * 265, y: y + Math.floor(i / 3) * 124 }));
    y += Math.ceil(members.length / 3) * 124;
  }
  return (
    <div
      role="region"
      aria-label="Site map. Scroll horizontally to see all devices."
      tabIndex={0}
      className="overflow-auto rounded-lg border bg-muted/25 max-h-[65vh] outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className="relative min-w-[796px]" style={{ height: y }}>
        {sites.map((s) => (
          <h2
            className="absolute left-0 w-max min-w-full whitespace-nowrap border-t px-4 py-2 font-semibold"
            key={s.name}
            style={{ top: s.top }}
          >
            {s.name}
          </h2>
        ))}
        <svg className="absolute inset-0 pointer-events-none" width="796" height={y} aria-hidden="true">
          {links.map((l) => {
            const a = rows.get(l.a)!,
              b = rows.get(l.b)!;
            return (
              <path
                key={`${l.a}:${l.b}`}
                d={`M${a.x + 102} ${a.y + 80} V${a.y + 100} H${b.x - 8} V${b.y + 100} H${b.x + 102} V${b.y + 80}`}
                fill="none"
                stroke="currentColor"
                className="text-primary"
                strokeWidth="2"
              />
            );
          })}
        </svg>
        {devices.map((d) => {
          const p = rows.get(d.id)!;
          return (
            <Link
              key={d.id}
              href={`/routers/${d.id}`}
              style={{ top: p.y, left: p.x }}
              className={
                "absolute rounded-lg border bg-card p-3 w-[216px] h-[84px] hover:border-primary focus-visible:ring-2 ring-primary " +
                (d.affected ? "border-primary" : "")
              }
            >
              <span className="block font-semibold truncate">{d.name}</span>
              <span className="block truncate text-xs">{d.address}</span>
              <span className="text-xs">
                {d.health}
                {d.affected ? " · Affected" : ""}
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
function Document({ devices, refresh }: { devices: MapDevice[]; refresh: () => void }) {
  const [a, first] = useState(devices[0]?.id),
    [b, second] = useState(0),
    [action, mode] = useState<TopologyEdit["action"]>("site"),
    [label, write] = useState(""),
    [message, msg] = useState(""),
    [busy, spin] = useState(false);
  const save = async () => {
    spin(true);
    try {
      await editTopology({ action, a, b: action === "site" ? undefined : b, label });
      write("");
      msg("Inventory updated.");
      refresh();
    } catch (e) {
      msg(problem(e));
    } finally {
      spin(false);
    }
  };
  const options = devices.map((d) => (
    <option key={d.id} value={d.id}>
      {d.name} · {d.address}
    </option>
  ));
  return (
    <details className={panel}>
      <summary className="cursor-pointer font-semibold">Document sites & connections</summary>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          Action
          <select
            className={selectClass}
            value={action}
            onChange={(e) => {
              mode(e.target.value as TopologyEdit["action"]);
              write("");
              msg("");
            }}
          >
            <option value="site">Assign site</option>
            <option value="link">Add or update link</option>
            <option value="unlink">Remove link</option>
          </select>
        </label>
        <label>
          Device
          <select className={selectClass} value={a} onChange={(e) => first(+e.target.value)}>
            {options}
          </select>
        </label>
        {action !== "site" && (
          <label>
            Other endpoint
            <select className={selectClass} value={b} onChange={(e) => second(+e.target.value)}>
              <option value="0">Select a device</option>
              {options}
            </select>
          </label>
        )}
        {action !== "unlink" && (
          <label>
            {action === "site" ? "Site name (blank clears site)" : "Connection label"}
            <Input maxLength={64} value={label} onChange={(e) => write(e.target.value)} />
          </label>
        )}
      </div>
      <Button
        disabled={
          busy || !a || (action !== "site" && (!b || b === a)) || (action === "link" && !label.trim())
        }
        onClick={save}
      >
        {action === "unlink" ? "Remove connection" : "Save inventory"}
      </Button>
      <p role="status">{message}</p>
    </details>
  );
}
export default function Topology() {
  const { user } = useAuth(),
    params = new URLSearchParams(useSearch());
  const chosen = new Set((params.get("devices") ?? "").split(",").map(Number).filter(Boolean));
  const { data, isError, refetch } = useQuery({
    queryKey: ["topology", user?.id, user?.accessRevision],
    queryFn: () => getTopology(),
    refetchInterval: 30000,
  });
  const [q, search] = useState(""),
    [site, select] = useState(""),
    [health, filter] = useState(""),
    [affected, restrict] = useState(chosen.size > 0),
    [map, show] = useState(() => window.innerWidth >= 768);
  if (isError)
    return (
      <p role="alert">
        Inventory is unavailable.{" "}
        <Button variant="outline" onClick={() => refetch()}>
          Retry
        </Button>
      </p>
    );
  if (!data) return <p role="status">Loading managed inventory…</p>;
  const devices = data.devices.map((d) => ({ ...d, affected: chosen.size ? chosen.has(d.id) : d.affected }));
  const visible = devices.filter(
    (d) =>
      (!affected || d.affected) &&
      (!site || site === place(d)) &&
      (!health || health === d.health) &&
      `${d.name} ${d.address} ${d.site}`.toLowerCase().includes(q.toLowerCase()),
  );
  const byId = new Map(visible.map((d) => [d.id, d]));
  const links = data.links.filter((l) => byId.has(l.a) && byId.has(l.b));
  return (
    <div className="space-y-5 min-w-0 break-words">
      <header>
        <h1 className="flex items-center gap-3 text-3xl font-bold">
          <MapPinned className="text-primary size-7" />
          Topology
        </h1>
        <p className={"mt-1 " + muted}>
          Managed inventory and documented connections only. Reachability reflects saved checks from the last
          hour.
        </p>
      </header>
      <section className={panel}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <label>
            Search inventory
            <Input value={q} onChange={(e) => search(e.target.value)} placeholder="Device, address or site" />
          </label>
          <label className="min-w-0">
            Site
            <select className={selectClass} value={site} onChange={(e) => select(e.target.value)}>
              <option value="">All sites</option>
              {[...new Set(devices.map(place))].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            Health
            <select className={selectClass} value={health} onChange={(e) => filter(e.target.value)}>
              <option value="">Any health</option>
              {[...new Set(devices.map((d) => d.health))].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap justify-between gap-3 items-center">
          <div className="flex gap-2">
            <Button variant={map ? "default" : "outline"} aria-pressed={map} onClick={() => show(true)}>
              Map
            </Button>
            <Button variant={!map ? "default" : "outline"} aria-pressed={!map} onClick={() => show(false)}>
              List
            </Button>
          </div>
          {(!user?.scoped || chosen.size > 0) && (
            <label className="flex gap-2 min-h-10 items-center">
              <input type="checkbox" checked={affected} onChange={(e) => restrict(e.target.checked)} />
              Affected only · {chosen.size ? "this proposal" : "open changes"}
            </label>
          )}
        </div>
        <p role="status" className={muted}>
          {visible.length} devices · {links.length} documented connections
        </p>
        {visible.length === 0 ? (
          <p>No matching devices.</p>
        ) : map && visible.length <= 150 ? (
          <MapView devices={visible} links={links} />
        ) : (
          <>
            {map && <p>Showing the list. Narrow the selection to 150 devices for the map.</p>}
            {[...new Set(visible.map(place))].map((s) => (
              <section key={s}>
                <h2 className="font-semibold mb-2 wrap-anywhere">{s}</h2>
                {visible
                  .filter((d) => place(d) === s)
                  .map((d) => (
                    <Link
                      className="flex flex-wrap gap-2 justify-between border-t py-3 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
                      href={`/routers/${d.id}`}
                      key={d.id}
                    >
                      <span>
                        {d.name} · {d.address}
                        {d.affected ? " · Affected" : ""}
                      </span>
                      <Status state={d.health} />
                    </Link>
                  ))}
              </section>
            ))}
          </>
        )}
        <h2 className="font-semibold">Documented connections</h2>
        {!links.length && <p className={muted}>No links documented between these devices.</p>}
        {links.map((l) => (
          <p key={`${l.a}:${l.b}`}>
            <Link className={textLink} href={`/routers/${l.a}`}>
              {byId.get(l.a)?.name}
            </Link>{" "}
            ↔{" "}
            <Link href={`/routers/${l.b}`} className={textLink}>
              {byId.get(l.b)?.name}
            </Link>{" "}
            · {l.label}
          </p>
        ))}
      </section>
      {user?.role === "admin" && devices.length > 0 && (
        <Document devices={devices} refresh={() => void refetch()} />
      )}
    </div>
  );
}
