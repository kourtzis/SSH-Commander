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
