import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "@/contexts/auth-context";
import { Inbox, useInbox } from "@/components/fleet/health-lists";
import { formatDate } from "@/lib/utils";

const wait = (fn: () => void) => vi.waitFor(fn, { interval: 20, timeout: 4500 });
const clients: QueryClient[] = [];
const roots: Root[] = [];
const channels = new Set<MockChannel>();
const signals: unknown[] = [];
class MockChannel {
  onmessage?: (event: { data: unknown }) => void;
  constructor() {
    channels.add(this);
  }
  postMessage(data: unknown) {
    signals.push(data);
    for (const target of channels) if (target !== this) target.onmessage?.({ data });
  }
  close() {
    channels.delete(this);
  }
}
function Badge() {
  const { data } = useInbox();
  return <output>{data?.unread ?? "unavailable"}</output>;
}
function tab() {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const client = new QueryClient();
  roots.push(root);
  clients.push(client);
  root.render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider
        value={{
          user: { id: 9, username: "fixture", createdAt: "2026-01-01", role: "operator" },
          login: vi.fn(),
          logout: vi.fn(),
          isLoading: false,
          isLoggingIn: false,
        }}
      >
        <Badge />
        <Inbox />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return host;
}
const button = (host: Element, name: string) =>
  [...host.querySelectorAll("button")].find((el) => el.textContent?.trim() === name)!;
const badge = (host: Element) => host.querySelector("output")?.textContent;
const active = (host: Element) => host.querySelector("article a")?.textContent;
const start = Date.parse("2026-10-25T00:30:00Z");
function fixture() {
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("BroadcastChannel", MockChannel);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const item = {
    key: "down:1:5",
    occurrence: "down:1:5",
    kind: "outages",
    title: "East",
    href: "/routers/1",
    at: new Date(start).toISOString(),
    detail: "Unreachable",
  };
  const prompt = {
    ...item,
    key: "prompt:2",
    occurrence: null,
    kind: "prompts",
    title: "Input needed",
    detail: "Waiting",
    href: "/jobs/2",
  };
  const state = {
    now: start,
    until: 0,
    reject: false,
    revoked: false,
    account: 9,
    reads: 0,
    writes: [] as unknown[],
  };
  vi.stubGlobal("fetch", async (path: string, opts?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (state.revoked) return Response.json({ error: "No access" }, { status: 403 });
    if (url.pathname === "/api/fleet/snooze" && opts?.method === "PUT") {
      const input = JSON.parse(String(opts.body));
      state.writes.push(input);
      if (state.reject) return Response.json({ error: "internal-fixture" }, { status: 503 });
      state.until = input.minutes ? state.now + input.minutes * 60000 : 0;
      return Response.json({ snoozedUntil: state.until ? new Date(state.until).toISOString() : null });
    }
    if (url.pathname !== "/api/fleet/inbox") throw Error("Unexpected request");
    state.reads++;
    const later = state.until > state.now;
    const next = later ? new Date(state.until).toISOString() : null;
    const selected = url.searchParams.get("filter") === "snoozed";
    const kind = url.searchParams.get("kind");
    const rows = (
      selected ? (later ? [{ ...item, snoozedUntil: next }] : []) : later ? [prompt] : [item, prompt]
    ).filter((row) => !kind || row.kind === kind);
    return Response.json({
      viewerId: state.account,
      serverTime: new Date(state.now).toISOString(),
      nextReturnAt: next,
      snoozed: later ? 1 : 0,
      total: rows.length,
      items: rows,
      unread: later ? 1 : 2,
    });
  });
  return state;
}
afterEach(() => {
  for (const root of roots.splice(0)) root.unmount();
  for (const client of clients.splice(0)) client.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  channels.clear();
  signals.length = 0;
});

it("keeps a failed save visible, retries once, synchronizes tabs and brings back early", async () => {
  const state = fixture(),
    first = tab(),
    second = tab();
  await wait(() => expect(active(first)).toContain("East"));
  expect(first.querySelectorAll('[aria-label^="Snooze "]')).toHaveLength(1);
  await wait(() => expect(badge(second)).toBe("2"));
  state.reject = true;
  const trigger = button(first, "Snooze");
  trigger.focus();
  trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await wait(() => expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(4));
  const hour = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (el) => el.textContent === "1 hour",
  )!;
  hour.click();
  await wait(() => expect(first.querySelector('[role="alert"]')?.textContent).toContain("Could not update"));
  expect(first.textContent).not.toContain("internal-fixture");
  expect(active(first)).toContain("East");
  expect(badge(first)).toBe("2");
  expect(state.writes).toEqual([{ viewerId: 9, key: "down:1:5", occurrence: "down:1:5", minutes: 60 }]);
  state.reject = false;
  const retry = button(first, "Retry");
  retry.click();
  retry.click();
  await wait(() =>
    expect(first.textContent).toContain(
      "Snoozed until " + formatDate(new Date(start + 3600000).toISOString()),
    ),
  );
  await wait(() => expect(badge(second)).toBe("1"));
  expect(badge(first)).toBe("1");
  expect(active(first)).toContain("Input needed");
  expect(active(second)).toContain("Input needed");
  expect(state.writes).toHaveLength(2);
  expect(signals).toEqual(["changed"]);
  const third = tab();
  await wait(() => expect(badge(third)).toBe("1"));
  button(third, "Snoozed (1)").click();
  await wait(() => expect(third.querySelector("time")?.dateTime).toBe(new Date(state.until).toISOString()));
  expect(active(third)).toContain("East");
  const select = third.querySelector<HTMLSelectElement>('[aria-label="Notification type"]')!;
  select.value = "prompts";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(() => expect(third.textContent).toContain("No matching snoozed"));
  select.value = "outages";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(() => expect(button(third, "Bring back")).toBeTruthy());
  button(third, "Bring back").click();
  await wait(() => expect(badge(second)).toBe("2"));
  await wait(() => expect(third.textContent).toContain("No matching snoozed"));
  expect(state.writes.at(-1)).toMatchObject({ minutes: 0, viewerId: 9 });
  expect(active(first)).toContain("East");
});

it("refreshes at the server deadline, wakes from a sleeping tab and hides inaccessible items", async () => {
  const state = fixture();
  state.until = start + 350;
  const host = tab();
  await wait(() => expect(badge(host)).toBe("1"));
  state.now = state.until;
  await wait(() => expect(badge(host)).toBe("2"));
  state.until = state.now + 900000;
  window.dispatchEvent(new Event("focus"));
  await wait(() => expect(badge(host)).toBe("1"));
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  state.now += 900000;
  document.dispatchEvent(new Event("visibilitychange"));
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(() => expect(badge(host)).toBe("2"));
  expect(active(host)).toContain("East");
  state.account = 10;
  window.dispatchEvent(new Event("pageshow"));
  await wait(() => expect(host.textContent).toContain("Inbox unavailable"));
  expect(host.querySelector("article")).toBeNull();
  state.account = 9;
  button(host, "Retry").click();
  await wait(() => expect(active(host)).toContain("East"));
  state.revoked = true;
  window.dispatchEvent(new Event("focus"));
  await wait(() => expect(host.textContent).toContain("Inbox unavailable"));
  expect(host.querySelector("article")).toBeNull();
  expect(badge(host)).toBe("unavailable");
  expect(state.writes).toEqual([]);
});
