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
const asOf = "2026-12-31T10:00:00.000Z";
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
  const mixed = params.get("mixed") === "true";
  const rows = mixed ? combinations.filter((b) => b.mixed) : combinations;
  const page = Number(params.get("page") ?? "1");
  const group = params.get("group") ?? "all";
  const offset = (page - 1) * 25;
  const match = rows.find((b) => b.key === bucket);
  return {
    asOf,
    observed: "any",
    days: 30,
    olderDevices: 1,
    undatedDevices: 51,
    listedDevices: mixed ? 51 : 52,
    group,
    mixed,
    page,
    pages: 2,
    groups: [{ key: "4", name: "Main site" }],
    totalDevices: 52,
    missingVersion: 1,
    mixedModels: 1,
    mixedDevices: 51,
    mixedMissingVersion: 0,
    totalBuckets: rows.length,
    buckets: match ? [match] : rows.slice(offset, offset + 25),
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
  for (const q of [
    "group=x",
    "page=2.5",
    "page=1&page=2",
    "bucket=guess",
    "from=0",
    "mixed=1",
    "mixed=true&mixed=true",
    "observed=old",
    "observed=older&observed=older",
    "days=0",
    "days=1.5",
    "days=3651",
    "days=7&days=7",
  ])
    expect(readSelection(q)).toBeNull();
});

// Group 4 holds 26 mixed combinations over two pages, the last without a
// version. Group 5 has one known version and unknown ones, which is no mix.
const noVersion = { ...known, key: "c".repeat(64), version: null, count: 2 };
const single = { ...known, key: "d".repeat(64), model: "Edge", version: "1.0", count: 1, mixed: false };
const blank = { ...single, key: "e".repeat(64), version: null, count: 2 };
const affected = [...combinations.slice(0, 25), noVersion];
function filtered(params: URLSearchParams) {
  const mixed = params.get("mixed") === "true";
  const group = params.get("group") ?? "all";
  const page = Number(params.get("page") ?? "1");
  const quiet = group === "5";
  const rows = quiet ? (mixed ? [] : [single, blank]) : mixed ? affected : [...affected, single, blank];
  const match = rows.find((b) => b.key === params.get("bucket"));
  return {
    asOf,
    observed: "any",
    days: 30,
    olderDevices: 1,
    undatedDevices: 1,
    listedDevices: quiet ? (mixed ? 0 : 3) : mixed ? 27 : 30,
    group,
    mixed,
    page,
    pages: match ? 1 : Math.max(1, Math.ceil(rows.length / 25)),
    groups: [
      { key: "4", name: "Main site" },
      { key: "5", name: "Quiet site" },
    ],
    totalDevices: quiet ? 3 : 30,
    missingVersion: quiet ? 2 : 4,
    mixedModels: quiet ? 0 : 1,
    mixedDevices: quiet ? 0 : 27,
    mixedMissingVersion: quiet ? 0 : 2,
    totalBuckets: rows.length,
    buckets: match ? [match] : rows.slice((page - 1) * 25, page * 25),
    devices: match ? devices.slice(0, match.count) : [],
  };
}
it("rejects a breakdown that does not answer the requested filter", () => {
  const query = "group=4&mixed=true&page=2";
  const selection = readSelection(query)!;
  const valid = filtered(new URLSearchParams(query));
  expect(checkedInventory(valid, selection)).not.toBeNull();
  // An older server ignores the filter and returns every combination.
  const { mixed: _, ...unfiltered } = filtered(new URLSearchParams("group=4&page=2"));
  expect(checkedInventory(unfiltered, selection)).toBeNull();
  expect(checkedInventory({ ...valid, mixed: false }, selection)).toBeNull();
  expect(checkedInventory({ ...valid, buckets: [{ ...noVersion, mixed: false }] }, selection)).toBeNull();
  expect(checkedInventory({ ...valid, buckets: [{ ...noVersion, vendor: null }] }, selection)).toBeNull();
  expect(checkedInventory({ ...valid, mixedMissingVersion: 5 }, selection)).toBeNull();
  const empty = "group=5&mixed=true";
  const none = filtered(new URLSearchParams(empty));
  expect(checkedInventory(none, readSelection(empty)!)).not.toBeNull();
  expect(checkedInventory({ ...none, mixedModels: 1, mixedDevices: 2 }, readSelection(empty)!)).toBeNull();
});

