import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "../src/contexts/auth-context";
import AlertsPage from "../src/pages/alerts";

let root: Root;
let client: QueryClient;
afterEach(() => {
  root?.unmount();
  client?.clear();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
const wait = (check: () => void) => vi.waitFor(check, { timeout: 4000, interval: 20 });
const text = () => document.body.textContent ?? "";
const mixed = {
  source: { kind: "router", id: 12 },
  id: 100,
  ruleId: 12,
  eventType: "device_down",
  createdAt: "2026-12-29T12:00:00Z",
  status: "partial",
  // Deliberately add obsolete fields to check the view never renders them.
  subject: "private-subject",
  error: "private-error",
  message: "private-body",
  ruleName: "private-rule",
  delivery: {
    intended: 3,
    sent: 1,
    partial: 0,
    failed: 1,
    skipped: 1,
    channels: [
      { channelId: 1, type: "email", outcome: "sent" },
      { channelId: 2, type: "webhook", outcome: "failed", reason: "timeout" },
      { channelId: 3, type: "unknown", outcome: "missing" },
    ],
  },
};
function mount(role: string, reply: (p: URLSearchParams) => Response) {
  const requests: URL[] = [];
  vi.stubGlobal("fetch", (path: string) => {
    const url = new URL(path, location.origin);
    requests.push(url);
    return reply(url.searchParams);
  });
  history.replaceState(null, "", "/alerts?tab=history");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root.render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { id: 1, role, accessRevision: 1 } } as any}>
        <AlertsPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return requests;
}
function choose(index: number, value: string) {
  const select = document.querySelectorAll("select")[index];
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}
it("shows a redacted breakdown and applies filters to all pages, not the current page", async () => {
  const requests = mount("admin", (p) => {
    if (p.has("channelType")) return Response.json({ items: [], total: 0 });
    if (p.has("status")) return Response.json({ items: [mixed], total: 1 });
    if (p.get("offset") === "25")
      return Response.json({
        items: [
          {
            id: 1,
            status: "legacy",
            eventType: "job_completed",
            legacyStatus: "sent",
            createdAt: mixed.createdAt,
          },
        ],
        total: 26,
      });
    return Response.json({
      items: [mixed, { ...mixed, id: 101, source: { kind: "router", id: 19 } }],
      total: 26,
    });
  });
  await wait(() => expect(text()).toContain("1 of 3 sent"));
  expect(text()).not.toContain("private-");
  expect(document.querySelector('a[href="/routers/12"]')?.textContent).toBe("Device #12");
  expect(document.querySelector('a[href="/routers/19"]')?.textContent).toBe("Device #19");
  document.querySelector("summary")!.click();
  expect(document.querySelector("details")!.open).toBe(true);
  expect(text()).toContain("Webhook #2");
  expect(text()).toContain("Timed out");
  expect(text()).toContain("Missing");
  document.querySelector<HTMLButtonElement>("button[aria-label='Next page']")!.click();
  await wait(() => expect(text()).toContain("No channel evidence"));
  expect(text()).toContain("Event #1");
  expect(document.querySelector("details")).toBeNull();
  choose(0, "partial");
  await wait(() => expect(text()).toContain("1 of 3 sent"));
  expect(requests.at(-1)?.searchParams.get("offset")).toBe("0");
  choose(1, "telegram");
  await wait(() => expect(text()).toContain("No events match"));
  expect(requests.at(-1)?.searchParams.get("channelType")).toBe("telegram");
  expect(requests.at(-1)?.searchParams.get("status")).toBe("partial");
  expect(requests.every((u) => u.pathname.endsWith("/alert-events"))).toBe(true);
});
it("does not expose diagnostic details or settings to operators, even with an oversized response", async () => {
  const requests = mount("operator", () => Response.json({ items: [mixed], total: 1 }));
  await wait(() => expect(text()).toContain("Partially sent"));
  expect(text()).not.toMatch(/Alert Rules|Channels|private-|Rule #|Webhook|Timed out/);
  expect(document.querySelector("details, select")).toBeNull();
  expect(requests).toHaveLength(1);
});
it("distinguishes a failed read from empty history and retries without sending anything", async () => {
  let retry = false;
  const requests = mount("admin", () =>
    retry
      ? Response.json({ items: [], total: 0 })
      : Response.json({ error: "private-error" }, { status: 503 }),
  );
  await wait(() => expect(text()).toContain("Could not load delivery history"));
  expect(text()).not.toMatch(/private-error|No events/);
  retry = true;
  document.querySelector<HTMLButtonElement>("[role='alert'] button")!.click();
  await wait(() => expect(text()).toContain("No events on this page"));
  expect(requests[0].href).toBe(requests[1].href);
});
