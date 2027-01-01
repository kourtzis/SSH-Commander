import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "../src/contexts/auth-context";
import AuditPage from "../src/pages/audit";

const wait = (check: () => void) => vi.waitFor(check, { timeout: 3500, interval: 20 });
const button = (name: string) => {
  const node = [...document.querySelectorAll("button")].find(
    (b) => (b.ariaLabel || b.textContent?.trim()) === name,
  );
  if (!node) throw Error("No " + name);
  return node;
};
const page = () => document.body.textContent ?? "";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const at = "2026-12-29T14:31:12.120Z";
const snapshot = { total: 51, asOf: at, cutoff: 88, limit: 5000, revision: "a".repeat(64) };
let root: Root;
let client: QueryClient;
function render(role = "admin") {
  client ??= new QueryClient();
  root ??= createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { role, id: 1 } } as any}>
        <AuditPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}
afterEach(() => {
  root?.unmount();
  client?.clear();
  root = undefined!;
  client = undefined!;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/audit");
});
function mock() {
  const state = {
    count: 51,
    status: 200,
    listError: false,
    preview: async () =>
      json({
        ...snapshot,
        total: state.count,
        revision: state.count > 0 && state.count <= 5000 ? snapshot.revision : null,
      }),
    last: new URLSearchParams(),
    selection: null as any,
    sent: null as any,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, options: RequestInit) => {
      const url = new URL(path, "http://localhost");
      if (url.pathname.endsWith("/actions")) return json(["job.run"]);
      if (url.pathname.endsWith("/resources")) return json(["job"]);
      if (url.pathname.endsWith("/preview")) {
        state.selection = JSON.parse(String(options.body));
        return state.preview();
      }
      if (url.pathname.endsWith("/export")) {
        state.sent = JSON.parse(String(options.body));
        if (state.status !== 200) return json({ error: "raw-private-failure" }, state.status);
        return new Response("\ufeffevent_id,actor\r\n1,Δ\r\n", {
          headers: { "Content-Type": "text/csv; charset=utf-8" },
        });
      }
      state.last = url.searchParams;
      if (state.listError) return json({}, 503);
      return json({
        total: state.count,
        items: [
          { id: 20, userId: 7, username: "Team", action: "job.run", createdAt: at, ip: "private-list-only" },
        ],
      });
    }),
  );
  return state;
}
it("pins the visible pages and downloads only the server CSV with the same UTC filters", async () => {
  const state = mock();
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const create = (URL.createObjectURL = vi.fn((_file: Blob | MediaSource) => "blob:csv"));
  URL.revokeObjectURL = vi.fn();
  window.history.replaceState({}, "", "/audit?q=Change%20%231");
  render();
  await wait(() => expect(page()).toContain("Actor #7"));
  expect(button("Preview CSV").disabled).toBe(true);
  expect(button("Download CSV").disabled).toBe(true);
  expect(document.querySelectorAll("label input,label select")).toHaveLength(6);
  const actor = document.querySelector<HTMLInputElement>("input[inputmode=numeric]")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(actor, "7");
  actor.dispatchEvent(new Event("input", { bubbles: true }));
  for (const select of document.querySelectorAll("select")) {
    select.selectedIndex = 1;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }
  button("Last 24h").click();
  await wait(() => expect(button("Preview CSV").disabled).toBe(false));
  button("Preview CSV").click();
  await wait(() => expect(page()).toContain("51 events as of 2026-12-29 14:31:12 UTC"));
  await wait(() => expect(state.last.get("cutoff")).toBe("88"));
  expect(state.selection).toMatchObject({
    q: "Change #1",
    userId: 7,
    action: "job.run",
    resourceType: "job",
  });
  expect(state.selection.from).toMatch(/:00Z$/);
  expect(state.selection.to).toMatch(/:59\.999999Z$/);
  for (const [key, value] of Object.entries(state.selection)) expect(state.last.get(key)).toBe(String(value));
  // The request is sent before its rows, and this button, are on the page.
  await wait(() => expect(button("Next audit page").disabled).toBe(false));
  button("Next audit page").click();
  await wait(() => expect(state.last.get("offset")).toBe("50"));
  expect(state.last.get("cutoff")).toBe("88");
  button("Download CSV").click();
  await wait(() => expect(page()).toContain("Download requested"));
  expect(state.sent).toEqual({ filters: state.selection, cutoff: 88, asOf: at, revision: snapshot.revision });
  expect(click).toHaveBeenCalledTimes(1);
  const file = vi.mocked(create).mock.calls[0][0] as Blob;
  const text = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
  expect(text).toBe("event_id,actor\r\n1,Δ\r\n");
  button("Reset").click();
  await wait(() => expect(button("Download CSV").disabled).toBe(true));
  await wait(() => expect(state.last.has("cutoff")).toBe(false));
  expect(state.last.get("offset")).toBe("0");
});
it("distinguishes empty, oversized, rejected and failed replies and drops an outdated preview", async () => {
  const state = mock();
  state.listError = true;
  render();
  await wait(() => expect(page()).toContain("Could not load"));
  state.listError = false;
  button("Retry list").click();
  await wait(() => expect(page()).toContain("Actor #7"));
  button("Last 7 days").click();
  await wait(() => expect(button("Preview CSV").disabled).toBe(false));
  state.count = 0;
  button("Preview CSV").click();
  await wait(() => expect(page()).toContain("No events matched"));
  expect(button("Download CSV").disabled).toBe(true);
  state.count = 5001;
  button("Refresh preview").click();
  await wait(() => expect(page()).toContain("exceed the limit"));
  expect(button("Download CSV").disabled).toBe(true);
  state.count = 51;
  for (const [status, notice] of [
    [409, "selection changed"],
    [403, "Administrator access"],
    [429, "Wait a minute"],
    [503, "not be confirmed"],
  ] as const) {
    state.status = status;
    button(page().includes("Refresh preview") ? "Refresh preview" : "Preview CSV").click();
    await wait(() => expect(button("Download CSV").disabled).toBe(false));
    button("Download CSV").click();
    await wait(() => expect(page()).toContain(notice));
    expect(page()).not.toContain("raw-private-failure");
    expect(button("Download CSV").disabled).toBe(true);
  }
  let release!: (response: Response) => void;
  state.preview = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  button("Preview CSV").click();
  await wait(() => expect(page()).toContain("Counting matching events"));
  button("Reset").click();
  release(json(snapshot));
  await wait(() => expect(button("Preview CSV").disabled).toBe(true));
  expect(button("Download CSV").disabled).toBe(true);
});
it("never requests audit information for an operator", async () => {
  mock();
  render("operator");
  await wait(() => expect(page()).toContain("Access Denied"));
  expect(fetch).not.toHaveBeenCalled();
});
