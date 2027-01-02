import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Switch } from "wouter";
import Upgrades from "../src/pages/upgrades";

const session = vi.hoisted(() => ({
  user: { id: 7, role: "admin", accessRevision: 1 } as Record<string, unknown>,
  toast: vi.fn(),
}));
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => ({ user: session.user }) }));
vi.mock("@/components/confirm-dialog", () => ({ useConfirm: () => async () => true }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: session.toast }) }));

const wait = (check: () => void) => vi.waitFor(check, { timeout: 4000, interval: 20 });
const settle = () => new Promise((done) => setTimeout(done, 50));
const text = () => document.body.textContent ?? "";
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const notice = () => [...document.querySelectorAll('[role="alert"]')].map((n) => n.textContent).join(" ");
const find = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => (b.ariaLabel || b.textContent?.trim()) === name,
  );
function button(name: string) {
  const node = find(name);
  if (!node) throw Error(`No ${name}`);
  return node;
}
const start = () => button("Confirm & Start Upgrades");
const toasts = () => session.toast.mock.calls.map(([t]) => t.title);

const unknown = "We can’t tell if this upgrade started";
const refused = "No upgrade was started";
const run = (id: number, totalTasks = 1) => ({
  id,
  name: `Run ${id}`,
  status: "running",
  preBackup: true,
  totalTasks,
  completedTasks: 0,
  failedTasks: 0,
  createdAt: new Date(Date.UTC(2027, 0, 1, 0, id)).toISOString(),
});
const reply = (status: number, body: unknown = { error: "private" }) => Response.json(body, { status });

let root: Root;
let client: QueryClient;
function render() {
  root.render(
    <QueryClientProvider client={client}>
      <Switch>
        <Route path="/upgrades" component={Upgrades} />
        <Route>Another page</Route>
      </Switch>
    </QueryClientProvider>,
  );
}
function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  render();
}
// A reload keeps the address and its history state, but nothing in memory.
function reload() {
  root.unmount();
  client.clear();
  document.body.replaceChildren();
  open();
}
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  session.user = { id: 7, role: "admin", accessRevision: 1 };
  session.toast.mockClear();
  history.replaceState(null, "", "/upgrades");
});
afterEach(() => {
  root.unmount();
  client.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

function serve() {
  const state = {
    routers: [
      { id: 1, name: "East", ipAddress: "192.0.2.1" },
      { id: 2, name: "West", ipAddress: "192.0.2.2" },
    ],
    runs: [] as unknown[],
    listStatus: 200,
    reads: 0,
    // Each request to start an upgrade, and how to answer the next one.
    sent: [] as unknown[],
    next: null as Response | Promise<Response> | "lost" | null,
  };
  vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
    const { pathname } = new URL(path, location.origin);
    const method = options?.method ?? "GET";
    if (method === "POST" && pathname === "/api/upgrades") {
      state.sent.push(JSON.parse(String(options!.body)));
      if (state.next === "lost") throw new TypeError("Failed to fetch");
      return state.next ?? reply(201, run(90));
    }
    if (method !== "GET") throw Error(`Unexpected ${method} ${pathname}`);
    if (pathname === "/api/routers") return Response.json(state.routers);
    if (pathname === "/api/groups") return Response.json([{ id: 5, name: "Branches" }]);
    if (pathname === "/api/upgrades") {
      state.reads++;
      return state.listStatus === 200 ? Response.json(state.runs) : reply(state.listStatus);
    }
    throw Error(`Unexpected ${pathname}`);
  });
  return state;
}
async function plan(...targets: string[]) {
  await wait(() => expect(find("Start Upgrade Run")).toBeTruthy());
  button("Start Upgrade Run").click();
  for (const name of targets) {
    const option = () => [...(dialog()?.querySelectorAll("label") ?? [])].find((l) => l.textContent!.startsWith(name));
    await wait(() => expect(option()).toBeTruthy());
    option()!.querySelector("button")!.click();
  }
  await wait(() => expect(start().disabled).toBe(!targets.length));
}
const body = (routerIds: number[], groupIds: number[] = []) => ({ routerIds, groupIds, preBackup: true });

