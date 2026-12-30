import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import type { User } from "@workspace/api-client-react";

const createdAt = "2026-12-01T00:00:00.000Z";
const devices = [
  { id: 1, name: "East 1", ipAddress: "192.0.2.1", operations: ["view"] },
  { id: 2, name: "West 2", ipAddress: "192.0.2.2", operations: ["view", "run"] },
];
let root: Root;
const wait = (fn: () => void) => vi.waitFor(fn, { interval: 20, timeout: 7000 });
const main = () => document.querySelector("main")?.textContent ?? "";
const toggle = () =>
  [...document.querySelectorAll<HTMLButtonElement>("main button")].find(
    (b) => b.textContent?.trim() === "What can I do here?",
  );
const guide = () => document.getElementById(toggle()?.getAttribute("aria-controls") ?? "none");
const links = () => [...(guide()?.querySelectorAll("a") ?? [])];
const hrefs = () => links().map((a) => a.getAttribute("href"));
const menu = () =>
  [...document.querySelectorAll('nav[aria-label="Main"] a')]
    .map((a) => a.getAttribute("href"))
    .filter((href) => href !== "/");
const about = (href: string) =>
  links().find((a) => a.getAttribute("href") === href)?.querySelector("span > span:last-child")?.textContent;

afterEach(() => {
  root?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mount(user: Partial<User>, state: unknown = null, assigned = !!user.scopeOps?.length) {
  vi.resetModules();
  HTMLElement.prototype.scrollIntoView = vi.fn();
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
  const me = { id: 7, username: "night-shift", role: "operator", createdAt, accessRevision: "r1", ...user };
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (raw: string, options?: RequestInit) => {
    const path = new URL(raw, location.origin).pathname;
    requests.push(`${options?.method ?? "GET"} ${path}`);
    if (path === "/api/auth/me") return Response.json(me);
    if (path === "/api/routers") return Response.json(assigned ? devices : []);
    if (path === "/api/sidebar-pins") return Response.json({ viewerId: me.id, pins: [] });
    if (path === "/api/governance/actions")
      return Response.json({ items: [], page: 1, pages: 1, total: 0, checked: 0, attention: 0 });
    if (path === "/api/fleet/summary")
      return Response.json({
        preferences: { days: 7, widgets: [] },
        counts: { prompts: 0, failures: 0, drift: 0, outages: 0, backups: 0, upgrades: 0 },
        devices: 0, groups: 0, active: 0, snippets: 0, knownFirmware: 0, protectedDevices: 0,
        trend: [], activity: [], frequent: [], upcoming: [],
      });
    if (path === "/api/fleet/setup") return Response.json({}, { status: 503 });
    return Response.json([]);
  });
  history.replaceState(state, "", "/");
  const [{ default: App }] = await Promise.all([
    import("../src/App"),
    import("../src/pages/dashboard"),
    import("../src/pages/scoped-fleet"),
  ]);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<App />);
  await wait(() => expect(document.querySelector("main h1")).toBeTruthy());
  return requests;
}
// The guide reads nothing of its own and changes nothing.
function quiet(requests: string[]) {
  expect(requests.filter((r) => !r.startsWith("GET "))).toEqual([]);
  expect(requests).not.toContain("GET /api/fleet/setup");
  expect(requests).not.toContain("GET /api/groups");
}

it("lists only the pages a limited account can open, in the words of its own permissions", async () => {
  const requests = await mount({ scoped: true, scopeOps: ["view"] });
  await wait(() => expect(main()).toContain("2 assigned devices"));
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  expect(guide()).toBeNull();
  const before = requests.length;
  toggle()!.click();
  await wait(() => expect(guide()?.textContent).toContain("Pages you can open"));
  expect(hrefs()).toEqual(["/routers", "/topology", "/firmware", "/security"]);
  expect(hrefs()).toEqual([...menu(), "/security"]);
  expect(about("/routers")).toBe("Open a device assigned to you to see its details.");
  expect(guide()!.textContent).toContain("Tell an administrator your username, night-shift, which devices");
  expect(guide()!.textContent).not.toMatch(/East 1|West 2|\d/);
  expect(requests.slice(before)).toEqual([]);
  toggle()!.click();
  await wait(() => expect(guide()).toBeNull());
  quiet(requests);
}, 30000);

