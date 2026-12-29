import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "@/contexts/auth-context";
import Operations from "@/pages/operations";

let root: Root;
let client: QueryClient;
afterEach(() => {
  root?.unmount();
  client?.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const wait = (cb: () => void) => vi.waitFor(cb, { interval: 25, timeout: 3500 });
const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim().startsWith(name) || b.getAttribute("aria-label") === name,
  )!;
const text = () => document.body.textContent ?? "";

for (const width of [390, 768, 1280])
  it(`${width}px: whole queue reason, paging, stale refresh, clear and revoked access`, async () => {
    vi.stubGlobal("innerWidth", width);
    const requests: URLSearchParams[] = [];
    const writes: string[] = [];
    let error = 0,
      old = false,
      resolved = false,
      available = true;
    vi.stubGlobal("fetch", async (path: string, opts?: RequestInit) => {
      const url = new URL(path, location.origin);
      if (url.pathname !== "/api/operations" || (opts?.method ?? "GET") !== "GET") {
        writes.push(url.pathname);
        throw Error("Unexpected action");
      }
      const params = url.searchParams;
      requests.push(params);
      if (error) return Response.json({ error: "private-failure" }, { status: error });
      const selected = params.get("reason") === "group:7",
        second = params.get("page") === "2";
      const gone = selected && resolved;
      const at = new Date().toISOString();
      return Response.json({
        status: {
          worker: "Healthy",
          scheduler: "Healthy",
          database: "Connected",
          generatedAt: at,
          counts: { active: 3, queued: 28 },
          freeMiB: 123,
          databaseMiB: 7,
        },
        limits: { global: 12, paused: false, groups: [{ id: 7, limit: 2 }] },
        groups: [{ id: 7, name: "North" }],
        retentionPolicy: {},
        observation: available
          ? {
              waiting: resolved ? 0 : 28,
              used: 3,
              observedAt: old ? new Date(Date.now() - 30000).toISOString() : at,
              staleReservations: 1,
              membershipUnknown: true,
              reasons: resolved
                ? []
                : [
                    {
                      key: "group:7",
                      label: "Group #7 limit",
                      count: 27,
                      oldestSeconds: 5400,
                      used: 2,
                      limit: 2,
                      resource: "North",
                    },
                    { key: "unknown", label: "Observation unavailable", count: 1, oldestSeconds: null },
                  ],
            }
          : undefined,
        page: gone ? 1 : second ? 2 : 1,
        items: gone
          ? []
          : [
              {
                id: 5,
                kind: "job",
                runKey: "50",
                device: selected ? (second ? "Last device" : "First device") : "Unrelated device",
                state: "queued",
                blocker: selected ? "Group #7 limit · North" : "Observation unavailable",
                updatedAt: at,
                note: "Old queue note",
              },
            ],
        more: !second && !gone,
      });
    });
    client = new QueryClient({ defaultOptions: { queries: { staleTime: 30000 } } });
    root = createRoot(document.body.appendChild(document.createElement("main")));
    root.render(
      <QueryClientProvider client={client}>
        <AuthContext.Provider
          value={{
            user: { id: 7, username: "fixture", role: "admin", createdAt: "2026-01-01" },
            login: vi.fn(),
            logout: vi.fn(),
            isLoading: false,
            isLoggingIn: false,
          }}
        >
          <Operations />
        </AuthContext.Provider>
      </QueryClientProvider>,
    );
    await wait(() => expect(text()).toContain("Unrelated device"));
    expect(text()).toContain("3 / 12 fleet slots");
    expect(text()).toContain("Oldest 1h 30m");
    expect(text()).toContain("2 / 2 in use");
    expect(text()).toContain("Oldest unknown");
    expect(text()).toContain("stale or missing heartbeats");
    expect(text()).toContain("Group membership unavailable");
    expect(text()).not.toContain("Old queue note");
    button("Next").click();
    await wait(() => expect(text()).toContain("Page 2"));
    const reason = button("Group #7 limit");
    reason.focus();
    expect(document.activeElement).toBe(reason);
    reason.click();
    await wait(() => expect(text()).toContain("First device"));
    expect(text()).toContain("Review the cap in Limits");
    expect(requests.at(-1)?.get("page")).toBe("1");
    expect(requests.at(-1)?.get("reason")).toBe("group:7");
    expect(button("Group #7 limit").getAttribute("aria-pressed")).toBe("true");
    button("Next").click();
    await wait(() => expect(text()).toContain("Last device"));
    expect(requests.at(-1)?.get("reason")).toBe("group:7");
    expect(requests.at(-1)?.get("page")).toBe("2");
    expect(button("Next").disabled).toBe(true);
    error = 503;
    button("Refresh queue").click();
    await wait(() => expect(text()).toContain("Stale observation"));
    expect(text()).toContain("Last device");
    expect(text()).not.toContain("private-failure");
    error = 0;
    resolved = true;
    button("Refresh queue").click();
    await wait(() => expect(text()).toContain("No items still match this reason."));
    await wait(() => expect(text()).toContain("Page 1"));
    resolved = false;
    button("Refresh queue").click();
    await wait(() => expect(text()).toContain("First device"));
    button("Next").click();
    await wait(() => expect(text()).toContain("Last device"));
    expect(text()).toContain("Page 2");
    expect(requests.at(-1)?.get("page")).toBe("2");
    button("Clear reason").click();
    await wait(() => expect(text()).toContain("Unrelated device"));
    await wait(() => expect(requests.at(-1)?.has("reason")).toBe(false));
    old = true;
    button("Refresh queue").click();
    await wait(() => expect(text()).toContain("Stale observation"));
    old = false;
    button("Refresh queue").click();
    await wait(() => expect(text()).not.toContain("Stale observation"));
    available = false;
    button("Refresh queue").click();
    await wait(() => expect(text()).toContain("Queue explanations unavailable"));
    error = 403;
    button("Refresh queue").click();
    await wait(() => expect(text()).toContain("Cannot load operations"));
    expect(text()).not.toContain("Unrelated device");
    expect(writes).toEqual([]);
  });
