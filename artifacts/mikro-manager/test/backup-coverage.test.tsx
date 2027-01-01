import { it, expect, vi, afterEach } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { completeSnapshot } from "../src/lib/coverage-snapshot";
import { BackupCoverage } from "../src/components/fleet/backup-coverage";

const asOf = "2026-12-29T10:00:00Z",
  lastSuccessAt = "2026-12-29T04:00:00Z",
  attemptAt = "2026-12-29T08:00:00Z";
const first = {
  id: 1,
  name: "East gateway",
  freshness: "current",
  latestFailed: true,
  lastSuccessId: 9,
  lastSuccessAt,
  attemptId: 10,
  attemptAt,
  failedAttempts: 4,
  failedDays: 3,
  openBackup: "none",
};
const rows = [
  first,
  ...Array.from({ length: 25 }, (_, i) => ({
    id: i + 2,
    name: `West ${i + 1}`,
    freshness: "never",
    latestFailed: false,
    lastSuccessId: null,
    lastSuccessAt: null,
    attemptId: null,
    attemptAt: null,
    failedAttempts: 0,
    failedDays: 0,
    openBackup: "none",
  })),
];
const overall = { total: 26, current: 1, never: 25, overdue: 0, failed: 1, repeated: 1 };
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const groups = [
  { key: "5", name: "East", counts: { total: 1, current: 1, overdue: 0, never: 0, failed: 1, repeated: 1 } },
  {
    key: "ungrouped",
    name: "Ungrouped",
    counts: { total: 25, current: 0, overdue: 0, never: 25, failed: 0, repeated: 0 },
  },
];
function result(params: URLSearchParams) {
  const group = params.get("group") ?? "all",
    status = params.get("status") ?? "all",
    page = Number(params.get("page") ?? 1);
  const matches = rows.filter(
    (row) =>
      (group === "all" || (group === "5" ? row.id === 1 : row.id !== 1)) &&
      (status === "all" ||
        (status === "failed" ? row.latestFailed : status === "repeated" ? row.failedDays > 1 : row.freshness === status)),
  );
  return {
    complete: true,
    asOf,
    days: { zone: params.get("zone") ?? zone, first: "2026-12-23", last: "2026-12-29" },
    overall,
    groups,
    group,
    status,
    page,
    pages: Math.max(1, Math.ceil(matches.length / 25)),
    total: matches.length,
    items: matches.slice((page - 1) * 25, page * 25),
  };
}

it("rejects missing, inconsistent and incomplete evidence instead of assuming coverage", () => {
  const snapshot = result(new URLSearchParams());
  const params = { group: "all", status: "all", page: 1, zone } as const;
  expect(completeSnapshot(snapshot, params)).not.toBeNull();
  for (const change of [
    { complete: false },
    { overall: undefined },
    { groups: [] },
    { total: 25 },
    { items: [first] },
    { overall: { ...overall, current: 26 } },
    { items: [{ ...first, lastSuccessId: null }, ...snapshot.items.slice(1)] },
    { overall: { ...overall, repeated: undefined } },
    { overall: { ...overall, repeated: 27 } },
    { days: undefined },
    { days: { ...snapshot.days, first: "2026-12-22" } },
    { days: { ...snapshot.days, zone: "Pacific/Kiritimati" } },
    { items: [{ ...first, failedDays: 5 }, ...snapshot.items.slice(1)] },
    { items: [{ ...first, failedAttempts: 0 }, ...snapshot.items.slice(1)] },
    { items: [{ ...first, failedDays: undefined }, ...snapshot.items.slice(1)] },
    // An API that does not say so has not said that nothing is waiting.
    { items: [{ ...first, openBackup: undefined }, ...snapshot.items.slice(1)] },
    { items: [{ ...first, openBackup: "interrupted" }, ...snapshot.items.slice(1)] },
  ]) {
    expect(completeSnapshot({ ...snapshot, ...change }, params)).toBeNull();
  }
});

