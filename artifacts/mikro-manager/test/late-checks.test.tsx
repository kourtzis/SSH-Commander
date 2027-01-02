import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route } from "wouter";
import { AttentionList } from "@/components/fleet/health-lists";
import { AuthContext } from "@/contexts/auth-context";
import Dashboard from "@/pages/dashboard";
import { formatDate } from "@/lib/utils";

const wait = (fn: () => void) => vi.waitFor(fn, { interval: 20, timeout: 4000 });
const text = () => document.querySelector("main")?.textContent ?? "";
const warnings = () =>
  [...document.querySelectorAll("main p[role=status]")]
    .map((el) => el.textContent)
    .filter((line) => /check/i.test(line ?? ""));

// Ten seconds either side of the limit. Each poll of a faked clock adds 20 ms.
const now = Date.parse("2026-06-01T12:00:00Z");
const fresh = new Date(now - 15 * 60000 + 10000).toISOString();
const old = new Date(now - 15 * 60000 - 10000).toISOString();
const late = `Device checks are late or have stopped. The last one was ${formatDate(old)}. A device that went offline after that is not in Outages.`;
const never =
  "No device check is recorded yet, so it is not known which devices are offline. Checks normally run every 5 minutes.";

let root: Root;
let reads: string[];
// No outage is listed in either place, which is exactly when a stopped check is easy to miss.
// "clock" is the server's own time. Without it the API is one that does not send it yet.
function open(path: string, devices: number, lastCheckAt?: string | null, clock?: () => number) {
  reads = [];
  vi.stubGlobal("fetch", async (raw: string) => {
    const url = new URL(raw, location.origin);
    reads.push(url.pathname);
    const serverTime = clock && new Date(clock()).toISOString();
    if (url.pathname === "/api/fleet/issues") return Response.json({ items: [], total: 0, unread: 0, lastCheckAt, serverTime });
    if (url.pathname === "/api/fleet/summary")
      return Response.json({
        preferences: { days: 7, widgets: [] },
        counts: { prompts: 0, failures: 0, drift: 0, outages: 0, backups: 0, upgrades: 0 },
        devices, groups: 0, active: 0, snippets: 0, knownFirmware: 0, protectedDevices: 0,
        trend: [], activity: [], frequent: [], upcoming: [],
        lastCheckAt, serverTime,
      });
    return Response.json({ items: [], page: 1, pages: 1, total: 0, checked: 0, attention: 0 });
  });
  history.replaceState(null, "", path);
  root = createRoot(document.body.appendChild(document.createElement("main")));
  root.render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthContext.Provider value={{ user: { id: 1, role: "operator" } } as never}>
        <Route path="/" component={Dashboard} />
        <Route path="/attention/:kind" component={AttentionList} />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(now);
});
afterEach(() => {
  root?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const places = [
  { place: "dashboard", path: "/", endpoint: "/api/fleet/summary", zero: "0Outages" },
  { place: "Outages page", path: "/attention/outages?days=7", endpoint: "/api/fleet/issues", zero: "Outages (0)" },
];
for (const { place, path, endpoint, zero } of places) {
  it.each([
    ["nothing just inside the limit", 3, fresh, []],
    ["the last check just outside the limit", 3, old, [late]],
    ["that a fleet was never checked", 3, null, [never]],
    // An empty fleet, and a server that does not send the field yet.
    ["nothing for an empty fleet", 0, undefined, []],
    ["nothing when the server does not say", 3, undefined, []],
  ])(`${place} says %s`, async (_name, devices, lastCheckAt, expected) => {
    open(path, devices, lastCheckAt);
    await wait(() => expect(text()).toContain(zero));
    expect(warnings()).toEqual(expected);
    if (!devices && path === "/") expect(text()).toContain("No managed devices yet.");
  });

  it(`${place} warns while it stays open and checks have stopped`, async () => {
    open(path, 3, fresh);
    await wait(() => expect(text()).toContain(zero));
    expect(warnings()).toEqual([]);
    // The next refresh returns exactly the same answer.
    vi.advanceTimersByTime(30000);
    await wait(() => expect(warnings()).toEqual([late.replace(formatDate(old), formatDate(fresh))]));
    expect(reads.filter((read) => read === endpoint)).toHaveLength(2);
  });

  it.each([
    ["an hour ahead", 60],
    ["an hour behind", -60],
  ])(`${place} goes by the server's time when this computer is %s`, async (_name, minutes) => {
    const ahead = minutes * 60000;
    vi.setSystemTime(now + ahead);
    for (const [lastCheckAt, expected] of [
      [fresh, []],
      [old, [late]],
      [null, [never]],
    ] as const) {
      open(path, 3, lastCheckAt, () => now);
      await wait(() => expect(text()).toContain(zero));
      expect(warnings()).toEqual(expected);
      root.unmount();
      document.body.replaceChildren();
    }

    // Checks stop while the page stays open. Both clocks move on together.
    open(path, 3, fresh, () => Date.now() - ahead);
    await wait(() => expect(text()).toContain(zero));
    expect(warnings()).toEqual([]);
    vi.advanceTimersByTime(30000);
    await wait(() => expect(warnings()).toEqual([late.replace(formatDate(old), formatDate(fresh))]));
    expect(reads.filter((read) => read === endpoint)).toHaveLength(2);
  });
}
