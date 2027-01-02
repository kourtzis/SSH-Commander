import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route } from "wouter";
import { AttentionList } from "@/components/fleet/health-lists";
import { AuthContext } from "@/contexts/auth-context";
import DeviceOverview from "@/pages/device-overview";
import { formatDate, isStaleCheck } from "@/lib/utils";

const wait = (fn: () => void) => vi.waitFor(fn, { interval: 20, timeout: 4000 });
const text = () => document.querySelector("main")?.textContent ?? "";
// Headings and device names in the order that they are on the page.
const outline = () =>
  [...document.querySelectorAll("main h2, main a > p:first-child")].map((el) => el.textContent);
const button = (name: string) =>
  [...document.querySelectorAll("main button")].find((b) => b.textContent?.trim() === name) as HTMLButtonElement;
const byAge = "Oldest last successful capture first, then name.";
const byName = "Sorted by name. The date shown is when the device was added, not a backup.";

const byStart = "Oldest outage start first, then name. Devices with no recorded start come after these.";
const unknownStart =
  "Sorted by name. Only the time of the latest check is known, not when the outage started.";
const byDrift = "Oldest drift start first, then name. Differences with no recorded start come after these.";
const unknownDrift =
  "Sorted by name. These differences were found before start times were saved. Only the time of the latest check is known.";
const notChecked = "Not checked in the last 15 minutes. The device may be back online.";