it("accepts repeated failures only in the order that the page describes", () => {
  const counted = (...counts: [days: number, attempts: number][]) =>
    counts.map(([failedDays, failedAttempts], i) => ({ ...first, id: i + 1, failedDays, failedAttempts }));
  const check = (status: "repeated" | "failed", items: ReturnType<typeof counted>) => {
    const n = items.length;
    const counts = { total: n, current: n, overdue: 0, never: 0, failed: n, repeated: n };
    return completeSnapshot(
      {
        ...result(new URLSearchParams({ status })),
        overall: counts,
        groups: [{ key: "ungrouped", name: "Ungrouped", counts }],
        total: n,
        items,
      },
      { group: "all", status, page: 1, zone },
    );
  };
  expect(check("repeated", counted([7, 7], [3, 4], [3, 3], [2, 9], [2, 2], [2, 2]))).not.toBeNull();
  for (const items of [counted([2, 9], [3, 3]), counted([3, 3], [3, 4]), counted([4, 4], [2, 2], [2, 3])]) {
    expect(check("repeated", items)).toBeNull();
    // Latest failures are listed by name, so their counts can come in any order.
    expect(check("failed", items)).not.toBeNull();
  }
});

it("accepts overdue devices only with the oldest last success first", () => {
  const check = (status: "overdue" | "all", times: string[]) => {
    const n = times.length;
    const counts = { total: n, current: 0, overdue: n, never: 0, failed: n, repeated: n };
    return completeSnapshot(
      {
        ...result(new URLSearchParams({ status })),
        overall: counts,
        groups: [{ key: "ungrouped", name: "Ungrouped", counts }],
        pages: 1,
        total: n,
        items: times.map((lastSuccessAt, i) => ({ ...first, id: i + 1, freshness: "overdue", lastSuccessAt })),
      },
      { group: "all", status, page: 1, zone },
    );
  };
  const [oldest, older, late] = ["2026-09-29T04:00:00.000Z", "2026-12-20T04:00:00.000Z", "2026-12-28T09:00:00.000Z"];
  expect(check("overdue", [oldest, older, older, late])).not.toBeNull();
  // The same instant in another zone is an equal time, whatever the text says.
  expect(check("overdue", [older, "2026-12-20T02:00:00-02:00", older])).not.toBeNull();
  for (const times of [
    [late, oldest],
    [oldest, late, older],
    [older, late, late, oldest],
    [older, "2026-12-20T03:59:59.999Z"],
  ]) {
    expect(check("overdue", times)).toBeNull();
    // The full list is in name order, so its times can come in any order.
    expect(check("all", times)).not.toBeNull();
  }
});

