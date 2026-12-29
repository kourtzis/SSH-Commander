import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "@/contexts/auth-context";
import { ThemeProvider } from "@/contexts/theme-context";
import { AppLayout } from "@/components/layout/app-layout";
import type { User } from "@workspace/api-client-react";

let root: Root;
let client: QueryClient;
const wait = (fn: () => void) => vi.waitFor(fn, { interval: 20, timeout: 5000 });
const nav = () => document.querySelector('nav[aria-label="Main"]');
const links = () =>
  [...(nav()?.querySelectorAll('section[aria-label="Personal shortcuts"] a') ?? [])].map((a) =>
    a.getAttribute("href"),
  );
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name,
  )!;
const click = (name: string) => {
  const el = button(name);
  expect(el, name).toBeTruthy();
  expect(el.disabled, name).toBe(false);
  el.click();
};
const admin: User = { id: 1, role: "admin", username: "Manager", createdAt: "2026-12-10T12:00:00Z" };
const operator: User = { ...admin, id: 2, role: "operator", username: "User" };
const editor = () => document.querySelector('ol[aria-label="Pinned order"]');

afterEach(() => {
  root?.unmount();
  client?.clear();
  document.body.replaceChildren();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function mount(width = 1280, initial: string[] = []) {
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
  const records = new Map([
    [1, initial],
    [2, ["topology"]],
  ]);
  const state = { failRead: false, failSave: false, owner: 1, requests: [] as unknown[], wrongViewer: false };
  vi.stubGlobal("fetch", async (raw: string, opts?: RequestInit) => {
    const path = new URL(raw, location.origin).pathname;
    if (path === "/api/tasks/parked") return Response.json([{ taskId: 1 }, { taskId: 2 }]);
    if (path === "/api/fleet/inbox") return Response.json({ items: [], total: 3, unread: 3 });
    if (path !== "/api/sidebar-pins") return Response.json([]);
    if (opts?.method === "PUT") {
      const value = JSON.parse(String(opts.body));
      state.requests.push(value);
      if (state.failSave) return Response.json({ error: "private-fixture" }, { status: 503 });
      records.set(value.viewerId, value.pins);
      return Response.json(value);
    }
    if (state.failRead) return Response.json({ error: "private-fixture" }, { status: 503 });
    return Response.json({ viewerId: state.wrongViewer ? 99 : state.owner, pins: records.get(state.owner) });
  });
  history.replaceState(null, "", "/jobs/17");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function render(user: User | null) {
    state.owner = user?.id ?? 0;
    if (!user) client.clear();
    root.render(
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <AuthContext.Provider
            value={{
              user,
              logout: async () => render(null),
              isLoading: false,
              isLoggingIn: false,
              login: vi.fn(),
            }}
          >
            {user ? <AppLayout>Example job</AppLayout> : <main>Signed out</main>}
          </AuthContext.Provider>
        </ThemeProvider>
      </QueryClientProvider>,
    );
  }
  render(admin);
  return { state, records, render };
}

for (const width of [390, 1280]) {
  it(`${width}px: pin, reorder, retry a failed save, navigate and restore the default menu`, async () => {
    const { state, records, render } = mount(width);
    async function menu() {
      if (width < 768) {
        await wait(() => expect(button("Open menu, 2 waiting for input")).toBeTruthy());
        click("Open menu, 2 waiting for input");
      }
      await wait(() => expect(nav()).toBeTruthy());
    }
    await menu();
    click("Pin pages");
    await wait(() => expect(button("Pin Users")).toBeTruthy());
    for (const fixed of ["Dashboard", "Approvals & compliance", "Alerts", "Account & Security"])
      expect(button(`Pin ${fixed}`)).toBeUndefined();
    for (const page of ["Devices", "Batch Jobs", "Users", "Scheduler", "Groups"]) {
      click(`Pin ${page}`);
      await wait(() => expect(button(`Unpin ${page}`)).toBeTruthy());
    }
    expect(button("Pin Backups").disabled).toBe(true);
    expect(button("Move Devices up").disabled).toBe(true);
    expect(button("Move Groups down").disabled).toBe(true);
    click("Move Batch Jobs up");
    await wait(() => expect(editor()?.firstElementChild?.textContent).toBe("Batch Jobs"));
    expect(document.activeElement).toBe(button("Move Batch Jobs down"));
    click("Unpin Scheduler");
    await wait(() => expect(button("Pin Backups").disabled).toBe(false));
    expect(document.activeElement).toBe(button("Pin Scheduler"));
    click("Pin Backups");
    await wait(() => expect(button("Unpin Backups")).toBeTruthy());
    state.failSave = true;
    click("Save pins");
    await wait(() => expect(document.body.textContent).toContain("Could not save pinned pages"));
    expect(document.body.textContent).not.toContain("private-fixture");
    expect(links()).toEqual([]);
    state.failSave = false;
    click("Save pins");
    const expected = ["/jobs", "/routers", "/users", "/groups", "/backups"];
    await wait(() => expect(links()).toEqual(expected));
    expect(records.get(1)).toEqual(["jobs", "devices", "users", "groups", "backups"]);
    expect(state.requests[1]).toEqual({ viewerId: 1, pins: records.get(1) });
    expect(nav()?.querySelectorAll('a[href="/jobs"]')).toHaveLength(1);
    expect(nav()?.querySelector('a[href="/jobs"] [title="2 devices waiting for input"]')).toBeTruthy();
    expect(nav()?.querySelector('a[href="/alerts"]')?.textContent).toContain("3 unread notifications");
    expect(nav()?.querySelectorAll("[aria-current]")).toHaveLength(1);
    await wait(() => expect(document.activeElement).toBe(button("Edit pinned pages")));
    nav()!.querySelector<HTMLAnchorElement>('a[href="/routers"]')!.click();
    await wait(() => expect(location.pathname).toBe("/routers"));
    if (width < 768) await wait(() => expect(nav()).toBeNull());
    document.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, key: "k", bubbles: true }));
    await wait(() => expect(document.querySelectorAll('[cmdk-item][data-value="Devices"]')).toHaveLength(1));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await wait(() => expect(document.querySelector("[cmdk-root]")).toBeNull());
    render(null);
    await wait(() => expect(nav()).toBeNull());
    render(admin);
    await menu();
    await wait(() => expect(links()).toEqual(expected));
    click("Edit pinned pages");
    await wait(() => expect(editor()).toBeTruthy());
    click("Restore defaults");
    await wait(() => expect(editor()).toBeNull());
    click("Save pins");
    await wait(() => expect(links()).toEqual([]));
    expect(records.get(1)).toEqual([]);
    expect(nav()?.querySelector('#nav-Fleet a[aria-current="page"]')?.getAttribute("href")).toBe("/routers");
    expect(nav()?.querySelector('#nav-Automation a[href="/jobs"] [title]')).toBeTruthy();
  }, 30000);
}