it("describes approvals, exports and terminals only when the account has them", async () => {
  const all = ["view", "health", "run", "export", "terminal", "review", "compliance"];
  await mount({ scoped: true, scopeOps: all, canTerminal: true });
  await wait(() => toggle()!.click());
  await wait(() => expect(hrefs()).toEqual(["/routers", "/topology", "/firmware", "/jobs", "/governance", "/security"]));
  expect(about("/routers")).toBe(
    "Open a device assigned to you to see its details and health. Some devices may also offer a terminal.",
  );
  expect(about("/jobs")).toMatch(/^Run commands on devices where you have that permission.*You can export some results\.$/);
  expect(about("/governance")).toBe(
    "Follow and release your own requests. Review other people’s requests for your devices. See policy findings for your devices.",
  );
  root.unmount();
  document.body.replaceChildren();
  // Required approval blocks terminals for everyone and holds every job.
  await mount({ scoped: true, scopeOps: ["view", "run", "terminal"], canTerminal: false, reviewJobs: true });
  await wait(() => toggle()!.click());
  await wait(() => expect(about("/jobs")).toMatch(/^Submit commands for approval/));
  expect(about("/jobs")).not.toContain("export");
  expect(about("/routers")).not.toMatch(/terminal|health/);
  expect(about("/governance")).toBe("Follow and release your own requests.");
}, 30000);

it("opens by itself when nothing is assigned, explains how to ask, and stays optional", async () => {
  const requests = await mount({ scoped: true, scopeOps: [] });
  await wait(() => expect(guide()?.textContent).toContain("No devices are assigned to you"));
  expect(toggle()!.getAttribute("aria-expanded")).toBe("true");
  expect(guide()!.textContent).toMatch(/How to ask for access.*night-shift.*Users, with the Access button beside your name/);
  expect(hrefs()).toEqual(["/security"]);
  toggle()!.click();
  await wait(() => expect(guide()).toBeNull());
  expect(main()).toContain("0 assigned devices");
  quiet(requests);
}, 30000);

it("also explains an empty fleet when permissions outlive the deleted devices", async () => {
  // Closed while devices were still assigned. The empty list opens it again.
  const requests = await mount(
    { scoped: true, scopeOps: ["view"] },
    { operatorGuide: { scope: "7:operator:r1:some", open: false } },
    false,
  );
  await wait(() => expect(guide()?.textContent).toContain("No devices are assigned to you"));
  expect(guide()!.textContent).toMatch(/How to ask for access.*night-shift/);
  expect(guide()!.textContent).toContain("most pages have nothing to show or are missing from your menu");
  expect(hrefs()).toEqual([...menu(), "/security"]);
  toggle()!.click();
  await wait(() => expect(guide()).toBeNull());
  quiet(requests);
}, 30000);

it("covers the whole menu of an operator with fleet access and leaves out administration", async () => {
  const requests = await mount({ canTerminal: true });
  await wait(() => expect(main()).toContain("Needs Attention"));
  expect(guide()).toBeNull();
  toggle()!.click();
  await wait(() => expect(guide()?.textContent).toContain("Pages you can open"));
  expect(hrefs()).toHaveLength(14);
  expect(hrefs()).toEqual([...menu(), "/security"]);
  // A page added to the menu needs its own line here.
  for (const href of hrefs()) expect(about(href!), href!).toMatch(/^[A-Z].+\.$/);
  expect(hrefs().join()).not.toMatch(/admin|users|credentials|audit/);
  expect(guide()!.textContent).toContain("Administration pages are for administrators only.");
  quiet(requests);
}, 30000);

it("is not offered to administrators", async () => {
  await mount({ role: "admin" });
  await wait(() => expect(main()).toContain("Needs Attention"));
  expect(toggle()).toBeUndefined();
}, 30000);

it("ignores an open guide left in this tab by another account or by earlier access", async () => {
  for (const scope of ["8:operator:r1:some", "7:operator:r0:some"]) {
    await mount({ scoped: true, scopeOps: ["view"] }, { operatorGuide: { scope, open: true } });
    await wait(() => expect(main()).toContain("2 assigned devices"));
    expect(guide()).toBeNull();
    root.unmount();
    document.body.replaceChildren();
  }
  await mount({ scoped: true, scopeOps: ["view"] }, { operatorGuide: { scope: "7:operator:r1:some", open: true } });
  await wait(() => expect(hrefs()).toContain("/topology"));
}, 30000);
