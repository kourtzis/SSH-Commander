import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SchedulerList from "../src/pages/scheduler";

vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ user: { id: 4, role: "operator", accessRevision: 1 } }),
}));
vi.mock("@/components/confirm-dialog", () => ({ useConfirm: () => vi.fn() }));

let root: Root;
let client: QueryClient;
afterEach(() => {
  root?.unmount();
  client?.clear();
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
});
const wait = (cb: () => void) => vi.waitFor(cb, { timeout: 4000, interval: 25 });
const text = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (b) => b.textContent === name || b.getAttribute("aria-label") === name,
  )!;
function date(i: number, value: string) {
  const input = document.querySelectorAll<HTMLInputElement>("input[type=date]")[i];
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

for (const width of [390, 768, 1280])
  it(`${width}px: history is read only, filtered across pages and hidden on access loss`, async () => {
    vi.stubGlobal("innerWidth", width);
    const calls: URL[] = [];
    const writes: string[] = [];
    let denied = false;
    vi.stubGlobal("fetch", async (path: string, opts?: RequestInit) => {
      const url = new URL(path, location.origin);
      if ((opts?.method ?? "GET") !== "GET") writes.push(path);
      if (url.pathname === "/api/schedules")
        return Response.json([
          { id: 13, name: "Inventory", type: "once", enabled: false, jobId: 7, runCount: 1 },
        ]);
      if (url.pathname === "/api/jobs") return Response.json([]);
      expect(url.pathname).toBe("/api/schedules/13/history");
      calls.push(url);
      if (denied) return Response.json({ error: "PRIVATE" }, { status: 403 });
      const p = url.searchParams;
      const page = Number(p.get("page"));
      const filtered = p.has("status");
      const empty = p.has("from");
      const stamp = "2030-11-27T13:42:05.000Z";
      return Response.json({
        page,
        pages: filtered || empty ? 1 : 2,
        total: empty ? 0 : filtered ? 1 : 11,
        pageSize: 10,
        capacity: 500,
        retainedFrom: empty ? null : stamp,
        items: empty
          ? []
          : [
              {
                plannedAt: stamp,
                observedAt: stamp,
                startedAt: null,
                previous: false,
                jobId: filtered || page === 2 ? null : 31,
                reviewId: filtered || page === 2 ? null : 24,
                status: filtered || page === 2 ? "skipped" : "review",
                explanation: filtered || page === 2 ? "No devices matched." : "Another user must approve.",
              },
            ],
      });
    });
    root = createRoot(document.body.appendChild(document.createElement("div")));
    client = new QueryClient({ defaultOptions: { queries: { staleTime: 30000, retry: false } } });
    root.render(
      <QueryClientProvider client={client}>
        <SchedulerList />
      </QueryClientProvider>,
    );
    await wait(() => expect(button("History for Inventory")).toBeTruthy());
    expect(calls).toHaveLength(0);
    const trigger = button("History for Inventory");
    trigger.focus();
    trigger.click();
    await wait(() => expect(text()).toContain("Another user must approve."));
    expect(document.activeElement?.textContent).toBe("Schedule history");
    expect(text()).toContain("Earlier history is unavailable");
    expect(text()).toContain("First task startNot recorded");
    expect(text()).toContain("GMT");
    expect(calls[0].searchParams.get("zone")).toBeTruthy();
    expect(document.querySelector('a[href="/jobs/31"]')).toBeTruthy();
    expect([...document.querySelectorAll("[role=dialog] a")].map((a) => a.getAttribute("href"))).toEqual([
      "/jobs/31",
      "/governance?tab=approvals&review=24",
    ]);
    button("Next").click();
    await wait(() => expect(text()).toContain("Page 2 of 2"));
    expect(text()).toContain("No devices matched.");
    expect(document.querySelector("[role=dialog] a")).toBeNull();
    const select = document.querySelector<HTMLSelectElement>("[role=dialog] select")!;
    select.value = "skipped";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(() => expect(calls.at(-1)?.searchParams.get("status")).toBe("skipped"));
    expect(calls.at(-1)?.searchParams.get("page")).toBe("1");
    date(0, "2026-06-07");
    await wait(() => expect(text()).toContain("No recorded occurrences match"));
    expect(calls.at(-1)?.searchParams.get("from")).toBe("2026-06-07");
    const count = calls.length;
    date(1, "2026-06-01");
    await wait(() => expect(text()).toContain("Choose an end date"));
    expect(calls).toHaveLength(count);
    button("Clear filters").click();
    await wait(() => expect(text()).toContain("Another user must approve."));
    denied = true;
    button("Refresh").click();
    await wait(() => expect(text()).toContain("History unavailable."));
    expect(text()).not.toContain("PRIVATE");
    expect(document.querySelector("[role=dialog] a")).toBeNull();
    denied = false;
    button("Retry").click();
    await wait(() => expect(text()).toContain("Another user must approve."));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await wait(() => expect(document.activeElement).toBe(trigger));
    expect(writes).toEqual([]);
  }, 12000);