// Main site: 25 single devices and one combination of 26 were last observed
// 60 days ago. Three have no date and one is recent. Quiet site has no old one.
const old = "2026-11-01T10:00:00.000Z";
const undated = { ...known, key: "8".repeat(64), model: "Edge", version: "1.0", count: 3, mixed: false };
const recent = { ...undated, key: "9".repeat(64), model: "Core", count: 1 };
function aged(params: URLSearchParams) {
  const group = params.get("group") ?? "all";
  const observed = params.get("observed") ?? "any";
  const days = Number(params.get("days") ?? "30");
  const page = Number(params.get("page") ?? "1");
  const quiet = group === "5";
  const older = quiet || days >= 60 ? [] : [...combinations.slice(0, 25), known];
  const rows = {
    any: quiet ? [undated, recent] : [...combinations.slice(0, 25), known, undated, recent],
    older,
    undated: [undated],
  }[observed]!;
  const match = rows.find((b) => b.key === params.get("bucket"));
  const size = match ? match.count : rows.length;
  return {
    asOf,
    group,
    mixed: false,
    observed,
    days,
    page,
    pages: Math.max(1, Math.ceil(size / 25)),
    groups: [
      { key: "4", name: "Main site" },
      { key: "5", name: "Quiet site" },
    ],
    totalDevices: quiet ? 4 : 55,
    missingVersion: 0,
    mixedModels: quiet ? 0 : 1,
    mixedDevices: quiet ? 0 : 51,
    mixedMissingVersion: 0,
    olderDevices: older.reduce((n, b) => n + b.count, 0),
    undatedDevices: 3,
    listedDevices: rows.reduce((n, b) => n + b.count, 0),
    totalBuckets: rows.length,
    buckets: match ? [match] : rows.slice((page - 1) * 25, page * 25),
    devices: match
      ? devices
          .slice(0, match.count)
          .map((d) => ({ ...d, observedAt: match === undated ? null : old }))
          .slice((page - 1) * 25, page * 25)
      : [],
  };
}
it("rejects counts and devices that do not answer the observation filter", () => {
  const check = (query: string, change: object = {}) =>
    checkedInventory({ ...aged(new URLSearchParams(query)), ...change }, readSelection(query)!);
  const list = `group=4&observed=older&bucket=${known.key}&page=2`;
  const [device] = aged(new URLSearchParams(list)).devices;
  const at = (observedAt: string | null) => check(list, { devices: [{ ...device, observedAt }] });
  expect(check(list)).not.toBeNull();
  // The wire drops microseconds, so an equal time can still be past the limit.
  expect(at("2026-12-01T10:00:00.000Z")).not.toBeNull();
  expect(at("2026-12-01T10:00:00.001Z")).toBeNull();
  expect(at(null)).toBeNull();
  const none = `group=4&observed=undated&bucket=${undated.key}`;
  expect(check(none)).not.toBeNull();
  expect(check(none, { devices: devices.slice(0, 3) })).toBeNull();
  for (const change of [
    { observed: "any" },
    { days: 90 },
    { asOf: undefined },
    { olderDevices: 50 },
    { listedDevices: 55 },
    { undatedDevices: 5 },
  ])
    expect(check("group=4&observed=older", change)).toBeNull();
  // Both filters list the overlap, which neither total can be smaller than.
  const both = "group=4&observed=older&mixed=true";
  expect(check(both, { mixed: true })).not.toBeNull();
  expect(check(both, { mixed: true, mixedDevices: 50 })).toBeNull();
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

function browser(narrow: boolean) {
  vi.resetModules();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("matchMedia", () => ({ matches: narrow, addEventListener() {}, removeEventListener() {} }));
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
}
async function show(address: string) {
  history.replaceState(null, "", address);
  const [{ default: App }] = await Promise.all([
    import("../src/App"),
    import("../src/pages/firmware-inventory"),
  ]);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<App />);
}

for (const scoped of [true, false]) {
  it(`opens exact counts, preserves breakdown page, clears stale data and issues no device calls (scoped=${scoped})`, async () => {
    browser(scoped);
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
    await show("/firmware");
    await wait(() => expect(text()).toContain("27 combinations"));
    expect(text()).toContain("does not check for updates");
    expect(text()).not.toContain("Start Upgrade Run");
    const filter = document.querySelector<HTMLSelectElement>("main select")!;
    filter.value = "4";
    filter.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(() => expect(document.querySelector<HTMLSelectElement>("main select")?.value).toBe("4"));
    // Exercise both modes, including an explicitly granted group with a
    // second page of matching devices and a second page of combinations.
    if (scoped) {
      document.querySelector<HTMLInputElement>('main input[type="checkbox"]')!.click();
      await wait(() => expect(text()).toContain("26 combinations from 1 mixed model"));
    }
    button("Next").click();
    await wait(() => expect(row()).toBeTruthy());
    expect(document.querySelector("main tbody")?.textContent?.includes("Unknown")).toBe(!scoped);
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
    expect(new URLSearchParams(location.search).get("mixed")).toBe(scoped ? "true" : null);
    expect(document.querySelector<HTMLInputElement>('main input[type="checkbox"]')?.checked).toBe(scoped);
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

it("keeps the group, filter and page while opening devices and returning", async () => {
  browser(false);
  let status = 200;
  const reads: string[] = [],
    writes: string[] = [];
  vi.stubGlobal("fetch", async (raw: string, options?: RequestInit) => {
    const url = new URL(raw, location.origin);
    if (options?.method && options.method !== "GET") writes.push(url.pathname);
    if (url.pathname === "/api/auth/me")
      return Response.json({ id: 1, role: "admin", username: "fixture", accessRevision: "one" });
    if (url.pathname === "/api/firmware-inventory") {
      reads.push(url.search);
      return status === 200
        ? Response.json(filtered(url.searchParams))
        : Response.json({ error: "private-fixture" }, { status });
    }
    if (/^\/api\/routers\/\d+\/overview$/.test(url.pathname))
      return Response.json({ error: "Not found" }, { status: 404 });
    return Response.json([]);
  });
  const only = () => document.querySelector<HTMLInputElement>('main input[type="checkbox"]')!;
  const site = () => document.querySelector<HTMLSelectElement>("main select")!;
  const choose = (value: string) => {
    site().value = value;
    site().dispatchEvent(new Event("change", { bubbles: true }));
  };
  await show("/firmware?group=4&page=2");
  await wait(() => expect(text()).toContain("28 combinations · Page 2 of 2"));
  expect(only().checked).toBe(false);

  // Turning the filter on starts at the first page of the same group.
  only().click();
  await wait(() => expect(text()).toContain("26 combinations from 1 mixed model · Page 1 of 2"));
  expect(only().closest("label")?.textContent).toBe("Mixed versions only");
  expect(only().checked).toBe(true);
  expect(site().value).toBe("4");
  expect(text()).toContain("Group totals before filtering");
  expect(text()).toContain(
    "27 devices in total. This includes 2 devices with no recorded version, listed as Unknown.",
  );
  expect(text()).not.toContain("Not counted as a version");
  button("Next").click();
  await wait(() => expect(document.querySelectorAll("main tbody tr")).toHaveLength(1));
  expect(document.querySelector("main tbody tr")?.textContent).toContain("UnknownNot counted as a version");
  const breakdown = location.search;
  expect(Object.fromEntries(new URLSearchParams(breakdown))).toEqual({
    group: "4",
    mixed: "true",
    page: "2",
  });

  // Device list, device page, browser Back, then the link to the breakdown.
  document.querySelector<HTMLAnchorElement>('main a[aria-label^="View 2 matching"]')!.click();
  await wait(() => expect(text()).toContain("2 matching devices"));
  expect(text()).toContain("Unknown does not count as a version.");
  expect(new URLSearchParams(reads.at(-1)).get("mixed")).toBe("true");
  const matching = location.search;
  link("Switch 2").click();
  await wait(() => expect(text()).toContain("Device unavailable"));
  expect(location.pathname).toBe("/routers/2");
  history.back();
  await wait(() => expect(text()).toContain("2 matching devices"));
  expect(location.search).toBe(matching);
  link("Back to breakdown").click();
  await wait(() => expect(text()).toContain("26 combinations from 1 mixed model · Page 2 of 2"));
  expect(location.search).toBe(breakdown);
  expect(only().checked).toBe(true);
  expect(site().value).toBe("4");

  // A model that stopped being mixed is a stale selection, not an empty list.
  status = 409;
  document.querySelector<HTMLAnchorElement>('main a[aria-label^="View 2 matching"]')!.click();
  await wait(() => expect(text()).toContain("this model no longer has mixed versions"));
  expect(text()).not.toMatch(/Switch 1|private-fixture/);
  status = 200;
  link("Back to breakdown").click();
  await wait(() => expect(location.search).toBe(breakdown));
  await wait(() => expect(site()).toBeTruthy());

  // Changing group keeps the filter. Unknown versions alone are no match.
  choose("5");
  await wait(() => expect(text()).toContain("No model in this selection has more than one known version."));
  expect(only().checked).toBe(true);
  expect(text()).toContain("0 combinations · Page 1 of 1");
  expect(text()).toContain(
    "2 devices with no recorded version are left out. Unknown does not count as a version.",
  );
  only().click();
  await wait(() => expect(text()).toContain("2 combinations · Page 1 of 1"));
  expect(location.search).toBe("?group=5&page=1");
  expect(text()).not.toMatch(/Not counted as a version|Mixed versions(?! only)/);
  expect(writes).toEqual([]);
}, 60000);

it("separates old from undated observations and keeps the filter while opening devices and returning", async () => {
  browser(false);
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (raw: string, options?: RequestInit) => {
    const url = new URL(raw, location.origin);
    calls.push(`${options?.method ?? "GET"} ${url.pathname}`);
    if (url.pathname === "/api/auth/me")
      return Response.json({ id: 1, role: "admin", username: "fixture", accessRevision: "one" });
    if (url.pathname === "/api/firmware-inventory") return Response.json(aged(url.searchParams));
    if (/^\/api\/routers\/\d+\/overview$/.test(url.pathname))
      return Response.json({ error: "Not found" }, { status: 404 });
    return Response.json([]);
  });
  const field = (id: string) => document.querySelector<HTMLSelectElement>(`main [data-testid="${id}"]`)!;
  const choose = (el: HTMLSelectElement, value: string) => {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const site = () => document.querySelector<HTMLSelectElement>("main select")!;
  const totals = () =>
    Object.fromEntries(
      [...document.querySelectorAll("main dl > div")].map((el) => [
        el.querySelector("dt")?.textContent,
        el.querySelector("dd")?.textContent,
      ]),
    );
  await show("/firmware?group=4");
  await wait(() => expect(text()).toContain("28 combinations"));
  expect(document.querySelector('[data-testid="text-inventory-snapshot"] time')?.getAttribute("datetime")).toBe(
    asOf,
  );
  expect(text()).not.toContain("before filtering");
  expect(field("filter-observed").value).toBe("any");
  expect(totals()).toMatchObject({
    Devices: "55",
    "Last observed over 30 days ago": "51",
    "Observation date unavailable": "3",
  });

  choose(field("filter-observed"), "older");
  await wait(() => expect(text()).toContain("26 combinations · Page 1 of 2"));
  expect(text()).toContain("51 devices last observed over 30 days ago.");
  expect(text()).toContain("Group totals before filtering");
  expect(text()).toContain("not that the firmware is out of date");
  button("Next").click();
  await wait(() => expect(row()).toBeTruthy());
  const breakdown = location.search;
  expect(breakdown).toBe("?group=4&page=2&observed=older");
  row().click();
  await wait(() => expect(text()).toContain("26 matching devices last observed over 30 days ago"));
  button("Next").click();
  await wait(() => expect(link("Switch 26")).toBeTruthy());
  const matching = location.search;
  link("Switch 26").click();
  await wait(() => expect(text()).toContain("Device unavailable"));
  history.back();
  await wait(() => expect(link("Switch 26")).toBeTruthy());
  expect(location.search).toBe(matching);
  link("Back to breakdown").click();
  await wait(() => expect(row()).toBeTruthy());
  expect(location.search).toBe(breakdown);
  expect(field("filter-observed").value).toBe("older");
  expect(site().value).toBe("4");

  // A longer limit empties the list without counting undated devices as old.
  choose(field("filter-age-limit"), "90");
  await wait(() =>
    expect(text()).toContain("No device in this selection was last observed over 90 days ago."),
  );
  expect(text()).toContain("3 devices in this selection have no observation date, so the age is unknown.");
  expect(location.search).toBe("?group=4&page=1&observed=older&days=90");
  expect(totals()).toMatchObject({
    "Last observed over 90 days ago": "0",
    "Observation date unavailable": "3",
  });
  choose(site(), "5");
  await wait(() => expect(site()?.value).toBe("5"));
  choose(field("filter-observed"), "undated");
  await wait(() => expect(text()).toContain("3 devices with no observation date."));
  expect(location.search).toBe("?group=5&page=1&observed=undated&days=90");
  document.querySelector<HTMLAnchorElement>('main a[aria-label^="View 3 matching"]')!.click();
  await wait(() => expect(text()).toContain("3 matching devices with no observation date"));
  expect([...document.querySelectorAll("main li")].map((el) => el.textContent)).toEqual(
    [1, 2, 3].map((n) => `Switch ${n}192.0.2.${n}Observation date unavailable`),
  );
  link("Back to breakdown").click();
  await wait(() => expect(location.search).toBe("?group=5&page=1&observed=undated&days=90"));
  await wait(() => expect(field("filter-age-limit")?.value).toBe("90"));

  // A limit from a bookmark stays selected even though it isn't a preset.
  history.pushState(null, "", "/firmware?group=4&days=45");
  await wait(() => expect(totals()).toHaveProperty("Last observed over 45 days ago", "51"));
  expect(field("filter-age-limit").value).toBe("45");
  expect(calls.filter((c) => !c.startsWith("GET "))).toEqual([]);
  expect(calls.filter((c) => /upgrades|reachability|fingerprint|\/ping|\/terminal/.test(c))).toEqual([]);
}, 60000);