type Row = {
  title: string;
  at: string;
  neverBackedUp?: boolean;
  outageStartedAt?: string | null;
  driftStartedAt?: string | null;
};
let root: Root;
let requests: string[];
// "clock" is the server's own time. Without it the API is one that does not send it yet.
function open(path: string, rows: Row[], clock?: () => number) {
  requests = [];
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("fetch", async (url: string) => {
    const params = new URL(url, location.origin).searchParams;
    requests.push(params.toString());
    const offset = Number(params.get("offset"));
    const kind = params.get("kind");
    const items = rows.slice(offset, offset + 25).map((row, i) => ({
      key: `${kind}:${offset + i}`,
      kind,
      detail:
        kind === "outages"
          ? "Last check unreachable: 192.0.2.9"
          : kind === "drift"
            ? "Branch · Revision 2 · Configuration differs"
            : row.neverBackedUp
              ? "No successful backup · added"
              : "Last successful backup",
      href: "/backups?device=1",
      ...row,
    }));
    const serverTime = clock && new Date(clock()).toISOString();
    return Response.json({ items, total: rows.length, unread: rows.length, serverTime });
  });
  history.replaceState(null, "", path);
  root = createRoot(document.body.appendChild(document.createElement("main")));
  root.render(
    <QueryClientProvider client={new QueryClient()}>
      <Route path="/attention/:kind" component={AttentionList} />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  root?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const late = (n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({
    title: `Late ${i + 1}`,
    at: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    neverBackedUp: false,
  }));
const added = (n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({ title: `New ${i + 1}`, at: "2020-05-05T12:00:00Z", neverBackedUp: true }));
const titles = (rows: Row[], from = 0, to?: number) => rows.slice(from, to).map((row) => row.title);

it("says which order is used and separates devices that were never backed up on every page", async () => {
  const rows = [...late(27), ...added(25)];
  open("/attention/backups?days=7", rows);
  await wait(() => expect(text()).toContain("Overdue backups (52)"));
  // The server ranks and pages. The browser shows its rows as they come.
  expect(outline()).toEqual(["Overdue", ...titles(rows, 0, 25)]);
  expect(text()).toContain(byAge);
  expect(text()).toContain("Devices that were never backed up come after these.");
  expect(text()).not.toContain(byName);
  expect(text()).toContain("1–25 of 52");
  button("Next").click();
  await wait(() => expect(text()).toContain("26–50 of 52"));
  expect(outline()).toEqual(["Overdue", "Late 26", "Late 27", "Never backed up", ...titles(rows, 27, 50)]);
  expect(text()).toContain(byAge);
  expect(text()).toContain(byName);
  expect(text()).toContain("No successful backup · added · May 5, 2020");
  button("Next").click();
  await wait(() => expect(text()).toContain("51–52 of 52"));
  expect(outline()).toEqual(["Never backed up", "New 24", "New 25"]);
  expect(text()).not.toContain(byAge);
  expect(button("Next").disabled).toBe(true);
  expect(requests).toEqual([0, 25, 50].map((offset) => `kind=backups&days=7&offset=${offset}`));
});

it("shows each outage start and separates devices without one on every page", async () => {
  const checkedAt = "2026-06-01T12:00:00Z";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(checkedAt);
  const offline = (title: string, n: number, start: (i: number) => string | null): Row[] =>
    Array.from({ length: n }, (_, i) => ({ title: `${title} ${i + 1}`, at: checkedAt, outageStartedAt: start(i) }));
  const rows = [
    ...offline("Down", 27, (i) => new Date(2026, 0, i + 1, 8, 30).toISOString()),
    ...offline("Unknown", 25, () => null),
  ];
  const lines = () => [...document.querySelectorAll("main a > p:last-child")].map((el) => el.textContent);
  const check = `Last check unreachable: 192.0.2.9 · ${formatDate(checkedAt)}`;
  open("/attention/outages?days=7", rows);
  await wait(() => expect(text()).toContain("Outages (52)"));
  expect(outline()).toEqual(["Outage start recorded", ...titles(rows, 0, 25)]);
  expect(text()).toContain(byStart);
  expect(text()).not.toContain(unknownStart);
  expect(lines()[0]).toBe(`Outage started Jan 1, 2026 08:30:00 · ${check}`);
  button("Next").click();
  await wait(() => expect(text()).toContain("26–50 of 52"));
  expect(outline()).toEqual(["Outage start recorded", "Down 26", "Down 27", "No recorded outage start", ...titles(rows, 27, 50)]);
  expect(text()).toContain(unknownStart);
  // Only the two devices with a saved start get one. The rest never borrow the check time.
  expect(lines()).toEqual([
    `Outage started Jan 26, 2026 08:30:00 · ${check}`,
    `Outage started Jan 27, 2026 08:30:00 · ${check}`,
    ...Array(23).fill(`Outage start not recorded · ${check}`),
  ]);
  button("Next").click();
  await wait(() => expect(text()).toContain("51–52 of 52"));
  expect(outline()).toEqual(["No recorded outage start", "Unknown 24", "Unknown 25"]);
  expect(text()).not.toContain(byStart);
  expect(text()).not.toContain("Not checked");
});

it("shows when each difference was first found and separates those without a start on every page", async () => {
  const checkedAt = "2026-06-01T12:00:00Z";
  const differs = (title: string, n: number, start: (i: number) => string | null): Row[] =>
    Array.from({ length: n }, (_, i) => ({ title: `${title} ${i + 1}`, at: checkedAt, driftStartedAt: start(i) }));
  const rows = [
    ...differs("Drifted", 27, (i) => new Date(2026, 0, i + 1, 8, 30).toISOString()),
    ...differs("Unknown", 25, () => null),
  ];
  const lines = () => [...document.querySelectorAll("main a > p:last-child")].map((el) => el.textContent);
  const check = `Branch · Revision 2 · Configuration differs · Latest check ${formatDate(checkedAt)}`;
  open("/attention/drift?days=7", rows);
  await wait(() => expect(text()).toContain("Configuration drift (52)"));
  expect(outline()).toEqual(["Drift start recorded", ...titles(rows, 0, 25)]);
  expect(text()).toContain("The start is the first check that found the current difference.");
  expect(text()).toContain(byDrift);
  expect(text()).not.toContain(unknownDrift);
  expect(lines()[0]).toBe(`Drift started Jan 1, 2026 08:30:00 · ${check}`);
  button("Next").click();
  await wait(() => expect(text()).toContain("26–50 of 52"));
  expect(outline()).toEqual([
    "Drift start recorded",
    "Drifted 26",
    "Drifted 27",
    "No recorded drift start",
    ...titles(rows, 27, 50),
  ]);
  expect(text()).toContain(unknownDrift);
  // Only the two devices with a saved start get one. The rest never borrow the check time.
  expect(lines()).toEqual([
    `Drift started Jan 26, 2026 08:30:00 · ${check}`,
    `Drift started Jan 27, 2026 08:30:00 · ${check}`,
    ...Array(23).fill(`Drift start not recorded · ${check}`),
  ]);
  button("Next").click();
  await wait(() => expect(text()).toContain("51–52 of 52"));
  expect(outline()).toEqual(["No recorded drift start", "Unknown 24", "Unknown 25"]);
  expect(text()).not.toContain(byDrift);
  expect(text()).not.toMatch(/Outage|Not checked/);
});

it("counts a check as stale only when it is older than 15 minutes", () => {
  const checkedAt = "2026-06-01T12:00:00.000Z";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime("2026-06-01T12:15:00.000Z");
  expect(isStaleCheck(checkedAt)).toBe(false);
  vi.setSystemTime("2026-06-01T12:15:00.001Z");
  expect(isStaleCheck(checkedAt)).toBe(true);
  expect(isStaleCheck(null)).toBe(false);
  // The server's time wins over the local clock, whichever of them is later.
  for (const local of ["2026-06-01T11:00:00Z", "2026-06-01T13:30:00Z"]) {
    vi.setSystemTime(local);
    expect(isStaleCheck(checkedAt, "2026-06-01T12:15:00.000Z")).toBe(false);
    expect(isStaleCheck(checkedAt, "2026-06-01T12:15:00.001Z")).toBe(true);
    expect(isStaleCheck(undefined, "2026-06-01T12:15:00.001Z")).toBe(false);
  }
});

// Ten seconds either side of the limit. Each poll of a faked clock adds 20 ms.
const now = Date.parse("2026-06-01T12:00:00Z");
const fresh = new Date(now - 15 * 60000 + 10000).toISOString();
const old = new Date(now - 15 * 60000 - 10000).toISOString();

it("says which outages were not checked recently, with and without a recorded start", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  const startedAt = "2026-05-01T12:00:00Z";
  const rows: Row[] = [
    { title: "Started, old check", at: old, outageStartedAt: startedAt },
    { title: "Started, fresh check", at: fresh, outageStartedAt: startedAt },
    { title: "No start, fresh check", at: fresh, outageStartedAt: null },
    { title: "No start, old check", at: old, outageStartedAt: null },
  ];
  open("/attention/outages?days=7", rows);
  await wait(() => expect(text()).toContain("Outages (4)"));
  // The server's order and count stay as they are.
  expect(outline()).toEqual([
    "Outage start recorded",
    "Started, old check",
    "Started, fresh check",
    "No recorded outage start",
    "No start, fresh check",
    "No start, old check",
  ]);
  const links = [...document.querySelectorAll("main a[href='/backups?device=1']")];
  expect(links.map((el) => el.textContent?.includes(notChecked))).toEqual([true, false, false, true]);
  // The saved result and its time stay on the row, and nothing says that it is offline now.
  expect(links[0].textContent).toContain(`Last check unreachable: 192.0.2.9 · ${formatDate(old)}`);
  expect(text()).not.toMatch(/offline/i);
});

it("marks a row while the page stays open and checks have stopped", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(now);
  open("/attention/outages?days=7", [{ title: "Down", at: fresh, outageStartedAt: null }]);
  await wait(() => expect(text()).toContain("Outages (1)"));
  expect(text()).not.toContain(notChecked);
  // The next refresh returns exactly the same row.
  vi.advanceTimersByTime(30000);
  await wait(() => expect(text()).toContain(notChecked));
  expect(requests).toHaveLength(2);
});