let root: Root;
afterEach(() => {
  root?.unmount();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
const wait = (fn: () => void) => vi.waitFor(fn, { interval: 20, timeout: 4000 });
const text = () => document.querySelector("main")?.textContent ?? "";
const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click();
const names = () =>
  [...document.querySelectorAll('ul[aria-label="Matching devices"] > li')].map(
    (row) => row.querySelector("p")!.textContent,
  );
const button = (name: string) =>
  [...document.querySelectorAll("main button")].find((b) => b.textContent?.trim() === name)!;
function choose(index: number, value: string) {
  const select = document.querySelectorAll<HTMLSelectElement>("main select")[index];
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}
it("navigates between group filters, pages, retained history and failed attempts without writes or stale coverage", async () => {
  vi.resetModules();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "EventSource",
    class {
      close() {}
      addEventListener() {}
      removeEventListener() {}
    },
  );
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const writes: string[] = [],
    records: string[] = [];
  let mode = "normal";
  let releasePartial!: () => void;
  const partialResponse = new Promise<void>((resolve) => {
    releasePartial = resolve;
  });
  const recordLink = (id: number) =>
    Array.from(document.querySelectorAll<HTMLAnchorElement>("main a")).find(
      (el) => el.getAttribute("href") === `/backups?device=1&backup=${id}`,
    );
  vi.stubGlobal("fetch", async (path: string, opts?: RequestInit) => {
    const url = new URL(path, location.origin);
    const key = url.pathname;
    if (opts?.method && opts.method !== "GET") writes.push(key);
    if (key === "/api/auth/me")
      return Response.json({ id: 7, role: "operator", username: "fixture", createdAt: asOf });
    if (key === "/api/backups/coverage") {
      if (mode === "error") return Response.json({ error: "private-fixture" }, { status: 503 });
      if (mode === "partial") await partialResponse;
      return Response.json({ ...result(url.searchParams), complete: mode === "normal" });
    }
    if (key === "/api/routers") return Response.json([{ id: 1, name: first.name }]);
    if (key === "/api/backups") {
      records.push(url.searchParams.get("routerId") ?? "all");
      return Response.json({ total: 0, items: [] });
    }
    if (key === "/api/backups/10" || key === "/api/backups/9") {
      const failed = key.endsWith("10");
      return Response.json({
        routerName: first.name,
        createdAt: attemptAt,
        status: failed ? "failed" : "success",
        content: "Saved version",
        errorMessage: "Example failure",
      });
    }
    return Response.json([]);
  });
  history.replaceState(null, "", "/backups");
  const [{ default: App }] = await Promise.all([import("../src/App"), import("../src/pages/backups")]);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<App />);
  await wait(() => expect(text()).toContain("Config Backups"));
  click('main a[href="/backups?tab=coverage"]');
  await wait(() => expect(text()).toContain("26 matching"));
  expect(text()).not.toContain("Run Backup");
  button("Next").click();
  await wait(() => expect(text()).toContain("West 25"));
  expect(text()).not.toContain("East gateway");
  click('button[aria-label="Filter devices by East"]');
  await wait(() => expect(text()).toContain("1 matching · Page 1"));
  choose(1, "failed");
  await wait(() => {
    expect(document.querySelectorAll<HTMLSelectElement>("main select")[1]?.value).toBe("failed");
    expect(recordLink(9)?.getAttribute("aria-label")).toContain("East gateway");
  });
  choose(1, "repeated");
  await wait(() => expect(text()).toContain("Last 7 days: 4 failed attempts on 3 days"));
  expect(location.search).toContain("status=repeated");
  expect(text()).toContain(`covers Dec 23 to Dec 29, 2026 (${zone}), including today`);
  expect(text()).toContain("cannot show whether the failures happened in a row");
  expect(text()).not.toMatch(/Example failure|streak|consecutive/);
  choose(1, "failed");
  await wait(() => expect(location.search).toContain("status=failed"));
  await wait(() => expect(recordLink(9)).toBeTruthy());
  const filtered = location.pathname + location.search;
  recordLink(10)!.click();
  await wait(() => expect(document.body.textContent).toContain("Example failure"));
  expect(records).toContain("1");
  expect(document.body.textContent).not.toContain("Start Backup");
  history.pushState(null, "", filtered);
  await wait(() => expect(text()).toContain("1 matching · Page 1"));
  recordLink(9)!.click();
  await wait(() => expect(document.body.textContent).toContain("Saved version"));
  history.pushState(null, "", filtered);
  await wait(() => expect(text()).toContain("1 matching · Page 1"));
  choose(0, "ungrouped");
  await wait(() => expect(text()).toContain("No devices match"));
  choose(1, "all");
  await wait(() => expect(text()).toContain("25 matching"));
  expect(text()).not.toContain("East gateway");
  // Nothing saved is not proof that nothing failed, so no zero is claimed.
  expect(text()).not.toContain("Last 7 days");
  mode = "error";
  button("Refresh").click();
  await wait(() => expect(text()).toContain("Coverage unavailable"));
  expect(text()).not.toMatch(/25 matching|Whole fleet|private-fixture/);
  mode = "partial";
  button("Refresh").click();
  await wait(() => expect(text()).toContain("Reading backup coverage"));
  releasePartial();
  await wait(() => expect(text()).toContain("Coverage unavailable"));
  expect(text()).not.toContain("Whole fleet");
  mode = "normal";
  button("Refresh").click();
  await wait(() => expect(text()).toContain("25 matching"));
  expect(writes).toEqual([]);
}, 60000);

