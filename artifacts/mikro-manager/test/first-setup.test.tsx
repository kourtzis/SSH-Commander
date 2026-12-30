import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import type { FirstSetup } from "@workspace/api-client-react";

const initial: FirstSetup = {
  viewerId: 1,
  visible: true,
  protectedAccount: false,
  device: false,
  grouped: false,
  backup: false,
};
let root: Root;
const wait = (fn: () => void) => vi.waitFor(fn, { interval: 20, timeout: 7000 });
const main = () => document.querySelector("main")?.textContent ?? "";
const panel = () => document.querySelector('main section[aria-labelledby="first-setup-title"]');
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("main button")].find(
    (b) => b.textContent?.trim() === label,
  )!;
afterEach(() => {
  root?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mount(state = initial, role = "admin", entry: { state: unknown; path: string } | null = null) {
  vi.resetModules();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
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
  const api = {
    state: { ...state },
    status: 200,
    denyWrite: false,
    reads: 0,
    actions: [] as unknown[],
    writes: [] as unknown[],
    unexpected: [] as string[],
  };
  vi.stubGlobal("fetch", async (raw: string, options?: RequestInit) => {
    const path = new URL(raw, location.origin).pathname;
    if (path === "/api/fleet/setup") {
      if (options?.method === "PUT") {
        const body = JSON.parse(String(options.body));
        api.writes.push(body);
        if (api.denyWrite) return Response.json({ error: "private-fixture" }, { status: 503 });
        api.state.visible = body.visible;
        return Response.json(body);
      }
      api.reads++;
      return api.status === 200
        ? Response.json(api.state)
        : Response.json({ error: "private-fixture" }, { status: api.status });
    }
    if (options?.method && options.method !== "GET") api.unexpected.push(path);
    if (path === "/api/auth/me")
      return Response.json({
        id: 1,
        role,
        username: "fixture",
        createdAt: "2026-12-10T10:00:00Z",
        totpEnabled: api.state.protectedAccount,
      });
    if (path === "/api/fleet/summary")
      return Response.json({
        preferences: { days: 7, widgets: [] },
        counts: { prompts: 0, failures: 0, drift: 0, outages: 0, backups: 0, upgrades: 0 },
        devices: api.state.device ? 1 : 0,
        groups: api.state.grouped ? 1 : 0,
        active: 0,
        snippets: 0,
        knownFirmware: 0,
        protectedDevices: 0,
        trend: [],
        activity: [],
        frequent: [],
        upcoming: [],
      });
    if (path === "/api/governance/actions")
      return Response.json({
        items: api.actions, page: 1, pages: 1, total: api.actions.length, checked: 0, attention: 0,
      });
    if (path === "/api/backups") return Response.json({ items: [], total: 0 });
    if (path === "/api/routers/uptime" || path === "/api/groups/counts") return Response.json({});
    return Response.json([]);
  });
  history.replaceState(entry?.state ?? null, "", entry?.path ?? "/");
  const [{ default: App }] = await Promise.all([
    import("../src/App"),
    import("../src/pages/dashboard"),
    import("../src/pages/security"),
    import("../src/pages/routers"),
    import("../src/pages/groups"),
    import("../src/pages/backups"),
  ]);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<App />);
  await wait(() => expect(main()).toContain(entry ? "Devices" : "Needs Attention"));
  return api;
}

it("rechecks all four destinations on return and does not infer progress from a click", async () => {
  const api = await mount();
  await wait(() => expect(panel()?.textContent).toContain("0 of 4 complete"));
  expect(panel()?.querySelectorAll("li a")).toHaveLength(4);
  async function visit(
    href: string,
    title: string,
    done: number,
    step?: keyof Pick<FirstSetup, "device" | "grouped" | "protectedAccount" | "backup">,
  ) {
    const link = panel()!.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)!;
    link.focus();
    expect(document.activeElement).toBe(link);
    link.click();
    await wait(() => expect(document.querySelector("main h1")?.textContent).toContain(title));
    const previous = api.reads;
    if (step) api.state[step] = true;
    history.back();
    await wait(() => {
      expect(api.reads).toBeGreaterThan(previous);
      expect(panel()?.textContent).toContain(`${done} of 4 complete`);
    });
  }
  await visit("/security", "Security Center", 0);
  await visit("/security", "Security Center", 1, "protectedAccount");
  await visit("/routers", "Devices", 2, "device");
  await visit("/groups", "Device Groups", 3, "grouped");
  await visit("/backups", "Config Backups", 4, "backup");
  api.state.grouped = null;
  button("Refresh status").click();
  await wait(() => expect(main()).toContain("3 of 4 complete · 1 unknown"));
  expect(panel()?.textContent).toContain("Status unknown");
  expect(panel()?.textContent).not.toContain("To do");
  expect(api.writes).toEqual([]);
  expect(api.unexpected).toEqual([]);
}, 60000);