it("says that nothing was started when a start is refused, and keeps the targets", async () => {
  const state = serve();
  open();
  await wait(() => expect(text()).toContain("No upgrade runs yet."));
  await plan("East", "West");
  // Another administrator deletes one of them while the window is open.
  state.routers = state.routers.slice(1);
  state.next = reply(409);
  start().click();
  await wait(() => expect(notice()).toContain(refused));
  expect(dialog()!.textContent).toContain(
    "At least one of these devices is no longer in inventory. Check your targets, then try again.East, West",
  );
  await wait(() => expect(dialog()!.textContent).toContain("Unavailable device #1"));
  expect(start().disabled).toBe(true);
  button("Remove unavailable devices").click();
  await wait(() => expect(start().disabled).toBe(false));

  for (const [status, reason] of [
    [400, "did not accept the request. Check that your targets include at least one device, then try again."],
    [403, "Your access has changed."],
    [429, "did not accept the request."],
  ] as const) {
    state.next = reply(status);
    start().click();
    await wait(() => expect(notice()).toContain(reason));
    expect(notice()).toContain(refused);
    await wait(() => expect(start().disabled).toBe(false));
  }
  expect(text()).not.toMatch(/private|can’t tell/);
  expect(session.toast).not.toHaveBeenCalled();
  state.next = null;
  state.runs = [run(90)];
  start().click();
  await wait(() => expect(dialog()).toBeNull());
  expect(toasts()).toEqual(["Upgrade run started"]);
  await wait(() => expect(text()).toContain("Run 90"));
  expect(text()).not.toContain(refused);
  const west = body([2]);
  expect(state.sent).toEqual([body([1, 2]), west, west, west, west]);

  // Closing the window settles a refusal.
  await plan("Branches");
  state.next = reply(400);
  start().click();
  await wait(() => expect(notice()).toContain("Branches (group)"));
  button("Cancel").click();
  await wait(() => expect(dialog()).toBeNull());
  expect(text()).not.toContain(refused);
}, 20000);