const wrongClocks = [
  ["an hour ahead", 60 * 60000],
  ["an hour behind", -60 * 60000],
] as const;
it.each(wrongClocks)("marks rows by the server's time when this computer is %s", async (_name, ahead) => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(now + ahead);
  const rows: Row[] = [
    { title: "Old check", at: old, outageStartedAt: null },
    { title: "Fresh check", at: fresh, outageStartedAt: null },
  ];
  open("/attention/outages?days=7", rows, () => Date.now() - ahead);
  const marked = () =>
    [...document.querySelectorAll("main a[href='/backups?device=1']")].map((el) => el.textContent?.includes(notChecked));
  await wait(() => expect(marked()).toEqual([true, false]));
  // Checks stop while the page stays open. Both clocks move on together.
  vi.advanceTimersByTime(30000);
  await wait(() => expect(marked()).toEqual([true, true]));
  expect(requests).toHaveLength(2);
});

it.each([
  ["has the right time and the API does not send its own", 0, false],
  ["has the right time", 0, true],
  ...wrongClocks.map(([name, ahead]) => [`is ${name}`, ahead, true] as const),
] as const)("uses the same limit on the device page when this computer %s", async (_name, ahead, sent) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const serverTime = sent ? new Date(now).toISOString() : undefined;
  for (const [lastCheckAt, stale] of [
    [fresh, false],
    [old, true],
  ] as const) {
    vi.setSystemTime(now + ahead);
    vi.stubGlobal("fetch", async (url: string) =>
      Response.json(
        url.includes("/fleet/devices/")
          ? {
              lastCheckAt,
              serverTime,
              reachable: false,
              supported: false,
              status: "disabled",
              settings: { enabled: false, intervalMinutes: 15 },
              history: [],
              outages: [],
              uptime: [],
            }
          : { id: 1, name: "Edge", ipAddress: "192.0.2.9", sshPort: 22, reachable: false, lastCheckAt, serverTime, activity: [] },
      ),
    );
    history.replaceState(null, "", "/routers/1");
    root = createRoot(document.body.appendChild(document.createElement("main")));
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthContext.Provider value={{ user: { id: 1, role: "operator" } } as never}>
          <Route path="/routers/:id" component={DeviceOverview} />
        </AuthContext.Provider>
      </QueryClientProvider>,
    );
    // The status tile and the health panel.
    await wait(() => expect(text().match(/Unreachable/g)).toHaveLength(2));
    expect(text().match(/Stale · Unreachable/g) ?? []).toHaveLength(stale ? 2 : 0);
    root.unmount();
    document.body.replaceChildren();
  }
});

it("describes no order that the server did not send", async () => {
  const plain = late(2).map(({ title, at }) => ({ title, at }));
  // Another kind, and a server from before these orders existed.
  for (const kind of ["failures", "outages", "drift", "backups"]) {
    open(`/attention/${kind}?days=7`, plain);
    await wait(() => expect(text()).toContain("(2)"));
    expect(outline()).toEqual(titles(plain));
    expect(text()).not.toMatch(/first, then name|Sorted by name|Outage start|Drift start|Latest check|Not checked/);
    root.unmount();
    document.body.replaceChildren();
  }
  open("/attention/backups?days=7", []);
  await wait(() => expect(text()).toContain("Nothing on this page."));
  expect(outline()).toEqual([]);
});
