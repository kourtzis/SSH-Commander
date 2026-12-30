import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { navigate } from "wouter/use-browser-location";
import { AuthContext } from "@/contexts/auth-context";
import { ThemeProvider } from "@/contexts/theme-context";
import { AppLayout } from "@/components/layout/app-layout";
import type { User } from "@workspace/api-client-react";

type Choices = Record<string, boolean>;
let browsers: { root: Root; client: QueryClient; host: HTMLElement }[] = [];
const wait = (fn: () => void) => vi.waitFor(fn, { interval: 20, timeout: 5000 });
const admin: User = { id: 1, role: "admin", username: "Manager", createdAt: "2026-12-10T12:00:00Z" };
const operator: User = { ...admin, id: 2, role: "operator", username: "User" };
const defaults = { Fleet: true, Automation: true, Maintenance: true, Administration: false };
const operatorDefaults = { Fleet: true, Automation: true, Maintenance: true };

afterEach(() => {
  for (const { root, client, host } of browsers) {
    root.unmount();
    client.clear();
    host.remove();
  }
  browsers = [];
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function setup(width = 1280) {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("matchMedia", () => ({
    matches: width < 768,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const records = new Map<number, Choices>();
  const server = {
    // The account signed in on this browser, as its cookie would say.
    owner: 1,
    records,
    down: false,
    hold: null as Promise<void> | null,
    sent: [] as unknown[],
    pinned: [] as string[],
    pinSaves: 0,
  };
  vi.stubGlobal("fetch", async (raw: string, opts?: RequestInit) => {
    const { pathname } = new URL(raw, location.origin);
    if (pathname === "/api/tasks/parked") return Response.json([{ taskId: 1 }, { taskId: 2 }]);
    if (pathname === "/api/fleet/inbox") return Response.json({ items: [], total: 3, unread: 3 });
    if (pathname === "/api/sidebar-pins") {
      if (opts?.method === "PUT") server.pinSaves++;
      return Response.json({ viewerId: server.owner, pins: server.pinned });
    }
    if (pathname !== "/api/sidebar-sections") return Response.json([]);
    const save = opts?.method === "PATCH";
    const { hold, owner } = server;
    if (save) {
      const { viewerId, sections } = JSON.parse(String(opts.body));
      server.sent.push(sections);
      if (hold) await hold;
      if (server.down) return Response.json({ error: "private-fixture" }, { status: 503 });
      if (viewerId !== server.owner) return Response.json({ error: "private-fixture" }, { status: 403 });
      const next = Object.entries({ ...records.get(viewerId), ...sections }).filter(([, v]) => v !== null);
      records.set(viewerId, Object.fromEntries(next) as Choices);
      return Response.json({ viewerId, sections: records.get(viewerId) });
    }
    const answer = { viewerId: owner, sections: records.get(owner) ?? {} };
    if (hold) await hold;
    if (server.down) return Response.json({ error: "private-fixture" }, { status: 503 });
    return Response.json(answer);
  });
  history.replaceState(null, "", "/");

  function browser(first: User) {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    browsers.push({ root, client, host });
    function render(user: User | null) {
      if (user) server.owner = user.id;
      else client.clear();
      root.render(
        <QueryClientProvider client={client}>
          <ThemeProvider>
            <AuthContext.Provider
              value={{ user, logout: async () => render(null), isLoading: false, isLoggingIn: false, login: vi.fn() }}
            >
              {user ? <AppLayout>Page</AppLayout> : <main>Signed out</main>}
            </AuthContext.Provider>
          </ThemeProvider>
        </QueryClientProvider>,
      );
    }
    render(first);
    // The phone menu opens in a portal, outside this browser's own element.
    const nav = () => (width < 768 ? document : host).querySelector('nav[aria-label="Main"]')!;
    const heading = (name: string) =>
      [...nav().querySelectorAll<HTMLButtonElement>("h2 > button")].find((b) => b.textContent?.includes(name))!;
    return {
      render,
      nav,
      heading,
      open: () =>
        Object.fromEntries(
          [...(nav()?.querySelectorAll<HTMLButtonElement>("h2 > button") ?? [])].map((b) => [
            document.getElementById(b.getAttribute("aria-controls")!)?.id.slice(4),
            b.getAttribute("aria-expanded") === "true",
          ]),
        ),
      press: (name: string) => heading(name).click(),
      reset: () => [...nav().querySelectorAll("button")].find((b) => b.textContent === "Reset menu sections"),
      status: () => nav().querySelector(':scope [role="status"]')?.textContent,
      refresh: () => window.dispatchEvent(new Event("visibilitychange")),
    };
  }
  return { server, browser };
}

it("follows the account to a second browser, and never another account on this one", async () => {
  sessionStorage.setItem("nav-Fleet", "closed");
  const { server, browser } = setup();
  const first = browser(admin);
  await wait(() => expect(first.open()).toEqual(defaults));
  expect(first.reset()).toBeUndefined();
  first.press("Fleet");
  first.press("Administration");
  const chosen = { ...defaults, Fleet: false, Administration: true };
  await wait(() => expect(first.open()).toEqual(chosen));
  await wait(() => expect(server.records.get(1)).toEqual({ fleet: false, administration: true }));
  expect(server.pinSaves).toBe(0);

  const second = browser(admin);
  await wait(() => expect(second.open()).toEqual(chosen));
  second.press("Maintenance");
  await wait(() => expect(server.records.get(1)).toMatchObject({ maintenance: false, fleet: false }));
  first.refresh();
  await wait(() => expect(first.open()).toEqual({ ...chosen, Maintenance: false }));

  first.render(null);
  await wait(() => expect(first.nav()).toBeNull());
  first.render(operator);
  await wait(() => expect(first.open()).toEqual(operatorDefaults));
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(first.open()).toEqual(operatorDefaults);
  first.press("Automation");
  await wait(() => expect(server.records.get(2)).toEqual({ automation: false }));
  expect(server.records.get(1)).toEqual({ fleet: false, administration: true, maintenance: false });
  first.render(null);
  await wait(() => expect(first.nav()).toBeNull());
  first.render(admin);
  await wait(() => expect(first.open()).toEqual({ ...chosen, Maintenance: false }));
  // An answer for whoever signed in from another tab is not used.
  server.records.set(2, { fleet: false, automation: false, maintenance: false });
  const stale = browser({ ...admin, accessRevision: "later" });
  server.owner = 2;
  await wait(() => expect(stale.open()).toEqual(defaults));
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(stale.open()).toEqual(defaults);
  expect(Object.keys(sessionStorage)).toEqual(["nav-Fleet"]);
}, 20000);

it("opens the section of a linked page without changing the saved choice", async () => {
  const { server, browser } = setup();
  server.records.set(1, { fleet: false, automation: false });
  const view = browser(admin);
  await wait(() => expect(view.open()).toEqual({ ...defaults, Fleet: false, Automation: false }));
  expect(view.heading("Automation").querySelector('[title="2 devices waiting for input"]')).toBeTruthy();
  navigate("/jobs/17");
  await wait(() => expect(view.open()).toEqual({ ...defaults, Fleet: false }));
  expect(view.heading("Automation").querySelector("[title]")).toBeNull();
  expect(view.nav().querySelector('a[href="/jobs"] [title="2 devices waiting for input"]')).toBeTruthy();
  navigate("/routers");
  await wait(() => expect(view.open()).toEqual({ ...defaults, Automation: false }));
  navigate("/users");
  await wait(() => expect(view.open()).toEqual({ ...defaults, Fleet: false, Automation: false, Administration: true }));
  expect(server.sent).toEqual([]);

  // Closing the open page's section is a choice, and lasts until another page.
  navigate("/backups");
  await wait(() => expect(view.heading("Maintenance").textContent).toContain("Current section"));
  view.press("Maintenance");
  await wait(() => expect(view.open().Maintenance).toBe(false));
  await wait(() => expect(server.records.get(1)?.maintenance).toBe(false));
  navigate("/upgrades");
  await wait(() => expect(view.open().Maintenance).toBe(true));
  navigate("/");
  await wait(() => expect(view.open().Maintenance).toBe(false));
}, 20000);

it("keeps the menu working while choices cannot be read or saved, then saves them", async () => {
  const { server, browser } = setup();
  server.records.set(1, { maintenance: false });
  server.down = true;
  const view = browser(admin);
  await wait(() => expect(view.open()).toEqual(defaults));
  view.press("Fleet");
  await wait(() => expect(view.status()).toContain("not saved yet"));
  expect(view.open()).toEqual({ ...defaults, Fleet: false });
  expect(document.body.textContent).not.toContain("private-fixture");
  // The unsaved choice outlasts a page change, which also tries again.
  navigate("/users");
  await wait(() => expect(server.sent).toEqual([{ fleet: false }, { fleet: false }]));
  await wait(() => expect(view.status()).toContain("not saved yet"));
  expect(view.open().Fleet).toBe(false);
  server.down = false;
  navigate("/");
  await wait(() => expect(view.open()).toEqual({ ...defaults, Fleet: false, Maintenance: false }));
  expect(server.records.get(1)).toEqual({ fleet: false, maintenance: false });
  expect(view.status()).toBe("");

  // Quick changes go one at a time, and the last one wins.
  let release = () => {};
  server.hold = new Promise((resolve) => (release = resolve));
  server.sent = [];
  view.press("Fleet");
  await wait(() => expect(view.open().Fleet).toBe(true));
  expect(server.sent).toEqual([{ fleet: true }]);
  view.press("Fleet");
  await wait(() => expect(view.open().Fleet).toBe(false));
  view.press("Automation");
  await wait(() => expect(view.open().Automation).toBe(false));
  expect(server.sent).toHaveLength(1);
  // A read that began earlier must not bring the old layout back.
  view.refresh();
  server.hold = null;
  release();
  await wait(() => expect(server.sent).toEqual([{ fleet: true }, { fleet: false, automation: false }]));
  await wait(() =>
    expect(server.records.get(1)).toEqual({ fleet: false, automation: false, maintenance: false }),
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(view.open()).toEqual({ Fleet: false, Automation: false, Maintenance: false, Administration: false });
}, 20000);

for (const width of [390, 1280]) {
  it(`${width}px: resets every section and hands focus to the first one`, async () => {
    const { server, browser } = setup(width);
    server.records.set(1, { fleet: false, administration: true });
    server.pinned = ["users"];
    history.replaceState(null, "", "/backups");
    const view = browser(admin);
    if (width < 768) {
      await wait(() => expect(document.querySelector('button[aria-label^="Open menu"]')).toBeTruthy());
      document.querySelector<HTMLButtonElement>('button[aria-label^="Open menu"]')!.click();
    }
    await wait(() => expect(view.open()).toEqual({ ...defaults, Fleet: false, Administration: true }));
    view.press("Maintenance");
    await wait(() => expect(view.open().Maintenance).toBe(false));
    view.reset()!.focus();
    view.reset()!.click();
    await wait(() => expect(view.open()).toEqual(defaults));
    expect(document.activeElement).toBe(view.heading("Fleet"));
    expect(view.reset()).toBeUndefined();
    expect(view.status()).toBe("Menu sections reset.");
    await wait(() => expect(server.records.get(1)).toEqual({}));
    expect(server.pinSaves).toBe(0);
    expect(view.nav().querySelector('section[aria-label="Personal shortcuts"] a[href="/users"]')).toBeTruthy();
  }, 20000);
}

it("asks for nothing on a limited account, whose short menu has no sections", async () => {
  const { server, browser } = setup();
  let asked = 0;
  const original = globalThis.fetch;
  vi.stubGlobal("fetch", (raw: string, opts?: RequestInit) => {
    if (raw.includes("sidebar-sections")) asked++;
    return original(raw, opts);
  });
  const view = browser({ ...operator, scoped: true, scopeOps: ["view"] });
  await wait(() => expect(view.nav().querySelector('a[href="/routers"]')).toBeTruthy());
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect([asked, server.sent.length, Object.keys(view.open()).length]).toEqual([0, 0, 0]);
});
