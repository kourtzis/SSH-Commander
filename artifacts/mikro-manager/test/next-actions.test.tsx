import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextActions } from "../src/components/governance/next-actions";

const viewer = vi.hoisted(() => ({ id: 1, role: "admin", accessRevision: "a", scoped: false }));
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => ({ user: viewer }) }));
const text = () => document.body.textContent ?? "";
const wait = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 25 });
let root: Root;
let client: QueryClient;
afterEach(() => {
  root?.unmount();
  client?.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("rechecks deadlines, removes stale actions after failures, and clears results when access changes", async () => {
  vi.stubGlobal("innerWidth", 768);
  const start = Date.now();
  const expiresAt = new Date(start + 60000).toISOString();
  const empty = { items: [], total: 0, page: 1, pages: 1, attention: 0, checked: 0 };
  const assigned = {
    ...empty,
    total: 1,
    nextExpiry: expiresAt,
    items: [{ id: 12, action: "review", subject: "upgrade", expiresAt }],
  };
  const calls: string[] = [];
  let reply: (response: Response) => void;
  vi.stubGlobal("fetch", (url: string, options: RequestInit) => {
    calls.push(`${options.method} ${new URL(url, location.origin).pathname}`);
    return new Promise<Response>((resolve) => {
      reply = resolve;
    });
  });
  client = new QueryClient();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const render = () =>
    root.render(
      <QueryClientProvider client={client}>
        <NextActions />
      </QueryClientProvider>,
    );
  render();
  await wait(() => expect(text()).toContain("Loading your actions"));
  await wait(() => expect(calls).toHaveLength(1));
  reply!(Response.json(assigned));
  await wait(() => expect(text()).toContain("Firmware upgrade"));
  expect(document.querySelector("time")?.dateTime).toBe(expiresAt);
  expect(document.querySelector("a")?.getAttribute("href")).toBe("/governance?tab=approvals&review=12");
  // The browser can return from sleep after missing the original timer.
  vi.setSystemTime(start + 61000);
  window.dispatchEvent(new Event("focus"));
  await wait(() => expect(text()).toContain("deadline has passed"));
  expect(text()).not.toContain("My next actions (1)");
  expect(document.querySelector("a")).toBeNull();
  await wait(() => expect(calls).toHaveLength(2));
  reply!(Response.json(assigned));
  await wait(() => expect(client.isFetching()).toBe(0));
  expect(document.querySelector("a")).toBeNull();
  expect(calls).toHaveLength(2);
  void client.invalidateQueries();
  await wait(() => expect(calls).toHaveLength(3));
  reply!(Response.json({ error: "private" }, { status: 503 }));
  await wait(() => expect(text()).toContain("Could not load"));
  expect(text()).not.toContain("private");
  document.querySelector("button")!.click();
  await wait(() => expect(calls).toHaveLength(4));
  reply!(Response.json({ ...empty, total: 1, items: [{ id: 8, action: "paused", subject: "change" }] }));
  await wait(() => expect(text()).toContain("Change #8"));
  viewer.accessRevision = "b";
  viewer.role = "operator";
  viewer.scoped = true;
  render();
  await wait(() => expect(calls).toHaveLength(5));
  expect(document.querySelector("a")).toBeNull();
  reply!(Response.json(empty));
  await wait(() => expect(text()).toContain("No actions need your attention"));
  expect(calls.every((call) => call === "GET /api/governance/actions")).toBe(true);
});

type Item = { id: number; action: string; subject: string; expiresAt?: string };
const later = () => new Date(Date.now() + 3600000).toISOString();
const reviews = (...ids: number[]): Item[] =>
  ids.map((id) => ({ id, action: "review", subject: "job", expiresAt: later() }));
const place = (page: number, opened?: object, scope = "1:operator:a:false") => ({
  sshPosition: 4,
  nextActions: { scope, page, opened },
});
const opened = (id: number, index: number) => ({ href: `/governance?tab=approvals&review=${id}`, index });

// Pages of five, clamped to the last page as the server does.
type Server = { items: Item[]; status: number; gate?: Promise<void> };
function openHome(state: object | null, items: Item[], server: Server = { items, status: 200 }) {
  server.items = items;
  const asked: number[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    if (server.status !== 200) return Response.json({ error: "private" }, { status: server.status });
    const wanted = Number(new URL(url, location.origin).searchParams.get("page"));
    asked.push(wanted);
    await server.gate;
    const pages = Math.max(1, Math.ceil(server.items.length / 5));
    const page = Math.min(wanted, pages);
    const shown = server.items.slice((page - 1) * 5, page * 5);
    return Response.json({ items: shown, page, pages, total: server.items.length, attention: 0, checked: 0 });
  });
  root?.unmount();
  document.body.replaceChildren();
  history.pushState(state, "", "/");
  client = new QueryClient();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <QueryClientProvider client={client}>
      <NextActions />
    </QueryClientProvider>,
  );
  return { asked, server };
}
const focused = () => document.activeElement?.getAttribute("href") ?? document.activeElement?.textContent;
const press = (label: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
const asOperator = () => Object.assign(viewer, { id: 1, role: "operator", accessRevision: "a", scoped: false });

it("returns to the opened action on its page, loading the list again first", async () => {
  asOperator();
  const { asked, server } = openHome(null, reviews(1, 2, 3, 4, 5, 6, 7, 8));
  await wait(() => expect(text()).toContain("Page 1 of 2"));
  expect(document.activeElement).toBe(document.body);
  press("Next actions");
  await wait(() => expect(text()).toContain("Page 2 of 2"));
  // An older action closes while the record is open, so this page moves up.
  document.querySelector<HTMLAnchorElement>('a[href$="review=7"]')!.click();
  expect(location.pathname + location.search).toBe("/governance?tab=approvals&review=7");
  expect(history.state?.nextActions).toBeUndefined();
  server.items = reviews(2, 3, 4, 5, 9, 6, 7, 8);
  (document.activeElement as HTMLElement).blur();
  let answer!: () => void;
  server.gate = new Promise((resolve) => (answer = resolve));
  history.back();
  await wait(() => expect(text()).toContain("Loading your actions"));
  expect(document.querySelector("li")).toBeNull();
  answer();
  await wait(() => expect(focused()).toBe("/governance?tab=approvals&review=7"));
  expect(text()).toContain("Page 2 of 2");
  expect(asked).toEqual([1, 2, 2]);
  expect(location.href).not.toContain("page");
  // Turning the page is a new place, without a row to return to.
  press("Previous actions");
  await wait(() => expect(history.state.nextActions).toMatchObject({ page: 1 }));
  expect(history.state.nextActions.opened).toBeUndefined();
});

it("focuses the nearest action left, or the summary when none are", async () => {
  asOperator();
  const link = (id: number) => `/governance?tab=approvals&review=${id}`;
  for (const [name, items, was, expected, page] of [
    ["the next row takes its position", reviews(1, 2, 3, 4, 5, 6, 8, 9), opened(7, 1), link(8), 2],
    ["the last row was closed", reviews(1, 2, 3, 4, 5, 6, 7), opened(8, 2), link(7), 2],
    ["the page is gone", reviews(1, 2, 3, 4), opened(6, 0), link(4), 1],
    ["nothing is left", [], opened(6, 0), "No actions need your attention right now.", 1],
  ] as const) {
    openHome(place(2, was), [...items]);
    await wait(() => expect(focused(), name).toBe(expected));
    expect(text().includes("Page 2 of 2"), name).toBe(page === 2);
    expect(history.state.sshPosition).toBe(4);
  }
  // A held change that is now paused is still the same change. Request 8 is not.
  openHome(place(1, { href: "/changes/8", index: 0 }), [
    ...reviews(3, 8),
    { id: 8, action: "paused", subject: "change" },
  ]);
  await wait(() => expect(focused()).toBe("/changes/8"));
});

it("hides an action whose deadline passed, and waits for a failed list", async () => {
  asOperator();
  const [first, second] = reviews(6, 7);
  const past = { ...first, expiresAt: new Date(Date.now() - 1000).toISOString() };
  openHome(place(1, opened(6, 0)), [past, second]);
  await wait(() => expect(focused()).toBe("/governance?tab=approvals&review=7"));
  expect(document.querySelectorAll("li")).toHaveLength(1);

  const { server } = openHome(place(2, opened(7, 1)), reviews(1, 2, 3, 4, 5, 6, 7), { items: [], status: 503 });
  await wait(() => expect(text()).toContain("Could not load"));
  expect(document.activeElement).toBe(document.body);
  server.status = 200;
  document.querySelector("button")!.click();
  await wait(() => expect(focused()).toBe("/governance?tab=approvals&review=7"));
});

it("starts on page one for another account, changed access or a damaged entry", async () => {
  for (const [state, as] of [
    [place(2, opened(7, 1)), { id: 2 }],
    [place(2, opened(7, 1)), { role: "admin" }],
    [place(2, opened(7, 1)), { accessRevision: "b" }],
    [place(2, opened(7, 1)), { scoped: true }],
    [place(-1, opened(7, 1)), {}],
    [{ nextActions: "text" }, {}],
  ] as const) {
    asOperator();
    Object.assign(viewer, as);
    const { asked } = openHome(state, reviews(1, 2, 3, 4, 5, 6, 7));
    await wait(() => expect(text()).toContain("Page 1 of 2"));
    expect(asked, JSON.stringify([state, as])).toEqual([1]);
    expect(document.activeElement).toBe(document.body);
    // The earlier account's request does not stay behind in this entry.
    await wait(() => expect(JSON.stringify(history.state)).not.toMatch(/review=7|text/));
  }
  // A damaged row still leaves a usable page.
  asOperator();
  openHome(place(2, { href: 7, index: "x" }), reviews(1, 2, 3, 4, 5, 6, 7));
  await wait(() => expect(text()).toContain("Page 2 of 2"));
  expect(document.activeElement).toBe(document.body);
});

it("does not take focus from someone who moved on, and keeps two visits apart", async () => {
  asOperator();
  openHome(place(2, opened(7, 1)), reviews(1, 2, 3, 4, 5, 6, 7));
  const input = document.body.appendChild(document.createElement("input"));
  input.focus();
  await wait(() => expect(text()).toContain("Page 2 of 2"));
  expect(document.activeElement).toBe(input);
  input.remove();

  // The Dashboard link opens the same address again.
  history.pushState(null, "", "/");
  await wait(() => expect(history.state?.nextActions?.page).toBe(2));
  press("Previous actions");
  await wait(() => expect(history.state.nextActions.page).toBe(1));
  history.back();
  await wait(() => expect(text()).toContain("Page 2 of 2"));
  history.forward();
  await wait(() => expect(text()).toContain("Page 1 of 2"));
  press("Next actions");
  history.pushState({ other: true }, "", "/routers");
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(history.state).toEqual({ other: true });
});