it("leaves established dashboards unobstructed, persists only a personal choice and restores keyboard focus", async () => {
  const api = await mount({ ...initial, device: true, grouped: true, backup: true, visible: false });
  await wait(() => expect(button("Show setup checklist")).toBeTruthy());
  expect(panel()).toBeNull();
  api.denyWrite = true;
  button("Show setup checklist").click();
  await wait(() => expect(main()).toContain("Could not save your checklist preference"));
  expect(main()).not.toContain("private-fixture");
  expect(panel()).toBeNull();
  api.denyWrite = false;
  button("Show setup checklist").click();
  await wait(() => expect(panel()?.textContent).toContain("3 of 4 complete"));
  await wait(() => expect(document.activeElement).toBe(button("Hide checklist")));
  button("Hide checklist").click();
  await wait(() => expect(document.activeElement).toBe(button("Show setup checklist")));
  expect(panel()).toBeNull();
  expect(api.writes).toEqual([
    { viewerId: 1, visible: true },
    { viewerId: 1, visible: true },
    { viewerId: 1, visible: false },
  ]);
  expect(api.unexpected).toEqual([]);
}, 30000);

it("keeps the dashboard working on unavailable evidence and hides denied or mismatched data", async () => {
  const api = await mount({ ...initial, device: true });
  await wait(() => expect(panel()?.textContent).toContain("1 of 4 complete"));
  api.status = 503;
  button("Refresh status").click();
  await wait(() => expect(main()).toContain("Setup status unavailable"));
  expect(main()).toContain("Needs Attention");
  expect(main()).not.toMatch(/0 of 4|1 of 4|private-fixture/);
  api.status = 200;
  button("Retry setup").click();
  await wait(() => expect(panel()?.textContent).toContain("1 of 4 complete"));
  api.state.viewerId = 2;
  button("Refresh status").click();
  await wait(() => expect(panel()).toBeNull());
  expect(main()).not.toContain("Show setup checklist");
  api.status = 403;
  history.pushState(null, "", "/security");
  await wait(() => expect(main()).toContain("Security Center"));
  history.back();
  await wait(() => expect(main()).toContain("Needs Attention"));
  await wait(() => expect(api.reads).toBeGreaterThanOrEqual(5));
  expect(main()).not.toMatch(/setup checklist|Setup status|Protect your account/);
}, 30000);

it("never requests administrator setup for an operator", async () => {
  const api = await mount(initial, "operator");
  expect(api.reads).toBe(0);
  expect(main()).not.toMatch(/setup checklist|Setup checklist|Setup status|Protect your account/);
  expect(panel()).toBeNull();
}, 30000);

const title = () => document.querySelector("main h1")?.textContent ?? "";
const heading = () => document.getElementById("first-setup-title");
const back = () =>
  [...document.querySelectorAll<HTMLAnchorElement>("main a")].find((a) => a.textContent === "← Back to setup");
const step = (href: string) => panel()!.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)!;
const menu = (href: string) =>
  document.querySelector<HTMLAnchorElement>(`nav[aria-label="Main"] a[href="${href}"]`)!;

it("offers a way back from the four pages only when the checklist opened them", async () => {
  const api = await mount();
  await wait(() => expect(panel()).toBeTruthy());
  expect(back()).toBeUndefined();
  for (const [href, name] of [
    ["/security", "Security Center"],
    ["/routers", "Devices"],
    ["/groups", "Device Groups"],
    ["/backups", "Config Backups"],
  ]) {
    menu(href)?.click();
    if (!menu(href)) history.pushState(null, "", href);
    await wait(() => expect(title()).toContain(name));
    expect(back(), `ordinary ${href}`).toBeUndefined();
    menu("/").click();
    await wait(() => expect(panel()).toBeTruthy());

    step(href).click();
    await wait(() => expect(title()).toContain(name));
    expect(back()?.getAttribute("href")).toBe("/");
    expect(location.pathname + location.search).toBe(href);
    const reads = api.reads;
    back()!.click();
    await wait(() => expect(document.activeElement).toBe(heading()));
    expect(heading()).toBeTruthy();
    expect(location.href).toBe(`${location.origin}/`);
    expect(api.reads).toBe(reads + 1);
    expect(back()).toBeUndefined();
  }
  expect(api.writes).toEqual([]);
  expect(api.unexpected).toEqual([]);
}, 60000);