it("says which order is used and follows the server when a count changes between pages", async () => {
  const named = Array.from({ length: 26 }, (_, i) => ({
    ...first,
    id: i + 1,
    name: `Site ${String(i + 1).padStart(2, "0")}`,
    failedAttempts: 2,
    failedDays: 2,
  }));
  const counts = { total: 26, current: 26, overdue: 0, never: 0, failed: 26, repeated: 26 };
  // The server ranks the devices. Site 20 is the worst, and the rest are equal.
  let ranked = [{ ...named[19], failedAttempts: 6, failedDays: 5 }, ...named.filter((d) => d.id !== 20)];
  vi.stubGlobal("fetch", async (path: string) => {
    const params = new URL(path, location.origin).searchParams;
    const status = params.get("status")!;
    const page = Number(params.get("page"));
    const matches = status === "repeated" ? ranked : status === "never" ? [] : named;
    return Response.json({
      ...result(params),
      overall: counts,
      groups: [{ key: "ungrouped", name: "Ungrouped", counts }],
      pages: Math.max(1, Math.ceil(matches.length / 25)),
      total: matches.length,
      items: matches.slice((page - 1) * 25, page * 25),
    });
  });
  history.replaceState(null, "", "/backups?tab=coverage");
  root = createRoot(document.body.appendChild(document.createElement("main")));
  root.render(
    <QueryClientProvider client={new QueryClient()}>
      <BackupCoverage viewerId={7} />
    </QueryClientProvider>,
  );
  const byName = "Sorted by name";
  const byFailures = "Most affected days first, then most failed attempts, then name";
  await wait(() => expect(text()).toContain("26 matching · Page 1 of 2"));
  expect(names()).toEqual(named.slice(0, 25).map((d) => d.name));
  expect(text()).toContain(byName);
  expect(text()).not.toContain(byFailures);
  choose(1, "repeated");
  await wait(() => expect(text()).toContain(byFailures));
  expect(text()).not.toContain(byName);
  expect(names()).toEqual(["Site 20", ...named.slice(0, 25).filter((d) => d.id !== 20).map((d) => d.name)]);
  // Site 26 fails again while page 2 is opening, so it leaves that page.
  ranked = [{ ...named[25], failedAttempts: 7, failedDays: 6 }, ...ranked.filter((d) => d.id !== 26)];
  button("Next").click();
  await wait(() => expect(text()).toContain("Page 2 of 2"));
  expect(names()).toEqual(["Site 25"]);
  expect(text()).toContain(byFailures);
  button("Previous").click();
  await wait(() => expect(names().slice(0, 3)).toEqual(["Site 26", "Site 20", "Site 01"]));
  expect(text()).toContain("7 failed attempts on 6 days");
  choose(1, "failed");
  await wait(() => expect(text()).toContain(byName));
  expect(names()[0]).toBe("Site 01");
  // An empty list has no order to describe.
  choose(1, "never");
  await wait(() => expect(text()).toContain("No devices match"));
  expect(text()).not.toContain(byName);
});

it("lists the longest wait first and follows the server when a device is backed up between pages", async () => {
  // Names run against the times: Site 27 has waited longest. Sites 01 to 25 are equal.
  const day = 86_400_000;
  const device = (id: number, days: number) => {
    const at = new Date(Date.parse(asOf) - days * day).toISOString();
    return {
      ...first,
      id,
      name: `Site ${String(id).padStart(2, "0")}`,
      freshness: days > 1 ? "overdue" : "current",
      latestFailed: false,
      lastSuccessAt: at,
      attemptId: first.lastSuccessId,
      attemptAt: at,
      failedAttempts: 0,
      failedDays: 0,
    };
  };
  let named = Array.from({ length: 27 }, (_, i) => device(i + 1, i === 26 ? 90 : i === 25 ? 30 : 2));
  // A server from before this change still sorts overdue devices by name.
  let outdated = false;
  vi.stubGlobal("fetch", async (path: string) => {
    const params = new URL(path, location.origin).searchParams;
    const page = Number(params.get("page"));
    const overdue = named.filter((d) => d.freshness === "overdue");
    if (!outdated) overdue.sort((a, b) => Date.parse(a.lastSuccessAt) - Date.parse(b.lastSuccessAt));
    const matches = params.get("status") === "overdue" ? overdue : named;
    const pages = Math.ceil(matches.length / 25);
    const current = named.length - overdue.length;
    const counts = { total: 27, current, overdue: overdue.length, never: 0, failed: 0, repeated: 0 };
    return Response.json({
      ...result(params),
      overall: counts,
      groups: [{ key: "ungrouped", name: "Ungrouped", counts }],
      page: Math.min(page, pages),
      pages,
      total: matches.length,
      items: matches.slice((page - 1) * 25, page * 25),
    });
  });
  history.replaceState(null, "", "/backups?tab=coverage");
  root = createRoot(document.body.appendChild(document.createElement("main")));
  root.render(
    <QueryClientProvider client={new QueryClient()}>
      <BackupCoverage viewerId={7} />
    </QueryClientProvider>,
  );
  const byAge = "Oldest last successful capture first, then name";
  const site = (from: number, to: number) => named.slice(from - 1, to).map((d) => d.name);
  await wait(() => expect(text()).toContain("27 matching · Page 1 of 2"));
  expect(names()).toEqual(site(1, 25));
  expect(text()).toContain("Sorted by name");
  expect(text()).not.toContain(byAge);
  choose(1, "overdue");
  await wait(() => expect(text()).toContain(byAge));
  expect(text()).not.toContain("Sorted by name");
  expect(names()).toEqual(["Site 27", "Site 26", ...site(1, 23)]);
  // Site 27 is backed up while page 2 is opening, so Site 24 moves to page 1.
  named = [...named.slice(0, 26), device(27, 0)];
  button("Next").click();
  await wait(() => expect(text()).toContain("26 matching · Page 2 of 2"));
  expect(names()).toEqual(["Site 25"]);
  expect(text()).toContain(byAge);
  button("Previous").click();
  await wait(() => expect(names()).toEqual(["Site 26", ...site(1, 24)]));
  // Never show a list in another order under this heading.
  named = [device(1, 2), device(2, 90), ...named.slice(2)];
  outdated = true;
  button("Refresh").click();
  await wait(() => expect(text()).toContain("Coverage unavailable"));
  expect(names()).toEqual([]);
  outdated = false;
  button("Refresh").click();
  await wait(() => expect(names().slice(0, 3)).toEqual(["Site 02", "Site 26", "Site 01"]));
});

