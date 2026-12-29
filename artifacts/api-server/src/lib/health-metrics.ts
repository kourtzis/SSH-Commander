import type { HealthMetric, InterfaceReading } from "@workspace/api-zod";
// This is a fixed read-only request, never assembled from user or device input.
// RouterOS releases expose different sensors. Isolate each optional field so
// missing capabilities do not turn an entire observation into a false zero.
const readings = {
  cpu: ["CPU load", "%", "/system resource get cpu-load"],
  memory: ["Free memory", " bytes", "/system resource get free-memory"],
  memoryTotal: ["Total memory", " bytes", "/system resource get total-memory"],
  disk: ["Free storage", " bytes", "/system resource get free-hdd-space"],
  diskTotal: ["Total storage", " bytes", "/system resource get total-hdd-space"],
  os: ["RouterOS", "", "/system resource get version"],
  firmware: ["Board firmware", "", "/system routerboard get current-firmware"],
  available: ["Bundled firmware", "", "/system routerboard get upgrade-firmware"],
  temperature: ["Temperature", " °C", '/system health get [find where name="temperature"] value'],
  cpuTemperature: ["CPU temperature", " °C", '/system health get [find where name="cpu-temperature"] value'],
  boardTemperature: ["Board temperature", " °C", '/system health get [find where name="board-temperature1"] value'],
  voltage: ["Voltage", " V", '/system health get [find where name="voltage"] value'],
  poolUsed: ["Pool addresses used", "", "/ip pool used print count-only"],
  tunnels: [
    "Enabled tunnels",
    "",
    '/interface print count-only where disabled=no and (type~"tunnel|gre|ipip|eoip|l2tp|sstp|pptp|ovpn|wireguard")',
  ],
  tunnelDown: [
    "Tunnels not running",
    "",
    '/interface print count-only where disabled=no and running=no and (type~"tunnel|gre|ipip|eoip|l2tp|sstp|pptp|ovpn|wireguard")',
  ],
  routes: ["Active IPv4 routes", "", "/ip route print count-only where active=yes"],
  inactive: ["Inactive enabled routes", "", "/ip route print count-only where active=no and disabled=no"],
  certificates: ["Certificates", "", "/certificate print count-only"],
} as const;
export const metricNames = [
  ...Object.values(readings).map(([name]) => name),
  "Address pool utilization",
  "Nearest certificate expiry",
];
const guarded = (statement: string) => `:do { ${statement} } on-error={ :put "MM:unsupported" }`;
export const metricRequest = [
  ...Object.entries(readings).map(([key, [, , expression]]) =>
    guarded(`:put ("MM:${key}=" . [${expression}])`),
  ),
  guarded(
    ':local n 0; :foreach i in=[/interface find] do={ :if ($n < 64) do={ :put ("MM:if=" . [/interface get $i name] . "|" . [/interface get $i running] . "|" . [/interface get $i rx-error] . "|" . [/interface get $i tx-error]); :set n ($n + 1) } }',
  ),
  guarded(
    ':local n 0; :foreach p in=[/ip pool find] do={ :set n ($n + 1); :if ($n <= 64) do={ :put ("MM:ranges=" . [:tostr [/ip pool get $p ranges]]) } }; :put ("MM:pools=" . $n)',
  ),
  guarded(
    ':local n 0; :foreach c in=[/certificate find] do={ :if ($n < 128) do={ :put ("MM:expiry=" . [/certificate get $c expires-after]); :set n ($n + 1) } }',
  ),
].join("; ");
function number(value: string) {
  return /^\d+(\.\d+)?$/.test(value) && Number.isFinite(Number(value)) ? Number(value) : undefined;
}
function address(v: string) {
  const parts = v.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return NaN;
  return parts.reduce((sum, x) => sum * 256 + Number(x), 0);
}
function capacity(line: string) {
  return line.split(/[,;]/).reduce((sum, block) => {
    const [a, b = a] = block.trim().split("-");
    const n = address(b) - address(a) + 1;
    return sum + (n > 0 ? n : NaN);
  }, 0);
}
function expiry(value: string) {
  // The RouterOS CLI can print a clock after the week/day components
  // instead of the equivalent h/m/s suffixes. Both forms share group order.
  const m = value.includes(":")
    ? value.match(/^(?:(\d+)w)?(?:(\d+)d)?([01]?\d|2[0-3]):([0-5]\d):([0-5]\d)$/)
    : value.match(/^(?:(\d+)w)?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m || !value) return NaN;
  return (
    Number(m[1] || 0) * 604800 +
    Number(m[2] || 0) * 86400 +
    Number(m[3] || 0) * 3600 +
    Number(m[4] || 0) * 60 +
    Number(m[5] || 0)
  );
}
export function parseMetrics(output: string) {
  const fields = new Map<string, string>(),
    interfaces: InterfaceReading[] = [];
  const pools: number[] = [],
    expiries: number[] = [];
  for (const line of output.slice(0, 65536).split(/\r?\n/)) {
    const m = line.trim().match(/^MM:(\w{1,24})=([^\x00-\x1f]{1,1500})$/);
    if (!m) continue;
    const [, key, raw] = m,
      v = raw.trim();
    if (key === "if" && interfaces.length < 64) {
      const parts = v.split("|");
      if (parts.length !== 4 || !parts[0] || parts[0].length > 100) continue;
      const [name, running, rx, tx] = parts;
      interfaces.push({
        name,
        running: ["true", "yes"].includes(running)
          ? true
          : ["false", "no"].includes(running)
            ? false
            : undefined,
        rxErrors: number(rx),
        txErrors: number(tx),
      });
    } else if (key === "expiry") expiries.push(expiry(v));
    else if (key === "ranges") pools.push(capacity(v));
    else if (v) fields.set(key, v);
  }
  const metrics: HealthMetric[] = [];
  for (const [key, [name, unit]] of Object.entries(readings)) {
    const val = fields.get(key);
    if (!val) continue;
    if (
      ["os", "firmware", "available"].includes(key)
        ? /^[0-9][a-zA-Z0-9() ._+-]{0,60}$/.test(val)
        : number(val) !== undefined
    )
      metrics.push({ name, value: val + unit });
  }
  const total = pools.reduce((a, b) => a + b, 0),
    used = number(fields.get("poolUsed") ?? "");
  if (total > 0 && pools.length === number(fields.get("pools") ?? "") && used !== undefined && used <= total)
    metrics.push({
      name: "Address pool utilization",
      value: `${used} / ${total} (${((used / total) * 100).toFixed(1)}%)`,
    });
  if (
    expiries.length &&
    expiries.length === number(fields.get("certificates") ?? "") &&
    expiries.every(Number.isFinite)
  )
    metrics.push({
      name: "Nearest certificate expiry",
      value: `${Math.floor(Math.min(...expiries) / 3600)} h remaining at capture`,
    });
  return { metrics, interfaces };
}
export const supported = (r: { vendor: string | null; osVersion: string | null }) =>
  /mikrotik/i.test(r.vendor ?? "") || /routeros/i.test(r.osVersion ?? "");
export const delayMinutes = (interval: number, failures: number) =>
  Math.min(360, interval * 2 ** Math.min(failures, 5));
