import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";

let root: Root;
const wait = (check: () => void) => vi.waitFor(check, { interval: 20, timeout: 6000 });
const dialog = () => document.querySelector('[role="alertdialog"]');
const field = () => document.querySelector<HTMLInputElement>('main input[placeholder^="e.g."]')!;
const device = () => document.querySelector<HTMLInputElement>('main label input[type="checkbox"]')!;
const link = (path: string) => document.querySelector<HTMLAnchorElement>(`nav a[href="${path}"]`)!;
function button(label: string) {
  const found = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  if (!found) throw Error(`Button missing: ${label}`);
  return found;
}
function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function warnsOnReload() {
  return !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}
const close = async (label = "Stay") => {
  await wait(() => expect(dialog()?.textContent).toContain("Discard"));
  button(label).click();
  await wait(() => expect(dialog()).toBeNull());
};
const keyboard = (key: string, ctrlKey = false) =>
  document.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true }));

afterEach(() => {
  root?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Mount the real routes with isolated data. Never contact inventory, job or authentication services.
async function mount(path = "/jobs/new", state: unknown = null, scoped = false) {
  vi.resetModules();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("innerWidth", 1280);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "EventSource",
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  const user = {
    id: 1,
    username: "operator",
    role: "operator",
    scoped,
    scopeOps: ["run", "view"],
    createdAt: "2026-12-01T12:00:00Z",
  };
  const source = {
    name: "Example",
    id: 7,
    scriptCode: "sample {{LABEL}}",
    status: "scheduled",
    createdAt: user.createdAt,
    targetRouterIds: [1],
    targetGroupIds: [],
    excelData: [{ ROUTER_NAME: "East", LABEL: "private-sheet-value" }],
    autoConfirm: false,
    timeoutSeconds: 120,
    retryCount: 2,
    retryBackoffSeconds: 6,
    tasks: [],
  };
  const data: Record<string, unknown> = {
    "/api/auth/me": user,
    "/api/sidebar-pins": { viewerId: 1, pins: [] },
    "/api/routers": [{ id: 1, name: "East", ipAddress: "192.0.2.1", operations: ["view", "run"] }],
    "/api/jobs/7": source,
    "/api/jobs/resolve-count": { count: 1 },
    "/api/routers/check-reachability": {},
    "/api/fleet/inbox": { items: [], unread: 0 },
  };
  const writes: string[] = [];
  const requests = { writes, reject: false };
  vi.stubGlobal("fetch", async (raw: string, options?: RequestInit) => {
    const key = new URL(raw, location.origin).pathname;
    if (key === "/api/auth/me" && !data[key]) return Response.json({ error: "Signed out" }, { status: 401 });
    if (
      options?.method !== "GET" &&
      ["/api/jobs", "/api/jobs/7", "/api/auth/logout", "/api/jobs/dry-run"].includes(key)
    ) {
      writes.push(`${options?.method} ${key}`);
      if (requests.reject) return Response.json({ error: "Not saved" }, { status: 400 });
      if (key === "/api/auth/logout") data["/api/auth/me"] = null;
      if (key === "/api/jobs/dry-run") return Response.json([]);
      return Response.json(source);
    }
    return Response.json(data[key] ?? []);
  });
  history.replaceState(null, "", "/jobs");
  history.pushState(state, "", path);
  const { default: App } = await import("../src/App");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<App />);
  await wait(() => expect(device()).toBeTruthy());
  return requests;
}

it("Back and Stay keep focus, script, spreadsheet, order and URL; Discard traverses once", async () => {
  const { writes } = await mount("/jobs/new?copyFrom=7");
  expect(field().value).toBe("Example (copy)");
  expect(device().checked).toBe(true);
  expect(warnsOnReload()).toBe(false);
  type(document.querySelector<HTMLInputElement>('input[placeholder="Search devices..."]')!, "East");
  document.querySelector<HTMLButtonElement>('button[title="Expand"]')!.click();
  await wait(() => expect(document.querySelector("main textarea")).toBeTruthy());
  expect(warnsOnReload()).toBe(false);
  const script = document.querySelector<HTMLTextAreaElement>("main textarea")!;
  type(script, "private-draft {{LABEL}}");
  script.focus();
  script.setSelectionRange(1, 6);
  await wait(() => expect(warnsOnReload()).toBe(true));
  const before = history.length;
  history.back();
  await wait(() => expect(document.activeElement).toBe(button("Stay")));
  expect(location.search).toBe("?copyFrom=7");
  expect(dialog()?.textContent).not.toContain("private-");
  await close();
  await wait(() => expect(document.activeElement).toBe(script));
  expect(script.selectionStart).toBe(1);
  expect(script.selectionEnd).toBe(6);
  expect(script.value).toBe("private-draft {{LABEL}}");
  expect(document.querySelector("main table")?.textContent).toContain("private-sheet-value");
  expect(button("Plan rollout").disabled).toBe(true);
  expect(device().checked).toBe(true);
  expect(history.length).toBe(before);
  history.back();
  await close("Discard");
  await wait(() => expect(location.pathname).toBe("/jobs"));
  await wait(() => expect(field()).toBeNull());
  expect(warnsOnReload()).toBe(false);
  expect(writes).toEqual([]);
  expect(history.length).toBe(before);
  history.forward();
  await wait(() => expect(field()?.value).toBe("Example (copy)"));
  expect(warnsOnReload()).toBe(false);
  for (const storage of [history.state, sessionStorage, localStorage])
    expect(JSON.stringify(storage)).not.toContain("private-");
}, 30000);

it("protects preselected targets, validates before a save, and leaves after one confirmed switch", async () => {
  const { writes } = await mount("/jobs/new", { actorId: 1, deviceTargets: [1] });
  expect(device().checked).toBe(true);
  expect(warnsOnReload()).toBe(false);
  device().click();
  await wait(() => expect(warnsOnReload()).toBe(true));
  device().click();
  await wait(() => expect(warnsOnReload()).toBe(false));
  type(field(), "Unfinished");
  await wait(() => expect(warnsOnReload()).toBe(true));
  button("Save & Run").click();
  link("/jobs").focus();
  link("/jobs").click();
  link("/routers").click();
  await wait(() => expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1));
  keyboard("Escape");
  await wait(() => expect(document.activeElement).toBe(link("/jobs")));
  expect(field().value).toBe("Unfinished");
  expect(history.state.deviceTargets).toEqual([1]);
  keyboard("k", true);
  await wait(() => expect(document.querySelector('[cmdk-item][data-value="Batch Jobs"]')).toBeTruthy());
  document.querySelector<HTMLElement>('[cmdk-item][data-value="Batch Jobs"]')!.click();
  await close("Discard");
  await wait(() => expect(location.pathname).toBe("/jobs"));
  expect(writes).toEqual([]);
  expect(warnsOnReload()).toBe(false);
}, 30000);