it("drops hidden pages and unsaved selections on permission changes and sign-out", async () => {
  const { render, records, state } = mount(1280, ["users", "jobs", "devices", "removed", "/drift"]);
  await wait(() => expect(links()).toEqual(["/users", "/jobs", "/routers"]));
  click("Edit pinned pages");
  await wait(() => expect(button("Pin Credentials")).toBeTruthy());
  click("Pin Credentials");
  await wait(() => expect(button("Unpin Credentials")).toBeTruthy());
  render({ ...admin, role: "operator", scoped: true, scopeOps: ["view"], accessRevision: "updated" });
  await wait(() => expect(links()).toEqual(["/routers"]));
  expect(editor()).toBeNull();
  expect(nav()?.querySelector('a[href="/users"],a[href="/jobs"]')).toBeNull();
  click("Edit pinned pages");
  await wait(() => expect(button("Pin Topology")).toBeTruthy());
  expect(button("Pin Users")).toBeUndefined();
  expect(button("Pin Groups")).toBeUndefined();
  render({ ...admin, role: "operator", scoped: true, scopeOps: [], accessRevision: "revoked" });
  await wait(() => expect(links()).toEqual([]));
  expect(button("Pin pages")).toBeUndefined();
  click("Sign Out");
  await wait(() => expect(document.body.textContent).toContain("Signed out"));
  render(operator);
  await wait(() => expect(links()).toEqual(["/topology"]));
  expect(state.requests).toEqual([]);
  expect(records.get(1)).toContain("users");
  state.wrongViewer = true;
  render({ ...operator, accessRevision: "new" });
  await wait(() => expect(links()).toEqual([]));
  click("Pin pages");
  await wait(() => expect(document.body.textContent).toContain("Could not load pinned pages"));
  state.wrongViewer = false;
  click("Retry");
  await wait(() => expect(links()).toEqual(["/topology"]));
  click("Unpin Topology");
  await wait(() => expect(button("Pin Topology")).toBeTruthy());
  click("Cancel");
  expect(links()).toEqual(["/topology"]);
  expect(state.requests).toEqual([]);
}, 30000);
