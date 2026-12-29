import { it, expect, afterEach, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { checkedInventory, readSelection } from "../src/lib/firmware-selection";

const known = {
  key: "a".repeat(64),
  vendor: "Vendor",
  model: "Main switch",
  version: "4.2",
  count: 26,
  mixed: true,
};
const devices = Array.from({ length: 26 }, (_, i) => ({
  id: i + 1,
  name: `Switch ${i + 1}`,
  address: `192.0.2.${i + 1}`,
  observedAt: i === 1 ? "2026-11-01T09:00:00.000Z" : null,
}));
const combinations = [
  ...Array.from({ length: 25 }, (_, i) => ({
    ...known,
    key: (i + 1).toString(16).padStart(64, "0"),
    version: `3.${i}`,
    count: 1,
  })),
  known,
  { ...known, key: "b".repeat(64), vendor: null, model: null, version: null, count: 1, mixed: false },
];
function response(params: URLSearchParams) {
  const bucket = params.get("bucket");
  const page = Number(params.get("page") ?? "1");
  const group = params.get("group") ?? "all";
  const offset = (page - 1) * 25;
  const match = combinations.find((b) => b.key === bucket);
  return {
    group,
    page,
    pages: 2,
    groups: [{ key: "4", name: "Main site" }],
    totalDevices: 52,
    missingVersion: 1,
    mixedModels: 1,
    totalBuckets: 27,
    buckets: match ? [match] : combinations.slice(offset, offset + 25),
    devices: match ? devices.slice(offset, offset + 25) : [],
  };
}
it("rejects mismatched pages, invalid links, and incomplete device lists", () => {
  const detail = readSelection(`?group=4&bucket=${known.key}&from=2`)!;
  const valid = response(new URLSearchParams(`group=4&bucket=${known.key}`));
  expect(checkedInventory(valid, detail)).not.toBeNull();
  expect(checkedInventory({ ...valid, devices: [] }, detail)).toBeNull();
  expect(checkedInventory({ ...valid, group: "all" }, detail)).toBeNull();
  expect(checkedInventory({ ...valid, buckets: [{ ...known, key: "f".repeat(64) }] }, detail)).toBeNull();
  for (const q of ["group=x", "page=2.5", "page=1&page=2", "bucket=guess", "from=0"])
    expect(readSelection(q)).toBeNull();
});
let root: Root;
const wait = (fn: () => void) => vi.waitFor(fn, { interval: 20, timeout: 5000 });
const text = () => document.querySelector("main")?.textContent ?? "";
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("main button")].find(
    (el) => el.textContent?.trim() === label,
  )!;
const link = (label: string) =>
  [...document.querySelectorAll<HTMLAnchorElement>("main a")].find((el) => el.textContent?.trim() === label)!;
const row = () => document.querySelector<HTMLAnchorElement>('main a[aria-label^="View 26 matching"]')!;
afterEach(() => {
  root?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

for (const scoped of [true, false]) {
  it(`opens exact counts, preserves breakdown page, clears stale data and issues no device calls (scoped=${scoped})`, async () => {
    vi.resetModules();
    HTMLElement.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("matchMedia", () => ({ matches: scoped, addEventListener() {}, removeEventListener() {} }));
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
    let status = 200;
    const writes: string[] = [],
      paths: string[] = [];
    vi.stubGlobal("fetch", async (raw: string, options?: RequestInit) => {
      const url = new URL(raw, location.origin),
        path = url.pathname;
      paths.push(path);
      if (options?.method && options.method !== "GET") writes.push(path);
      if (path === "/api/auth/me")
        return Response.json({
          id: 1,
          role: "operator",
          username: "fixture",
          scoped,
          scopeOps: ["view"],
          accessRevision: "one",
        });
      if (path === "/api/firmware-inventory")
        return status === 200
          ? Response.json(response(url.searchParams))
          : Response.json({ error: "private-fixture" }, { status });
      return Response.json([]);
    });
    history.replaceState(null, "", "/firmware");
    const [{ default: App }] = await Promise.all([
      import("../src/App"),
      import("../src/pages/firmware-inventory"),
    ]);
    root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(<App />);
    await wait(() => expect(text()).toContain("27 combinations"));
    expect(text()).toContain("does not check for updates");
    expect(text()).not.toContain("Start Upgrade Run");
    const filter = document.querySelector<HTMLSelectElement>("main select")!;
    filter.value = "4";
    filter.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(() => expect(document.querySelector<HTMLSelectElement>("main select")?.value).toBe("4"));
    button("Next").click();
    await wait(() => expect(row()).toBeTruthy());
    expect(text()).toContain("Unknown");
    expect(text()).toContain("Mixed versions");
    const original = location.search;
    row().focus();
    expect(document.activeElement).toBe(row());
    row().click();
    await wait(() => expect(text()).toContain("26 matching devices"));
    expect(text()).toContain("Observation date unavailable");
    expect(text()).toContain("Last observation:");
    expect(link("Switch 2").getAttribute("href")).toBe("/routers/2");
    expect(link("Switch 26")).toBeUndefined();
    button("Next").click();
    await wait(() => expect(link("Switch 26")).toBeTruthy());
    expect(document.querySelectorAll("main li")).toHaveLength(1);
    link("Back to breakdown").click();
    await wait(() => expect(row()).toBeTruthy());
    expect(location.search).toBe(original);
    expect(document.querySelector<HTMLSelectElement>("main select")?.value).toBe("4");
    status = 409;
    row().click();
    await wait(() => expect(text()).toContain("matching devices have changed"));
    expect(text()).not.toContain("Switch 26");
    status = 200;
    link("Back to breakdown").click();
    await wait(() => expect(row()).toBeTruthy());
    status = 403;
    button("Refresh inventory").click();
    await wait(() => expect(text()).toContain("don’t have access"));
    expect(text()).not.toMatch(/Main site|Main switch|private-fixture/);
    expect(writes).toEqual([]);
    expect(
      paths.filter((p) => /routers|upgrades|reachability|fingerprint|\/ping|\/terminal/.test(p)),
    ).toEqual([]);
  }, 60000);
}