it("keeps the warning on failed scheduled edits and clears it on a successful retry", async () => {
  const request = await mount("/jobs/new?edit=7");
  expect(warnsOnReload()).toBe(false);
  button("Clear Data").click();
  await wait(() => expect(warnsOnReload()).toBe(true));
  request.reject = true;
  button("Save Changes").click();
  await wait(() => expect(document.body.textContent).toContain("Failed to update job"));
  link("/jobs").click();
  await close();
  expect(field().value).toBe("Example");
  expect(document.querySelector("main table")).toBeNull();
  request.reject = false;
  const submit = button("Save Changes");
  submit.click();
  submit.click();
  await wait(() => expect(location.pathname).toBe("/jobs/7"));
  expect(warnsOnReload()).toBe(false);
  expect(dialog()).toBeNull();
  expect(request.writes).toEqual(["PUT /api/jobs/7", "PUT /api/jobs/7"]);
}, 30000);

it("keeps the original draft after a preview and transfers only in memory to Plan rollout", async () => {
  const { writes } = await mount();
  type(field(), "Rollout draft");
  button("Add Code Block").click();
  device().click();
  await wait(() => expect(document.querySelector("textarea")).toBeTruthy());
  type(document.querySelector("textarea")!, "private-template {{LABEL}}");
  await wait(() => expect(button("Preview").disabled).toBe(false));
  button("Preview").click();
  await wait(() => expect(document.body.textContent).toContain("No devices resolved"));
  keyboard("Escape");
  await wait(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(warnsOnReload()).toBe(true);
  button("Plan rollout").click();
  await wait(() => expect(document.querySelector("main")?.textContent).toContain("Template name"));
  expect(location.pathname).toBe("/jobs/templates");
  expect(document.querySelector<HTMLInputElement>("main input")?.value).toBe("Rollout draft");
  expect(document.querySelector("main")?.textContent).toContain("LABEL");
  expect(warnsOnReload()).toBe(false);
  expect(writes).toEqual(["POST /api/jobs/dry-run"]);
  expect(dialog()).toBeNull();
  for (const storage of [history.state, sessionStorage, localStorage])
    expect(JSON.stringify(storage)).not.toMatch(/private-template|Rollout draft/);
  history.back();
  await wait(() => expect(field()?.value).toBe(""));
  history.forward();
  await wait(() => expect(document.querySelector("main")?.textContent).toContain("New template"));
  expect(document.querySelector("main")?.textContent).not.toContain("Template name");
}, 30000);

it("warns scoped operators before signing out and never submits a job on discard", async () => {
  const { writes } = await mount("/jobs/new?device=1", null, true);
  expect(device().checked).toBe(true);
  expect(warnsOnReload()).toBe(false);
  type(document.querySelector("textarea")!, "private-commands");
  await wait(() => expect(warnsOnReload()).toBe(true));
  button("Sign Out").click();
  await close();
  expect(document.querySelector("textarea")?.value).toBe("private-commands");
  expect(writes).toEqual([]);
  button("Sign Out").click();
  await close("Discard and sign out");
  await wait(() => expect(location.pathname).toBe("/login"));
  expect(writes).toEqual(["POST /api/auth/logout"]);
  expect(warnsOnReload()).toBe(false);
}, 30000);

it("saves a new job once and hands off to scheduling without prompting", async () => {
  const { writes } = await mount("/jobs/new?copyFrom=7");
  const timeout = document.querySelector<HTMLInputElement>('main input[type="number"]')!;
  type(timeout, "60");
  await wait(() => expect(warnsOnReload()).toBe(true));
  type(timeout, "120");
  await wait(() => expect(warnsOnReload()).toBe(false));
  type(field(), "Updated schedule");
  await wait(() => expect(warnsOnReload()).toBe(true));
  const submit = button("Save & Schedule");
  submit.click();
  submit.click();
  await wait(() => expect(location.pathname + location.search).toBe("/scheduler/new?jobId=7"));
  expect(warnsOnReload()).toBe(false);
  expect(writes).toEqual(["POST /api/jobs"]);
  expect(dialog()).toBeNull();
}, 30000);

it("preserves edits when sign-out fails and only changes job sources after discard", async () => {
  const request = await mount();
  type(field(), "Editing job");
  await wait(() => expect(warnsOnReload()).toBe(true));
  request.reject = true;
  button("Sign Out").click();
  await close("Discard and sign out");
  await wait(() => expect(document.body.textContent).toContain("Could not sign out"));
  expect(field().value).toBe("Editing job");
  expect(warnsOnReload()).toBe(true);
  request.reject = false;
  history.pushState(null, "", "/jobs/new?copyFrom=7");
  await close("Discard");
  await wait(() => expect(field().value).toBe("Example (copy)"));
  expect(warnsOnReload()).toBe(false);
  expect(request.writes).toEqual(["POST /api/auth/logout"]);
}, 30000);