it("respects a hidden checklist on return and stays usable when evidence is unavailable", async () => {
  const api = await mount({ ...initial, device: true, grouped: true });
  await wait(() => expect(panel()).toBeTruthy());
  // The last step finished while away, so the server no longer shows the list.
  step("/backups").click();
  await wait(() => expect(back()).toBeTruthy());
  Object.assign(api.state, { backup: true, protectedAccount: true, visible: false });
  back()!.click();
  await wait(() => expect(document.activeElement).toBe(button("Show setup checklist")));
  expect(panel()).toBeNull();
  expect(api.writes).toEqual([]);

  button("Show setup checklist").click();
  await wait(() => expect(panel()?.textContent).toContain("4 of 4 complete"));
  step("/groups").click();
  await wait(() => expect(back()).toBeTruthy());
  api.status = 503;
  back()!.click();
  await wait(() => expect(document.activeElement).toBe(button("Retry setup")));
  expect(main()).toContain("Setup status unavailable");
}, 30000);

it("keeps the way back through tabs and filters, but not when the page is chosen again", async () => {
  await mount();
  await wait(() => expect(panel()).toBeTruthy());
  step("/backups").click();
  await wait(() => expect(back()).toBeTruthy());
  const tab = (name: string) =>
    [...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Backup views"] a')].find(
      (a) => a.textContent === name,
    )!;
  tab("Coverage").click();
  await wait(() => expect(location.search).toBe("?tab=coverage"));
  expect(back()).toBeTruthy();
  tab("History").click();
  await wait(() => expect(location.search).toBe(""));
  expect(back()).toBeTruthy();
  menu("/backups").click();
  await wait(() => expect(back()).toBeUndefined());
  history.back();
  await wait(() => expect(back()).toBeTruthy());
  // A page opened from here is not a setup page.
  menu("/routers").click();
  await wait(() => expect(title()).toBe("Devices"));
  expect(back()).toBeUndefined();
}, 30000);

it("focuses the checklist after browser Back, even with an earlier action to return to", async () => {
  const api = await mount();
  api.actions = [{ id: 3, action: "review", subject: "job", expiresAt: "2099-01-01T00:00:00Z" }];
  const row = () =>
    document.querySelector<HTMLAnchorElement>('main section[aria-labelledby="next-actions-title"] li a');
  history.pushState(null, "", "/routers");
  await wait(() => expect(title()).toBe("Devices"));
  menu("/").click();
  await wait(() => expect(row()).toBeTruthy());
  row()!.click();
  await wait(() => expect(location.pathname).toBe("/governance"));
  history.back();
  await wait(() => expect(document.activeElement).toBe(row()));

  // A click for another tab changes nothing here.
  await wait(() => expect(panel()).toBeTruthy());
  const before = history.state;
  step("/groups").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
  expect(history.state).toBe(before);
  expect(location.pathname).toBe("/");

  step("/groups").click();
  await wait(() => expect(back()).toBeTruthy());
  history.back();
  await wait(() => expect(document.activeElement).toBe(heading()));
  await wait(() => expect(row()).toBeTruthy());
  expect(document.activeElement).toBe(heading());
  expect(history.state.toSetup).toBeUndefined();
}, 30000);

it("ignores a mark left by another account and never shows it to an operator", async () => {
  await mount(initial, "admin", { state: { fromSetup: 2 }, path: "/routers" });
  expect(back()).toBeUndefined();
  root.unmount();
  document.body.replaceChildren();
  await mount(initial, "operator", { state: { fromSetup: 1 }, path: "/routers" });
  expect(back()).toBeUndefined();
  root.unmount();
  document.body.replaceChildren();
  // A reload keeps the entry, so the way back stays.
  await mount(initial, "admin", { state: { fromSetup: 1 }, path: "/routers" });
  await wait(() => expect(back()).toBeTruthy());
}, 30000);