it("says when a start was not confirmed, points to the runs and approvals, and never sends it again by itself", async () => {
  const state = serve();
  open();
  const unclear = [
    "lost",
    reply(503),
    reply(408),
    new Response("<p>Sign in to this network</p>", { headers: { "Content-Type": "text/html" } }),
    new Response("{", { status: 201, headers: { "Content-Type": "application/json" } }),
    reply(201, { id: 90 }),
    reply(201, run(90, 2)),
    reply(202, { reviewId: null }),
  ] as const;
  for (const [i, answer] of unclear.entries()) {
    await plan("East");
    state.next = answer;
    const reads = state.reads;
    start().click();
    // The window closes, so the button is not there to be pressed again.
    await wait(() => expect(dialog()).toBeNull());
    expect(notice()).toContain(unknown);
    expect(notice()).toMatch(/The request was sent .+, but no confirmation came back\. This page never sends it again by itself\./);
    expect(notice()).toContain(
      "Before you start it again, check Runs for a new run. If upgrades need approval, also check Approvals & compliance for a new request.East",
    );
    expect(document.querySelector('[role="alert"] a')?.getAttribute("href")).toBe("/governance");
    expect(text()).not.toMatch(/private|No upgrade was started/);
    await wait(() => expect(document.activeElement?.getAttribute("role")).toBe("alert"));
    await wait(() => expect(state.reads).toBe(reads + 1));
    expect(state.sent).toHaveLength(i + 1);
    button("Dismiss").click();
    await wait(() => expect(text()).not.toContain(unknown));
    expect(document.activeElement?.textContent).toBe("Runs");
  }

  // A group can add any number of devices, but never none.
  await plan("Branches");
  const name = dialog()!.querySelector<HTMLInputElement>('input[placeholder^="e.g."]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, " Core Q3 ");
  name.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(() => expect(name.value).toBe(" Core Q3 "));
  state.next = reply(201, run(90, 0));
  start().click();
  await wait(() => expect(notice()).toContain(unknown));
  expect(notice()).toContain("“Core Q3”, Branches (group)");
  expect(state.sent.at(-1)).toEqual({ name: "Core Q3", ...body([], [5]) });

  // The run it did create appears in the list after a refresh.
  await wait(() => expect(button("Refresh runs").disabled).toBe(false));
  state.runs = [run(91)];
  button("Refresh runs").click();
  await wait(() => expect(text()).toContain("Run 91"));

  // Trying again shows the warning in the window. Cancel keeps it.
  await plan();
  expect(dialog()!.textContent).toContain(unknown);
  expect(text().split(unknown)).toHaveLength(2);
  button("Cancel").click();
  await wait(() => expect(dialog()).toBeNull());
  expect(notice()).toContain(unknown);

  // It is still there after a visit to another page, but not for another account.
  history.pushState(null, "", "/governance");
  await wait(() => expect(text()).toBe("Another page"));
  history.back();
  await wait(() => expect(notice()).toContain(unknown));
  session.user = { id: 8, role: "admin", accessRevision: 1 };
  render();
  await wait(() => expect(text()).not.toContain(unknown));
  expect(state.sent).toHaveLength(unclear.length + 1);
  expect(session.toast).not.toHaveBeenCalled();

  // An administrator who has left the page is told, but not after signing out.
  for (const signedOut of [false, true]) {
    await wait(() => expect(find("Start Upgrade Run")).toBeTruthy());
    await plan("East");
    let lose = () => {};
    state.next = new Promise((_, reject) => (lose = () => reject(new TypeError("Failed to fetch"))));
    start().click();
    await wait(() => expect(start().disabled).toBe(true));
    button("Cancel").click();
    history.pushState(null, "", "/governance");
    await wait(() => expect(text()).toBe("Another page"));
    if (signedOut) client.clear();
    lose();
    await settle();
    expect(toasts()).toEqual([unknown]);
    history.back();
  }
  expect(state.sent).toHaveLength(unclear.length + 3);
}, 30000);

it("says that an upgrade was submitted when it needs approval", async () => {
  session.user = { ...session.user, reviewUpgrades: true };
  const state = serve();
  open();
  await wait(() => expect(text()).toContain("No upgrade runs yet."));
  button("Start Upgrade Run").click();
  await wait(() => expect(dialog()?.textContent).toContain("An independent administrator must approve"));
  const east = () => [...dialog()!.querySelectorAll("label")].find((l) => l.textContent!.startsWith("East"));
  await wait(() => expect(east()).toBeTruthy());
  east()!.querySelector("button")!.click();
  await wait(() => expect(button("Request approval").disabled).toBe(false));
  state.next = reply(202, { reviewId: 3 });
  button("Request approval").click();
  await wait(() => expect(dialog()).toBeNull());
  expect(toasts()).toEqual(["Submitted for approval. Open Approvals & compliance."]);
  expect(text()).not.toContain(unknown);
  expect(state.sent).toEqual([body([1])]);
});

it("does not open again with the same devices after a request, on a reload or Back", async () => {
  const state = serve();
  for (const next of ["lost", reply(409)] as const) {
    state.sent = [];
    history.pushState({ actorId: 7, deviceTargets: [1] }, "", "/upgrades?run=4");
    open();
    // Before a request, a reload keeps the chosen device.
    await wait(() => expect(start().disabled).toBe(false));
    reload();
    await wait(() => expect(start().disabled).toBe(false));
    expect(dialog()!.textContent).toContain("East · 192.0.2.1");
    state.next = next;
    start().click();
    await wait(() => expect(notice()).toContain(next === "lost" ? unknown : refused));
    expect(location.pathname + location.search).toBe("/upgrades?run=4");
    const reads = state.reads;
    reload();
    await wait(() => expect(state.reads).toBeGreaterThan(reads));
    await settle();
    expect(dialog()).toBeNull();

    history.pushState(null, "", "/governance");
    await wait(() => expect(text()).toBe("Another page"));
    history.back();
    await wait(() => expect(find("Start Upgrade Run")).toBeTruthy());
    await settle();
    expect(dialog()).toBeNull();
    expect(state.sent).toEqual([body([1])]);
    root.unmount();
    document.body.replaceChildren();
  }
  open();
});

it("sends one request for a double click, even while the window fades out", async () => {
  // jsdom has no animations. Without one, a closed window is gone at once.
  const styles = window.getComputedStyle;
  vi.stubGlobal("getComputedStyle", (el: HTMLElement, pseudo?: string) =>
    Object.create(styles(el, pseudo), { animationName: { get: () => el.dataset.state } }),
  );
  const state = serve();
  open();
  for (const [i, answer] of [reply(201, run(90)), reply(502)].entries()) {
    await plan("East");
    let respond!: (response: Response) => void;
    state.next = new Promise((done) => (respond = done));
    const confirm = start();
    confirm.click();
    confirm.click();
    await wait(() => expect(confirm.disabled).toBe(true));
    expect(state.sent).toHaveLength(i + 1);
    respond(answer);
    await wait(() => expect(dialog()!.dataset.state).toBe("closed"));
    expect(confirm.isConnected).toBe(true);
    await wait(() => expect(confirm.disabled).toBe(false));
    confirm.click();
    await settle();
    expect(state.sent).toHaveLength(i + 1);
  }
  expect(toasts()).toEqual(["Upgrade run started"]);
  expect(notice()).toContain(unknown);

  // The same goes for Cancel.
  await plan("East");
  const confirm = start();
  button("Cancel").click();
  await wait(() => expect(dialog()!.dataset.state).toBe("closed"));
  confirm.click();
  await settle();
  expect(state.sent).toHaveLength(2);
});

it("leaves a window opened in the meantime alone when an earlier answer arrives", async () => {
  const state = serve();
  open();
  await plan("East");
  let lose = () => {};
  state.next = new Promise((_, reject) => (lose = () => reject(new TypeError("Failed to fetch"))));
  start().click();
  await wait(() => expect(start().disabled).toBe(true));
  button("Cancel").click();
  await wait(() => expect(dialog()).toBeNull());
  button("Start Upgrade Run").click();
  await wait(() => expect(dialog()).toBeTruthy());
  const west = () => [...dialog()!.querySelectorAll("label")].find((l) => l.textContent!.startsWith("West"));
  await wait(() => expect(west()).toBeTruthy());
  west()!.querySelector("button")!.click();
  await wait(() => expect(dialog()!.textContent).toContain("West · 192.0.2.2"));
  // The first request is still out, so a second one has to wait.
  expect(start().disabled).toBe(true);
  lose();
  await wait(() => expect(dialog()!.textContent).toContain(unknown));
  expect(dialog()!.textContent).toContain("West · 192.0.2.2");
  expect(state.sent).toEqual([body([1])]);
});

it("never shows runs that could not be read as no runs", async () => {
  const state = serve();
  state.listStatus = 503;
  open();
  await wait(() => expect(notice()).toContain("Could not load upgrade runs. This doesn't mean there are none."));
  expect(text()).not.toContain("No upgrade runs yet.");
  state.listStatus = 200;
  state.runs = [run(4)];
  button("Retry").click();
  await wait(() => expect(text()).toContain("Run 4"));
  expect(notice()).toBe("");

  // After a lost reply, the check it asks for can fail for the same reason.
  await plan("East");
  state.next = "lost";
  state.listStatus = 503;
  start().click();
  await wait(() => expect(notice()).toContain("Could not refresh this list. A newer run may be missing."));
  expect(notice()).toContain(unknown);
  expect(text()).toContain("Run 4");
});
