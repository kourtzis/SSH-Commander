import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "@/contexts/auth-context";
import { ThemeProvider } from "@/contexts/theme-context";
import { AppLayout } from "@/components/layout/app-layout";
import { sidebarDestinations } from "@/components/layout/sidebar-nav";
import { defaultFilter } from "cmdk";
import type { User } from "@workspace/api-client-react";

let root: Root;
let resize: (width: number) => void;
const wait = (fn: () => void) => vi.waitFor(fn, { interval: 20, timeout: 4000 });
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(name),
  )!;
const switcher = () => document.querySelector<HTMLInputElement>("input[cmdk-input]");
const press = (key: string, init: KeyboardEventInit = {}) =>
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
  );

afterEach(() => {
  root.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const operator: User = { id: 1, role: "operator", username: "User", createdAt: "2026-12-10T12:00:00Z" };

function mount(width: number, platform = "Win32", user = operator) {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  const listeners = new Set<() => void>();
  resize = (next) => {
    vi.stubGlobal("innerWidth", next);
    listeners.forEach((listener) => listener());
  };
  resize(width);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async (raw: string) =>
    Response.json(raw.includes("inbox") ? { items: [], unread: 0 } : raw.includes("pins") ? { viewerId: 1, pins: [] } : []),
  );
  history.replaceState(null, "", "/jobs/17");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThemeProvider>
        <AuthContext.Provider
          value={{
            user,
            logout: vi.fn(),
            login: vi.fn(),
            isLoading: false,
            isLoggingIn: false,
          }}
        >
          <AppLayout>
            <button>Page action</button>
          </AppLayout>
        </AuthContext.Provider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

for (const [platform, hint, keys] of [
  ["MacIntel", "⌘K", "Meta+K"],
  ["Win32", "Ctrl K", "Control+K"],
  ["Linux x86_64", "Ctrl K", "Control+K"],
])
  it(`shows ${hint} on ${platform} and returns focus to the search button`, async () => {
    mount(1280, platform);
    await wait(() => expect(button("Search pages")).toBeTruthy());
    const search = button("Search pages");
    expect(search.querySelector("kbd")?.textContent).toBe(hint);
    expect(search.getAttribute("aria-keyshortcuts")).toBe(keys);
    // Safari does not focus a clicked button. The switcher must not rely on it.
    expect(document.activeElement).toBe(document.body);
    search.click();
    await wait(() => expect(document.activeElement).toBe(switcher()));
    press("Escape");
    await wait(() => expect(switcher()).toBeNull());
    await wait(() => expect(document.activeElement).toBe(search));
  });

it("closes the phone menu before opening the switcher and returns to the menu button", async () => {
  mount(390);
  await wait(() => expect(button("Open menu")).toBeTruthy());
  let overlapped = false;
  const observer = new MutationObserver(() => {
    overlapped ||= document.querySelectorAll('[role="dialog"]').length > 1;
  });
  observer.observe(document.body, { childList: true, subtree: true });
  const menu = button("Open menu");
  menu.click();
  await wait(() => expect(button("Search pages")).toBeTruthy());
  // The shortcut is ignored inside the open menu, so no hint is offered there.
  expect(button("Search pages").querySelector("kbd")).toBeNull();
  expect(button("Search pages").hasAttribute("aria-keyshortcuts")).toBe(false);
  button("Search pages").click();
  await wait(() => expect(document.activeElement).toBe(switcher()));
  expect(document.querySelector('nav[aria-label="Main"]')).toBeNull();
  press("Escape");
  await wait(() => expect(switcher()).toBeNull());
  await wait(() => expect(document.activeElement).toBe(menu));

  // An ordinary dismissal must not open the switcher afterwards.
  menu.click();
  await wait(() => expect(button("Search pages")).toBeTruthy());
  press("Escape");
  await wait(() => expect(button("Search pages")).toBeUndefined());
  await wait(() => expect(document.activeElement).toBe(menu));
  expect(switcher()).toBeNull();
  observer.disconnect();
  expect(overlapped).toBe(false);
});

it("follows the visible control when the layout changes while searching", async () => {
  mount(1280);
  await wait(() => expect(button("Search pages")).toBeTruthy());
  button("Search pages").click();
  await wait(() => expect(document.activeElement).toBe(switcher()));
  resize(390);
  await wait(() => expect(button("Open menu")).toBeTruthy());
  press("Escape");
  await wait(() => expect(switcher()).toBeNull());
  await wait(() => expect(document.activeElement).toBe(button("Open menu")));
});

it("keeps the keyboard shortcut returning to where it was pressed", async () => {
  mount(1280);
  await wait(() => expect(button("Page action")).toBeTruthy());
  button("Page action").focus();
  press("k", { ctrlKey: true });
  await wait(() => expect(document.activeElement).toBe(switcher()));
  press("Escape");
  await wait(() => expect(document.activeElement).toBe(button("Page action")));
});

// Results in the order shown. Enter opens the first.
async function results(search: string) {
  const input = switcher()!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, search);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(() => expect(input.value).toBe(search));
  await new Promise((resolve) => setTimeout(resolve, 50));
  return [...document.querySelectorAll("[cmdk-item]")].map((item) => item.textContent);
}
async function openSearch(user: User) {
  mount(1280, "Win32", user);
  await wait(() => expect(button("Search pages")).toBeTruthy());
  button("Search pages").click();
  await wait(() => expect(document.activeElement).toBe(switcher()));
}

it("finds pages by other names once, shows the real name and opens the page", async () => {
  await openSearch(operator);
  expect(await results("schedules")).toEqual(["Scheduler"]);
  expect(await results("ROUTERS")).toEqual(["Devices"]);
  expect(document.querySelector("[cmdk-item]")?.getAttribute("aria-selected")).toBe("true");
  press("Enter");
  await wait(() => expect(location.pathname).toBe("/routers"));
});

it("does not reveal administrator or ungranted pages through their other names", async () => {
  await openSearch(operator);
  for (const search of ["jump hosts", "permissions", "ssh sessions"])
    expect((await results(search)).filter((name) => /Credentials|Users|Terminals/.test(name!))).toEqual([]);
  root.unmount();
  document.body.replaceChildren();
  await openSearch({ ...operator, scoped: true, scopeOps: ["view"] });
  expect(await results("schedules")).toEqual([]);
  expect(document.body.textContent).toContain("No matching pages.");
  expect(await results("routers")).toEqual(["Devices"]);
});

it("ranks every page first for its own name, each word start in it and its other names", () => {
  const pages = sidebarDestinations(true);
  const first = (search: string) =>
    pages
      .map((page) => ({ name: page.name, score: defaultFilter!(page.name, search, page.aliases) }))
      .reduce((best, next) => (next.score > best.score ? next : best)).name;
  for (const { name, aliases } of pages) {
    const own = name.split(/[^A-Za-z]+/).filter((word) => word.length > 3);
    for (const search of [name, ...own, ...own.map((word) => word.slice(0, 4)), ...(aliases ?? [])])
      expect(first(search.toLowerCase()), search).toBe(name);
  }
});
