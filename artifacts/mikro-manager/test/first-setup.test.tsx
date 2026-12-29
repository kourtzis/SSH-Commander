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

async function mount(state = initial, role = "admin") {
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
      return Response.json({ items: [], page: 1, pages: 1, total: 0, checked: 0, attention: 0 });
    if (path === "/api/backups") return Response.json({ items: [], total: 0 });
    if (path === "/api/routers/uptime" || path === "/api/groups/counts") return Response.json({});
    return Response.json([]);
  });
  history.replaceState(null, "", "/");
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
  await wait(() => expect(main()).toContain("Needs Attention"));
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
