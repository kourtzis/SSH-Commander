import { it, expect, vi, afterEach } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { completeSnapshot } from "../src/lib/coverage-snapshot";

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
  ]) {
    expect(completeSnapshot({ ...snapshot, ...change }, params)).toBeNull();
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