// Two pages of 26 devices, with every request to start backups recorded.
type Answer = Response | "lost" | Promise<Response>;
function coverage() {
  const server = {
    answer: null as Answer | null,
    gone: new Set<number>(),
    open: new Map<number, "waiting" | "running">(),
    reads: 0,
    runs: [] as unknown[],
    others: [] as string[],
  };
  vi.stubGlobal("fetch", async (path: string, opts?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (opts?.method === "POST" && url.pathname === "/api/backups/run") {
      const body = JSON.parse(String(opts.body));
      server.runs.push(body);
      if (server.answer === "lost") throw new TypeError("Failed to fetch");
      return server.answer ?? Response.json({ message: "private-fixture", targeted: body.routerIds.length }, { status: 202 });
    }
    if (opts?.method && opts.method !== "GET") server.others.push(url.pathname);
    server.reads++;
    const page = result(url.searchParams);
    page.items = page.items.map((d) => ({ ...d, openBackup: server.open.get(d.id) ?? "none" }));
    if (!server.gone.size) return Response.json(page);
    // The same report, without the devices deleted since the last read.
    const left = rows.filter((d) => !server.gone.has(d.id));
    const never = left.filter((d) => d.freshness === "never").length;
    const counts = { total: left.length, current: left.length - never, never, overdue: 0, failed: 1, repeated: 1 };
    return Response.json({
      ...page,
      overall: counts,
      groups: [{ key: "ungrouped", name: "Ungrouped", counts }],
      total: left.length,
      pages: Math.ceil(left.length / 25),
      items: left.slice((page.page - 1) * 25, page.page * 25),
    });
  });
  history.replaceState(null, "", "/backups?tab=coverage");
  root = createRoot(document.body.appendChild(document.createElement("main")));
  const client = new QueryClient();
  const show = (viewerId: number | null) =>
    root.render(
      <QueryClientProvider client={client}>{viewerId && <BackupCoverage viewerId={viewerId} />}</QueryClientProvider>,
    );
  show(7);
  return { server, client, show };
}
// A reload can finish between two checks, so count the reads instead of looking for the message.
async function reads(server: { reads: number }, action: () => void) {
  const before = server.reads;
  action();
  await wait(() => expect(server.reads).toBeGreaterThan(before));
  await wait(() => expect(text()).toMatch(/\d matching/));
}
const dialog = () => document.querySelector('[role="alertdialog"]');
const box = (name: string) => document.querySelector<HTMLButtonElement>(`main button[aria-label="Select ${name}"]`)!;
const ticked = () =>
  [...document.querySelectorAll('ul[aria-label="Matching devices"] [role="checkbox"][aria-checked="true"]')].map((b) =>
    b.getAttribute("aria-label")!.replace("Select ", ""),
  );
const answer = (name: string) =>
  [...dialog()!.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)!;
async function tick(...names: string[]) {
  for (const name of names) {
    await wait(() => expect(box(name)).toBeTruthy());
    box(name).click();
    await wait(() => expect(ticked()).toContain(name));
  }
}
async function ask(label: string) {
  button(label).click();
  await wait(() => expect(dialog()).toBeTruthy());
}
async function confirmStart(label: string, start = "Start backups") {
  await ask(label);
  answer(start).click();
  await wait(() => expect(dialog()).toBeNull());
}

it("names the devices first, starts nothing on Cancel and never claims that a backup worked", async () => {
  const { server } = coverage();
  await wait(() => expect(text()).toContain("26 matching"));
  expect((button("Back up selected") as HTMLButtonElement).disabled).toBe(true);
  await tick("East gateway", "West 3");
  await ask("Back up 2 devices");
  expect(dialog()!.textContent).toContain("Back up 2 devices now?");
  expect(dialog()!.textContent).toContain("will contact each of these devices");
  expect([...dialog()!.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["East gateway", "West 3"]);
  expect(document.activeElement).toBe(answer("Cancel"));
  answer("Cancel").click();
  await wait(() => expect(dialog()).toBeNull());
  await wait(() => expect(document.activeElement).toBe(button("Back up 2 devices")));
  expect(server.runs).toEqual([]);
  expect(ticked()).toEqual(["East gateway", "West 3"]);

  let reply!: (response: Response) => void;
  server.answer = new Promise((resolve) => (reply = resolve));
  await ask("Back up 2 devices");
  const start = answer("Start backups");
  start.click();
  start.click();
  await wait(() => expect(text()).toContain("Starting backups for 2 devices…"));
  await wait(() => expect(document.activeElement?.textContent).toContain("Starting backups"));
  expect(box("West 1").disabled).toBe(true);
  expect((button("Back up 2 devices") as HTMLButtonElement).disabled).toBe(true);
  reply(Response.json({ message: "private-fixture", targeted: 2 }, { status: 202 }));
  await wait(() => expect(text()).toContain("Backups started for 2 devices"));
  expect(text()).toContain("This does not mean that they worked.");
  expect(text()).toContain("East gateway, West 3");
  expect(text()).not.toContain("private-fixture");
  expect(server.runs).toEqual([{ routerIds: [1, 4] }]);
  expect(ticked()).toEqual([]);
  // The outcome stays while Refresh reads coverage again, and reading sends nothing.
  await reads(server, () => button("Refresh").click());
  expect(text()).toContain("Backups started for 2 devices");
  button("Dismiss").click();
  await wait(() => expect(text()).not.toContain("Backups started"));
  expect(document.activeElement?.textContent).toBe("Devices");
  expect(server.runs).toHaveLength(1);
  expect(server.others).toEqual([]);
});

it("drops the selection when the page, filter or account changes, but not on a plain reload", async () => {
  const { server, show } = coverage();
  await tick("East gateway", "West 2");
  await reads(server, () => window.dispatchEvent(new Event("visibilitychange")));
  await wait(() => expect(ticked()).toEqual(["East gateway", "West 2"]));
  button("Next").click();
  await wait(() => expect(text()).toContain("Page 2 of 2"));
  expect(ticked()).toEqual([]);
  button("Previous").click();
  await wait(() => expect(text()).toContain("Page 1 of 2"));
  expect(ticked()).toEqual([]);
  await tick("East gateway");
  choose(1, "failed");
  await wait(() => expect(text()).toContain("1 matching"));
  expect(ticked()).toEqual([]);
  choose(1, "all");
  await wait(() => expect(text()).toContain("26 matching"));
  expect(ticked()).toEqual([]);

  // Select all covers this page only.
  const all = [...document.querySelectorAll("main label")].find((l) => l.textContent === "Select all 25 on this page")!;
  all.querySelector("button")!.click();
  await wait(() => expect(ticked()).toHaveLength(25));
  expect(button("Back up 25 devices")).toBeTruthy();
  await reads(server, () => show(8));
  expect(ticked()).toEqual([]);
  await reads(server, () => show(7));
  expect(ticked()).toEqual([]);

  // Back can change the page under an open question. It must not be answerable.
  await tick("West 5");
  await ask("Back up 1 device");
  const start = answer("Start backup");
  history.pushState(null, "", "/backups?tab=coverage&page=2");
  await wait(() => expect(dialog()).toBeNull());
  start.click();
  await wait(() => expect(text()).toContain("Page 2 of 2"));
  expect(server.runs).toEqual([]);
}, 20000);

it("starts nothing for a device deleted after it was selected, and keeps the others selected", async () => {
  const { server } = coverage();
  await tick("West 1", "West 2");
  server.gone.add(2);
  server.answer = Response.json({ error: "private-fixture" }, { status: 409 });
  await confirmStart("Back up 2 devices");
  await wait(() => expect(text()).toContain("No backup was started"));
  expect(text()).toContain("no longer in inventory");
  expect(document.querySelector('main [role="alert"]')?.textContent).toContain("West 1, West 2");
  expect(ticked()).toEqual(["West 1", "West 2"]);
  button("Refresh").click();
  await wait(() => expect(text()).toContain("25 matching"));
  expect(ticked()).toEqual(["West 2"]);
  server.answer = null;
  await confirmStart("Back up 1 device", "Start backup");
  await wait(() => expect(text()).toContain("Backups started for 1 device"));
  expect(server.runs).toEqual([{ routerIds: [2, 3] }, { routerIds: [3] }]);

  for (const [status, reason] of [
    [403, "Your access has changed"],
    [400, "did not accept the request"],
  ] as const) {
    await tick("West 4");
    server.answer = Response.json({ error: "private-fixture" }, { status });
    await confirmStart("Back up 1 device", "Start backup");
    await wait(() => expect(text()).toContain(reason));
    expect(text()).toContain("No backup was started");
    expect(text()).not.toContain("private-fixture");
    box("West 4").click();
    await wait(() => expect(ticked()).toEqual([]));
  }
}, 20000);

it("says when no confirmation came back, and never sends the request again by itself", async () => {
  const { server, client, show } = coverage();
  const unclear: Answer[] = [
    "lost",
    Response.json({ error: "private-fixture" }, { status: 503 }),
    Response.json({ error: "private-fixture" }, { status: 408 }),
    new Response("<p>Sign in to this network</p>", { headers: { "Content-Type": "text/html" } }),
    Response.json({ message: "private-fixture", targeted: 9 }, { status: 202 }),
  ];
  for (const [i, reply] of unclear.entries()) {
    await tick("West 1");
    server.answer = reply;
    await confirmStart("Back up 1 device", "Start backup");
    await wait(() => expect(text()).toContain("We can’t tell if these backups started"));
    expect(text()).not.toMatch(/private-fixture|No backup was started|Backups started for/);
    expect(ticked()).toEqual([]);
    expect(server.runs).toHaveLength(i + 1);
    button("Dismiss").click();
    await wait(() => expect(text()).not.toContain("We can’t tell"));
  }
  // Leaving and coming back, Refresh and paging show the outcome but send nothing.
  await tick("West 1");
  server.answer = "lost";
  await confirmStart("Back up 1 device", "Start backup");
  await wait(() => expect(text()).toContain("We can’t tell if these backups started"));
  show(null);
  await wait(() => expect(text()).toBe(""));
  await reads(server, () => show(7));
  expect(text()).toContain("We can’t tell if these backups started");
  await reads(server, () => button("Refresh").click());
  button("Next").click();
  await wait(() => expect(text()).toContain("Page 2 of 2"));
  // Another account never sees it, and an answer after sign-out is ignored.
  await reads(server, () => show(8));
  expect(text()).not.toContain("We can’t tell");
  let late!: (response: Response) => void;
  server.answer = new Promise((resolve) => (late = resolve));
  await tick("West 25");
  await confirmStart("Back up 1 device", "Start backup");
  await wait(() => expect(server.runs).toHaveLength(unclear.length + 2));
  client.clear();
  late(Response.json({ message: "", targeted: 1 }, { status: 202 }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(client.getQueryData(["coverage-backup", 8])).toBeUndefined();
  expect(server.runs).toHaveLength(unclear.length + 2);
  expect(server.others).toEqual([]);
}, 30000);

// What the list says about a device, apart from its name and saved attempts.
const queueState = (name: string) => {
  const row = [...document.querySelectorAll('ul[aria-label="Matching devices"] > li')].find(
    (li) => li.querySelector("p")!.textContent === name,
  )!;
  return /Backup (waiting|running)/.exec(row.textContent!)?.[1];
};
const asked = () => [...dialog()!.querySelectorAll("li")].map((li) => li.textContent);

it("says which devices have a backup waiting or running, and points them out before another one starts", async () => {
  const { server } = coverage();
  server.open.set(1, "running").set(3, "waiting").set(27, "waiting");
  await wait(() => expect(text()).toContain("26 matching"));
  expect(["East gateway", "West 1", "West 2"].map(queueState)).toEqual(["running", undefined, "waiting"]);
  expect(text().match(/Backup (waiting|running)/g)).toHaveLength(2);
  button("Next").click();
  await wait(() => expect(text()).toContain("Page 2 of 2"));
  button("Previous").click();
  await wait(() => expect(text()).toContain("Page 1 of 2"));

  // Devices without one are asked about as before.
  await tick("West 1");
  await ask("Back up 1 device");
  expect(dialog()!.textContent).not.toMatch(/already|waiting or running/);
  expect(asked()).toEqual(["West 1"]);
  answer("Cancel").click();
  await wait(() => expect(dialog()).toBeNull());

  await tick("East gateway", "West 2");
  await ask("Back up 3 devices");
  const warning = "2 of these devices already have a backup waiting or running. If you start, they get another one.";
  expect(dialog()!.textContent).toContain(warning);
  // Screen readers hear it with the question, not only by reading the list.
  expect(document.getElementById(dialog()!.getAttribute("aria-describedby")!)!.textContent).toContain(warning);
  expect(asked()).toEqual(["East gatewayBackup running", "West 1", "West 2Backup waiting"]);

  // The list can be read again under the question. Both must say the same.
  server.open.delete(1);
  await reads(server, () => window.dispatchEvent(new Event("visibilitychange")));
  await wait(() => expect(asked()).toEqual(["East gateway", "West 1", "West 2Backup waiting"]));
  expect(dialog()!.textContent).toContain("1 of these devices already has a backup waiting or running. If you start, it gets another one.");
  await wait(() => expect(queueState("East gateway")).toBeUndefined());
  // It is a warning. The operator can still start all of them.
  expect(server.runs).toEqual([]);
  answer("Start backups").click();
  await wait(() => expect(text()).toContain("Backups started for 3 devices"));
  expect(server.runs).toEqual([{ routerIds: [1, 2, 3] }]);
  expect(server.others).toEqual([]);
}, 20000);

it("shows the new queue state after a start or a lost reply, so the same backup is not started twice", async () => {
  const { server } = coverage();
  // The request arrives both times. Only the second reply is lost.
  for (const [device, id, reply, outcome] of [
    ["West 1", 2, null, "Backups started for 1 device"],
    ["West 2", 3, "lost", "We can’t tell if these backups started"],
  ] as const) {
    await tick(device);
    expect(queueState(device)).toBeUndefined();
    server.answer = reply;
    server.open.set(id, "waiting");
    await confirmStart("Back up 1 device", "Start backup");
    await wait(() => expect(text()).toContain(outcome));
    // Nobody chose Refresh.
    await wait(() => expect(queueState(device)).toBe("waiting"));
    await tick(device);
    await ask("Back up 1 device");
    expect(dialog()!.textContent).toContain(
      "This device already has a backup waiting or running. If you start, it gets another one.",
    );
    answer("Cancel").click();
    await wait(() => expect(dialog()).toBeNull());
    box(device).click();
    await wait(() => expect(ticked()).toEqual([]));
  }
  expect(server.runs).toEqual([{ routerIds: [2] }, { routerIds: [3] }]);
  // Finished or interrupted: the server no longer reports either of them.
  server.open.clear();
  await reads(server, () => button("Refresh").click());
  await wait(() => expect(["West 1", "West 2"].map(queueState)).toEqual([undefined, undefined]));
  expect(text()).toContain("We can’t tell if these backups started");

  // A refused request changed nothing, so the page is left as it was.
  const before = server.reads;
  await tick("West 3");
  server.answer = Response.json({ error: "private-fixture" }, { status: 400 });
  await confirmStart("Back up 1 device", "Start backup");
  await wait(() => expect(text()).toContain("No backup was started"));
  expect(server.reads).toBe(before);
  expect(server.others).toEqual([]);
}, 20000);
