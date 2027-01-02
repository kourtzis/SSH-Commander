import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Backups from "../src/pages/backups";

const session = vi.hoisted(() => ({
  user: { id: 7, role: "admin", accessRevision: 1 } as Record<string, unknown>,
  confirm: vi.fn(async (_: { description: string }) => true),
  toast: vi.fn(),
}));
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => ({ user: session.user }) }));
vi.mock("@/components/confirm-dialog", () => ({ useConfirm: () => session.confirm }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: session.toast }) }));

const wait = (check: () => void) => vi.waitFor(check, { timeout: 4000, interval: 20 });
const text = () => document.body.textContent ?? "";
const find = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => (b.ariaLabel || b.textContent?.trim()) === name,
  );
function button(name: string) {
  const node = find(name);
  if (!node) throw Error(`No ${name}`);
  return node;
}
const box = (id: number) =>
  document.querySelector<HTMLButtonElement>(`[role="checkbox"][aria-label*="(#${id})"]`);
const rows = () => [...document.querySelectorAll("tbody tr")].length;
const here = () => location.pathname + location.search;
const search = () => document.querySelector<HTMLInputElement>('input[aria-label^="Search by device name"]')!;
function type(value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search(), value);
  search().dispatchEvent(new Event("input", { bubbles: true }));
}

let root: Root;
let client: QueryClient;
function render() {
  root.render(
    <QueryClientProvider client={client}>
      <Backups />
    </QueryClientProvider>,
  );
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
  HTMLElement.prototype.scrollIntoView = vi.fn();
  session.user = { id: 7, role: "admin", accessRevision: 1 };
  session.confirm.mockClear();
  session.toast.mockClear();
  client = new QueryClient();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  root.unmount();
  client.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

// Record 130 is the newest. Every tenth one is a failed attempt.
function serve(size = 130) {
  const state = {
    records: Array.from({ length: size }, (_, i) => size - i).map((id) => ({
      id,
      routerId: id % 2 ? 1 : 2,
      routerName: id % 2 ? "East" : "West",
      routerIp: "192.0.2.1",
      kind: id % 5 ? "scheduled" : "manual",
      status: id % 10 ? "success" : "failed",
      sizeBytes: 2048,
      contentHash: "x",
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, id)).toISOString(),
    })),
    status: { list: 200, one: 200, diff: 200 },
    gate: undefined as Promise<void> | undefined,
    asked: [] as string[],
    writes: [] as string[],
    routers: [{ id: 1, name: "East", ipAddress: "192.0.2.1" }, { id: 2, name: "West", ipAddress: "192.0.2.2" }],
    // Each request to start backups, and how to answer the next one.
    runs: [] as unknown[],
    run: null as Response | Promise<Response> | "lost" | null,
    // The queue as the server would list it, or any other answer to that read.
    queue: [] as { id: number; name: string; openBackup: string; groupIds: number[] }[],
    queueReply: null as (() => Response | Promise<Response>) | null,
    queueReads: 0,
  };
  vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
    const url = new URL(path, location.origin);
    const method = options?.method ?? "GET";
    const id = Number(url.pathname.split("/").at(-1));
    if (method === "POST" && url.pathname === "/api/backups/run") {
      state.runs.push(JSON.parse(String(options!.body)));
      if (state.run === "lost") throw new TypeError("Failed to fetch");
      return state.run ?? Response.json({ message: "private", targeted: 1 }, { status: 202 });
    }
    if (method !== "GET") {
      state.writes.push(`${method} ${url.pathname}`);
      const known = state.records.some((r) => r.id === id);
      state.records = state.records.filter((r) => r.id !== id);
      return Response.json({}, { status: known ? 200 : 404 });
    }
    if (url.pathname === "/api/routers") return Response.json(state.routers);
    if (url.pathname === "/api/groups") return Response.json([{ id: 5, name: "Branches" }]);
    if (url.pathname === "/api/backups") {
      const p = url.searchParams;
      const q = p.get("q");
      state.asked.push(`${p.get("routerId") ?? "all"} ${p.get("kind") ?? "any"} ${p.get("offset")}${q ? ` ${q}` : ""}`);
      await state.gate;
      if (state.status.list !== 200) return Response.json({ error: "private" }, { status: state.status.list });
      const found = state.records.filter(
        (r) =>
          (!p.has("routerId") || r.routerId === Number(p.get("routerId"))) &&
          (!p.has("kind") || r.kind === p.get("kind")) &&
          (!q || `${r.routerName} ${r.routerIp}`.toLowerCase().includes(q.toLowerCase()) || `#${r.id}` === q),
      );
      const offset = Number(p.get("offset"));
      return Response.json({ total: found.length, items: found.slice(offset, offset + Number(p.get("limit"))) });
    }
    if (url.pathname === "/api/backups/open") {
      state.queueReads++;
      return state.queueReply?.() ?? Response.json({ complete: true, items: state.queue });
    }
    if (url.pathname === "/api/backups/diff") {
      const [from, to] = [url.searchParams.get("fromId"), url.searchParams.get("toId")].map(Number);
      const known = [from, to].every((n) => state.records.some((r) => r.id === n));
      const status = known ? state.status.diff : 404;
      if (status !== 200) return Response.json({ error: "private" }, { status });
      state.asked.push(`diff ${from} to ${to}`);
      return Response.json({ fromId: from, toId: to, addedLines: 4, removedLines: 2, identical: false, diff: "" });
    }
    const record = state.records.find((r) => r.id === id);
    const status = record ? state.status.one : 404;
    return status === 200
      ? Response.json({ ...record, content: `Saved configuration ${id}` })
      : Response.json({ error: "private" }, { status });
  });
  return state;
}

it("reaches every record, keeps filters across pages and returns to the same results from a version", async () => {
  const state = serve();
  history.replaceState(null, "", "/backups");
  render();
  await wait(() => expect(text()).toContain("Loading backup history…"));
  expect(text()).not.toContain("No backups");
  await wait(() => expect(text()).toContain("1–50 of 130 records"));
  expect(button("Previous").disabled).toBe(true);
  button("Next").focus();
  button("Next").click();
  await wait(() => expect(text()).toContain("51–100 of 130 records"));
  expect(document.activeElement?.textContent).toBe("Saved versions and attempts");
  button("Next").click();
  await wait(() => expect(text()).toContain("101–130 of 130 records"));
  expect(rows()).toBe(30);
  expect(button("Next").disabled).toBe(true);
  expect(here()).toBe("/backups?page=3");
  expect(state.asked).toEqual(["all any 0", "all any 50", "all any 100"]);

  // Closing and Back both return to page 3, with focus on the opened version.
  for (const leave of [
    () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    () => history.back(),
  ]) {
    button("Open backup 3 for East").click();
    await wait(() => expect(text()).toContain("Saved configuration 3"));
    expect(here()).toBe("/backups?page=3&backup=3");
    leave();
    await wait(() => expect(here()).toBe("/backups?page=3"));
    await wait(() => expect(document.activeElement).toBe(find("Open backup 3 for East")));
    expect(text()).toContain("101–130 of 130 records");
  }

  // A filter starts at the first page and stays while paging.
  button("Filters").click();
  await wait(() => expect(document.querySelectorAll("select")).toHaveLength(2));
  const choose = (index: number, value: string) => {
    const select = document.querySelectorAll("select")[index];
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };
  choose(0, "1");
  await wait(() => expect(text()).toContain("1–50 of 65 records"));
  button("Next").click();
  await wait(() => expect(text()).toContain("51–65 of 65 records"));
  expect(here()).toBe("/backups?device=1&page=2");
  choose(1, "manual");
  await wait(() => expect(text()).toContain("1–13 of 13 records"));
  expect(state.asked.at(-1)).toBe("1 manual 0");
  expect(find("Next")).toBeUndefined();
  // Clearing two filters at once must not bring one of them back.
  button("Clear").click();
  await wait(() => expect(text()).toContain("1–50 of 130 records"));
  expect(here()).toBe("/backups");
  expect(state.writes).toEqual([]);
});

it("compares versions from different pages, oldest first, and drops one that was deleted", async () => {
  const state = serve();
  history.replaceState(null, "", "/backups?page=3");
  render();
  await wait(() => expect(box(3)).toBeTruthy());
  expect(box(10)!.disabled).toBe(true);
  // The older one is picked first. The comparison still runs from old to new.
  box(3)!.click();
  await wait(() => expect(text()).toContain("1 version selected. Choose another to compare."));
  expect(find("Compare Selected")).toBeUndefined();
  button("Previous").click();
  await wait(() => expect(box(77)).toBeTruthy());
  expect(text()).toContain("(#3)");
  box(77)!.click();
  await wait(() => expect(text()).toContain("2 versions selected"));
  expect(box(76)!.disabled).toBe(true);
  expect(box(77)!.disabled).toBe(false);
  button("Compare Selected").click();
  await wait(() => expect(text()).toContain("+4 additions"));
  expect(state.asked.at(-1)).toBe("diff 3 to 77");
  expect(text()).toMatch(/From East,[^#]+\(#3\) to East,[^#]+\(#77\)/);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await wait(() => expect(document.activeElement).toBe(find("Compare Selected")));

  // Someone else deletes one of them, on a page that is not on screen.
  state.records = state.records.filter((r) => r.id !== 3);
  button("Compare Selected").click();
  await wait(() => expect(text()).toContain("One of these versions no longer exists"));
  expect(text()).not.toContain("additions");
  button("Clear selection").click();
  await wait(() => expect(text()).not.toContain("versions selected"));

  // Deleting a selected version here removes it from the comparison too.
  await wait(() => expect(box(77)).toBeTruthy());
  box(77)!.click();
  await wait(() => expect(text()).toContain("1 version selected"));
  button("Delete backup 77 for East").click();
  await wait(() => expect(text()).not.toContain("version selected"));
  await wait(() => expect(text()).toContain("51–100 of 128 records"));
  expect(session.confirm.mock.calls[0][0].description).toMatch(/^East,.+\(#77\) will be deleted/);
  expect(state.writes).toEqual(["DELETE /api/backups/77"]);
  expect(document.activeElement?.textContent).toBe("Saved versions and attempts");
});

it("moves to the last remaining page when the current one is deleted, and never calls that empty", async () => {
  const state = serve(51);
  history.replaceState(null, "", "/backups?page=2");
  render();
  await wait(() => expect(text()).toContain("51–51 of 51 records"));
  const seen: string[] = [];
  const watcher = new MutationObserver(() => seen.push(text()));
  watcher.observe(document.body, { childList: true, subtree: true, characterData: true });
  // Already gone by the time it is confirmed: the same outcome, not an error.
  session.confirm.mockImplementationOnce(async () => {
    state.records = state.records.filter((r) => r.id !== 1);
    return true;
  });
  button("Delete backup 1 for East").click();
  await wait(() => expect(text()).toContain("1–50 of 50 records"));
  watcher.disconnect();
  expect(session.toast.mock.calls[0][0].title).toBe("Backup already deleted");
  expect(seen.join()).not.toMatch(/No backups|of 0 /);
  expect(here()).toBe("/backups");
  expect(find("Next")).toBeUndefined();
  // A page far past the end, from an old link, lands on the last real one.
  history.pushState(null, "", "/backups?device=1&page=9999");
  await wait(() => expect(here()).toBe("/backups?device=1"));
  await wait(() => expect(text()).toContain("1–25 of 25 records"));
});

it("tells loading, empty, missing, refused and failed apart", async () => {
  const state = serve();
  state.status.list = 503;
  history.replaceState(null, "", "/backups?device=1&backup=999");
  render();
  await wait(() => expect(text()).toContain("This backup no longer exists."));
  expect(text()).toContain("Could not load backup history. This doesn't mean it is empty.");
  expect(text()).not.toMatch(/No backups|private/);
  // Opened from a link, so closing shows the list instead of leaving the page.
  const entries = history.length;
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await wait(() => expect(here()).toBe("/backups?device=1"));
  expect(history.length).toBe(entries);
  state.status.list = 200;
  button("Retry").click();
  await wait(() => expect(text()).toContain("1–50 of 65 records"));

  for (const [status, message] of [
    [403, "You no longer have access to this backup."],
    [503, "Could not load this backup. It may still exist."],
  ] as const) {
    state.status.one = status;
    button("Open backup 129 for East").click();
    await wait(() => expect(text()).toContain(message));
    expect(text()).not.toMatch(/Saved configuration|no longer exists|private/);
    history.back();
    await wait(() => expect(here()).toBe("/backups?device=1"));
    await wait(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  }

  // Losing access while reading removes the rows already on screen.
  state.status.list = 403;
  button("Next").click();
  await wait(() => expect(text()).toContain("You no longer have access to backup history."));
  expect(rows()).toBe(0);
  expect(text()).not.toMatch(/No backups|of 65|Retry/);
  state.status.list = 200;
  history.pushState(null, "", "/backups?device=88");
  await wait(() => expect(text()).toContain("No backups match these filters."));
  button("Filters1").click();
  await wait(() => expect(document.querySelector("select")?.value).toBe("88"));
  expect(document.querySelector("select")?.selectedOptions[0].textContent).toBe("Device #88");

  // Another account never inherits a selection, and a scoped one reads nothing.
  history.pushState(null, "", "/backups");
  await wait(() => expect(box(129)).toBeTruthy());
  box(129)!.click();
  await wait(() => expect(text()).toContain("1 version selected"));
  session.user = { id: 8, role: "operator", accessRevision: 1 };
  render();
  await wait(() => expect(find("Delete backup 129 for East")).toBeUndefined());
  await wait(() => expect(box(129)).toBeTruthy());
  expect(text()).not.toContain("version selected");
  const reads = state.asked.length;
  session.user = { id: 9, role: "operator", accessRevision: 1, scoped: true };
  render();
  await wait(() => expect(text()).toBe("Backup history unavailable."));
  expect(state.asked).toHaveLength(reads);
  expect(state.writes).toEqual([]);
});

it("searches the whole history, keeps the search while paging and opening a version, and can clear it", async () => {
  const state = serve();
  // Removed from the inventory, on the last page, and easy to decode wrongly.
  Object.assign(state.records.find((r) => r.id === 3)!, { routerId: 99, routerName: "Depot 50%2B & #1" });
  history.replaceState(null, "", "/backups?page=2");
  render();
  await wait(() => expect(text()).toContain("51–100 of 130 records"));
  expect(text()).not.toContain("Depot");
  expect(search().maxLength).toBe(100);
  const entries = history.length;
  type("   ");
  await new Promise((done) => setTimeout(done, 300));
  expect(here()).toBe("/backups?page=2");
  expect(history.length).toBe(entries);
  type("depot 50%2B & #1");
  await wait(() => expect(text()).toContain("1–1 of 1 record"));
  expect(state.asked).toEqual(["all any 50", "all any 0 depot 50%2B & #1"]);
  expect(new URLSearchParams(location.search).get("q")).toBe("depot 50%2B & #1");
  expect(search().value).toBe("depot 50%2B & #1");
  expect(text()).toContain("192.0.2.1#3");
  const found = here();
  button("Open backup 3 for Depot 50%2B & #1").click();
  await wait(() => expect(text()).toContain("Saved configuration 3"));
  expect(here()).toBe(`${found}&backup=3`);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await wait(() => expect(here()).toBe(found));
  await wait(() => expect(text()).toContain("1–1 of 1 record"));
  expect(search().value).toBe("depot 50%2B & #1");

  // Refining replaces the search. Back leaves it, for the page it started from.
  type("east");
  await wait(() => expect(text()).toContain("1–50 of 64 records"));
  button("Next").click();
  await wait(() => expect(text()).toContain("51–64 of 64 records"));
  expect(here()).toBe("/backups?q=east&page=2");
  type("east ");
  await wait(() => expect(here()).toBe("/backups?q=east+&page=2"));
  expect(search().value).toBe("east ");
  expect(text()).toContain("51–64 of 64 records");
  type("#130");
  await wait(() => expect(text()).toContain("1–1 of 1 record"));
  history.back();
  await wait(() => expect(text()).toContain("1–50 of 64 records"));
  expect(search().value).toBe("east");
  history.back();
  await wait(() => expect(text()).toContain("51–100 of 130 records"));
  expect(search().value).toBe("");

  // It combines with a filter, and clearing it leaves that filter alone.
  history.pushState(null, "", "/backups?kind=manual&page=2&q=west");
  await wait(() => expect(text()).toContain("1–13 of 13 records"));
  expect(state.asked.at(-1)).toBe("all manual 0 west");
  type("depot");
  await wait(() => expect(text()).toContain("No backups match “depot” with these filters."));
  expect(document.querySelector('[role="status"]')?.textContent).toBe("No matching records");
  [...document.querySelectorAll("button")].find((b) => b.textContent === "Clear search")!.click();
  await wait(() => expect(text()).toContain("1–26 of 26 records"));
  expect(here()).toBe("/backups?kind=manual");
  expect(document.activeElement?.textContent).toBe("Saved versions and attempts");

  // Clearing also drops what was typed a moment earlier.
  type("west");
  await wait(() => expect(text()).toContain("1–13 of 13 records"));
  type("west 9");
  await wait(() => expect(search().value).toBe("west 9"));
  button("Clear search").click();
  await wait(() => expect(text()).toContain("1–26 of 26 records"));
  await new Promise((done) => setTimeout(done, 300));
  expect(here()).toBe("/backups?kind=manual");
  expect(document.activeElement).toBe(search());
  expect(find("Clear search")).toBeUndefined();
  expect(state.asked.join()).not.toContain("west 9");
  expect(state.writes).toEqual([]);
});

it("never shows a pending, failed or refused search as no matches, or its earlier rows", async () => {
  const state = serve();
  history.replaceState(null, "", "/backups");
  render();
  await wait(() => expect(rows()).toBe(50));
  let open = () => {};
  state.gate = new Promise((done) => (open = done));
  type("nowhere");
  await wait(() => expect(text()).toContain("Searching backup history…"));
  expect(rows()).toBe(0);
  expect(text()).not.toContain("No backups");
  open();
  await wait(() => expect(text()).toContain("No backups match “nowhere”."));
  state.gate = undefined;
  state.status.list = 503;
  type("east");
  await wait(() => expect(text()).toContain("Could not load backup history. This doesn't mean it is empty."));
  expect(text()).not.toMatch(/No backups|No matching/);
  state.status.list = 200;
  button("Retry").click();
  await wait(() => expect(text()).toContain("1–50 of 65 records"));
  state.status.list = 403;
  type("west");
  await wait(() => expect(text()).toContain("You no longer have access to backup history."));
  expect(rows()).toBe(0);
  expect(text()).not.toMatch(/No backups|No matching|Retry/);
});

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const notice = () => [...document.querySelectorAll('[role="alert"]')].map((n) => n.textContent).join(" ");
const unknown = "We can’t tell if these backups started";
const started = (targeted: number) => Response.json({ message: "private", targeted }, { status: 202 });
async function openRun(...targets: string[]) {
  button("Run Backup").click();
  for (const name of targets) {
    const option = () => [...(dialog()?.querySelectorAll("label") ?? [])].find((l) => l.textContent!.startsWith(name));
    await wait(() => expect(option()).toBeTruthy());
    option()!.querySelector("button")!.click();
  }
  await wait(() => expect(button("Start Backup").disabled).toBe(!targets.length));
}

it("says that nothing was started when Run Backup is refused, and keeps the targets", async () => {
  const state = serve();
  history.replaceState(null, "", "/backups");
  render();
  await wait(() => expect(rows()).toBe(50));
  await openRun("East", "West");
  // Another administrator deletes one of them while the window is open.
  state.routers = state.routers.slice(1);
  state.run = Response.json({ error: "private" }, { status: 409 });
  button("Start Backup").click();
  await wait(() => expect(notice()).toContain("No backup was started"));
  expect(dialog()!.textContent).toContain(
    "At least one of these devices is no longer in inventory. Check your targets, then try again.East, West",
  );
  await wait(() => expect(dialog()!.textContent).toContain("Unavailable device #1"));
  expect(button("Start Backup").disabled).toBe(true);
  button("Remove unavailable devices").click();
  await wait(() => expect(button("Start Backup").disabled).toBe(false));

  for (const [status, reason] of [
    [400, "did not accept the request. Check that your targets include at least one device, then try again."],
    [403, "Your access has changed."],
  ] as const) {
    state.run = Response.json({ error: "private" }, { status });
    button("Start Backup").click();
    await wait(() => expect(notice()).toContain(reason));
    expect(notice()).toContain("No backup was started");
    await wait(() => expect(button("Start Backup").disabled).toBe(false));
  }
  expect(text()).not.toMatch(/private|can’t tell/);
  state.run = null;
  button("Start Backup").click();
  await wait(() => expect(dialog()).toBeNull());
  expect(session.toast.mock.calls).toEqual([
    [{ title: "Backup Started", description: "Backing up 1 device in the background" }],
  ]);
  expect(text()).not.toContain("No backup was started");
  const west = { routerIds: [2], groupIds: [] };
  expect(state.runs).toEqual([{ routerIds: [1, 2], groupIds: [] }, west, west, west]);

  // Closing the window settles a refusal.
  await openRun("Branches");
  state.run = Response.json({ error: "private" }, { status: 400 });
  button("Start Backup").click();
  await wait(() => expect(notice()).toContain("No backup was started"));
  expect(notice()).toContain("Branches (group)");
  button("Cancel").click();
  await wait(() => expect(dialog()).toBeNull());
  expect(text()).not.toContain("No backup was started");
  expect(state.writes).toEqual([]);
}, 20000);

it("says when Run Backup was not confirmed, points to History and Coverage, and never sends it again by itself", async () => {
  const state = serve();
  history.replaceState(null, "", "/backups");
  render();
  await wait(() => expect(rows()).toBe(50));
  const unclear = [
    "lost",
    Response.json({ error: "private" }, { status: 503 }),
    Response.json({ error: "private" }, { status: 408 }),
    new Response("<p>Sign in to this network</p>", { headers: { "Content-Type": "text/html" } }),
    new Response("{", { status: 202, headers: { "Content-Type": "application/json" } }),
    started(9),
  ] as const;
  for (const [i, reply] of unclear.entries()) {
    await openRun("East");
    state.run = reply;
    button("Start Backup").click();
    // The window closes, so the button is not there to be pressed again.
    await wait(() => expect(dialog()).toBeNull());
    expect(notice()).toContain(unknown);
    expect(notice()).toMatch(/The request was sent .+, but no confirmation came back\. This page never sends it again by itself\./);
    expect(notice()).toContain("Before you start them again, check History for a later attempt");
    expect(notice()).toContain("Coverage for a backup that is waiting or running.East");
    expect(text()).not.toMatch(/private|No backup was started/);
    await wait(() => expect(document.activeElement?.getAttribute("role")).toBe("alert"));
    expect(state.runs).toHaveLength(i + 1);
    button("Dismiss").click();
    await wait(() => expect(text()).not.toContain(unknown));
    expect(document.activeElement?.textContent).toBe("Saved versions and attempts");
  }

  // A group can add any number of devices, but never none.
  await openRun("Branches");
  state.run = started(0);
  button("Start Backup").click();
  await wait(() => expect(notice()).toContain(unknown));
  expect(notice()).toContain("Branches (group)");
  const reads = state.asked.length;
  button("Refresh").click();
  await wait(() => expect(state.asked.length).toBeGreaterThan(reads));
  // Trying again shows the warning in the window. Cancel keeps it.
  await openRun();
  expect(dialog()!.textContent).toContain(unknown);
  expect(text().split(unknown)).toHaveLength(2);
  button("Cancel").click();
  await wait(() => expect(dialog()).toBeNull());
  expect(notice()).toContain(unknown);

  // It is still there after a visit to Coverage, but not for another account.
  history.pushState(null, "", "/backups?tab=coverage");
  await wait(() => expect(find("Run Backup")).toBeUndefined());
  history.back();
  await wait(() => expect(notice()).toContain(unknown));
  session.user = { id: 8, role: "admin", accessRevision: 1 };
  render();
  await wait(() => expect(text()).not.toContain(unknown));
  expect(state.runs).toHaveLength(unclear.length + 1);
  expect(session.toast).not.toHaveBeenCalled();

  // An operator who has left History is told, but not after signing out.
  for (const signedOut of [false, true]) {
    await wait(() => expect(find("Run Backup")).toBeTruthy());
    await openRun("East");
    let lose = () => {};
    state.run = new Promise((_, reject) => (lose = () => reject(new TypeError("Failed to fetch"))));
    button("Start Backup").click();
    await wait(() => expect(button("Start Backup").disabled).toBe(true));
    button("Cancel").click();
    history.pushState(null, "", "/backups?tab=coverage");
    await wait(() => expect(find("Run Backup")).toBeUndefined());
    if (signedOut) client.clear();
    lose();
    await new Promise((done) => setTimeout(done, 50));
    expect(session.toast.mock.calls.map(([t]) => t.title)).toEqual([unknown]);
    history.back();
    await wait(() => expect(here()).toBe("/backups"));
  }
  expect(state.runs).toHaveLength(unclear.length + 3);
  expect(state.writes).toEqual([]);
}, 30000);

it("does not offer the same devices again when the page is opened again after a lost reply", async () => {
  const state = serve();
  history.replaceState({ actorId: 7, deviceTargets: [1] }, "", "/backups?kind=manual");
  render();
  await wait(() => expect(button("Start Backup").disabled).toBe(false));
  expect(dialog()!.textContent).toContain("East · 192.0.2.1");
  state.run = "lost";
  button("Start Backup").click();
  await wait(() => expect(dialog()).toBeNull());
  expect(here()).toBe("/backups?kind=manual");
  // A reload starts with an empty cache, so the notice is gone too.
  root.unmount();
  client = new QueryClient();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  render();
  await wait(() => expect(rows()).toBe(26));
  expect(dialog()).toBeNull();
  expect(state.runs).toEqual([{ routerIds: [1], groupIds: [] }]);
});

it("sends one request for a double click, even while the window fades out", async () => {
  // jsdom has no animations. Without one, a closed window is gone at once.
  const styles = window.getComputedStyle;
  vi.stubGlobal("getComputedStyle", (el: HTMLElement, pseudo?: string) =>
    Object.create(styles(el, pseudo), { animationName: { get: () => el.dataset.state } }),
  );
  const state = serve();
  history.replaceState(null, "", "/backups");
  render();
  await wait(() => expect(rows()).toBe(50));
  for (const [i, reply] of [started(1), new Response("", { status: 502 })].entries()) {
    await openRun("East");
    let answer!: (response: Response) => void;
    state.run = new Promise((done) => (answer = done));
    const start = button("Start Backup");
    start.click();
    start.click();
    await wait(() => expect(start.disabled).toBe(true));
    expect(state.runs).toHaveLength(i + 1);
    answer(reply);
    await wait(() => expect(dialog()!.dataset.state).toBe("closed"));
    expect(start.isConnected).toBe(true);
    expect(start.disabled).toBe(false);
    start.click();
    await new Promise((done) => setTimeout(done, 50));
    expect(state.runs).toHaveLength(i + 1);
  }
  expect(session.toast).toHaveBeenCalledTimes(1);
  expect(notice()).toContain(unknown);

  // The same goes for Cancel.
  await openRun("East");
  const start = button("Start Backup");
  button("Cancel").click();
  await wait(() => expect(dialog()!.dataset.state).toBe("closed"));
  start.click();
  await new Promise((done) => setTimeout(done, 50));
  expect(state.runs).toHaveLength(2);
});

const checking = "Checking for backups that are waiting or running…";
const cannotTell =
  "We can’t tell if this device already has a backup waiting or running. You can still start, but it may get another one.";
const openList = () =>
  [...(dialog()?.querySelectorAll('[aria-label="Devices with a backup waiting or running"] li') ?? [])].map((n) => n.textContent);
function choose(name: string) {
  const option = [...dialog()!.querySelectorAll("label")].find((l) => l.textContent!.startsWith(name));
  option!.querySelector("button")!.click();
}

it("points out chosen devices that already have a backup waiting or running, also through a group", async () => {
  const state = serve();
  state.routers.push({ id: 3, name: "North", ipAddress: "192.0.2.3" }, { id: 4, name: "South", ipAddress: "192.0.2.4" });
  state.queue = [
    { id: 1, name: "East", openBackup: "waiting", groupIds: [] },
    { id: 3, name: "North", openBackup: "running", groupIds: [5, 6] },
    { id: 4, name: "South", openBackup: "waiting", groupIds: [6] },
  ];
  history.replaceState(null, "", "/backups");
  render();
  await wait(() => expect(rows()).toBe(50));
  // Nothing is read before the window opens, and nothing is said without targets.
  expect(state.queueReads).toBe(0);
  await openRun();
  await wait(() => expect(state.queueReads).toBe(1));
  expect(dialog()!.textContent).not.toMatch(/waiting|running/);

  // One waiting device.
  choose("East");
  await wait(() => expect(openList()).toEqual(["EastBackup waiting"]));
  expect(dialog()!.querySelector('[role="status"]')!.textContent).toBe(
    "This device already has a backup waiting or running. If you start, it gets another one.",
  );
  // A device without one is not named.
  choose("West");
  await wait(() =>
    expect(dialog()!.textContent).toContain(
      "1 of these devices already has a backup waiting or running. If you start, it gets another one.",
    ),
  );
  expect(openList()).toEqual(["EastBackup waiting"]);
  // The running one was not chosen itself: it comes from the group.
  choose("Branches");
  await wait(() => expect(openList()).toEqual(["EastBackup waiting", "NorthBackup running"]));
  const both = "2 of these devices already have a backup waiting or running. If you start, they get another one.";
  expect(dialog()!.textContent).toContain(both);
  // A device chosen both ways is named once.
  choose("North");
  await wait(() => expect(dialog()!.textContent).toContain("Selected devices (3)"));
  expect(openList()).toHaveLength(2);
  choose("North");
  await wait(() => expect(dialog()!.textContent).toContain("Selected devices (2)"));
  // Choosing targets sends nothing, and the warning skips no target.
  expect(state.queueReads).toBe(1);
  expect(state.runs).toEqual([]);
  expect(button("Start Backup").disabled).toBe(false);
  state.run = started(3);
  button("Start Backup").click();
  await wait(() => expect(dialog()).toBeNull());
  expect(state.runs).toEqual([{ routerIds: [1, 2], groupIds: [5] }]);

  // After a lost reply, the next opening reads the queue again.
  state.queue = [];
  await openRun("West");
  await wait(() => expect(state.queueReads).toBe(2));
  await wait(() => expect(dialog()!.textContent).not.toContain(checking));
  expect(dialog()!.textContent).not.toMatch(/already|can’t tell/);
  let lose = () => {};
  state.run = new Promise((_, reject) => (lose = () => reject(new TypeError("Failed to fetch"))));
  button("Start Backup").click();
  await wait(() => expect(button("Start Backup").disabled).toBe(true));
  state.queue = [{ id: 2, name: "West", openBackup: "waiting", groupIds: [] }];
  // Its own request is not pointed out as an earlier one while it is still out.
  window.dispatchEvent(new Event("visibilitychange"));
  await new Promise((done) => setTimeout(done, 50));
  expect(state.queueReads).toBe(2);
  expect(openList()).toEqual([]);
  lose();
  await wait(() => expect(dialog()).toBeNull());
  await openRun("West");
  await wait(() => expect(openList()).toEqual(["WestBackup waiting"]));
  expect(dialog()!.textContent).toContain(unknown);
  expect(state.queueReads).toBe(3);
  expect(state.writes).toEqual([]);
}, 20000);

it("says when the queue could not be read, never that nothing is waiting, and still lets the backup start", async () => {
  const state = serve();
  state.queue = [{ id: 1, name: "East", openBackup: "running", groupIds: [] }];
  let answer!: (reply: Response) => void;
  state.queueReply = () => new Promise((done) => (answer = done));
  history.replaceState({ actorId: 7, deviceTargets: [1] }, "", "/backups");
  render();
  await wait(() => expect(dialog()?.textContent).toContain(checking));
  // The button waits for the device list, never for the queue.
  await wait(() => expect(button("Start Backup").disabled).toBe(false));
  expect(dialog()!.textContent).toContain(checking);
  answer(Response.json({ error: "private" }, { status: 503 }));
  await wait(() => expect(dialog()!.textContent).toContain(cannotTell));
  expect(dialog()!.textContent).not.toMatch(/Checking|private/);
  // A dropped connection, an older server and incomplete lists say the same.
  for (const reply of [
    () => Promise.reject(new TypeError("Failed to fetch")),
    () => Response.json({ error: "Invalid id" }, { status: 400 }),
    () => Response.json({ items: [] }),
    () => Response.json({ complete: false, items: [] }),
    () => Response.json({ complete: true, items: [{ id: 1, name: "East" }] }),
    () => new Response("<p>Sign in to this network</p>", { headers: { "Content-Type": "text/html" } }),
  ]) {
    state.queueReply = reply;
    const reads = state.queueReads;
    button("Check again").click();
    await wait(() => expect(state.queueReads).toBe(reads + 1));
    await wait(() => expect(client.isFetching()).toBe(0));
    await wait(() => expect(find("Check again")?.disabled).toBe(false));
    expect(dialog()!.textContent).toContain(cannotTell);
    expect(openList()).toEqual([]);
  }
  state.queueReply = null;
  button("Check again").click();
  await wait(() => expect(openList()).toEqual(["EastBackup running"]));
  expect(dialog()!.textContent).not.toContain("can’t tell");

  // A later read that fails takes back what the earlier one said.
  state.queueReply = () => Response.json({ error: "private" }, { status: 503 });
  window.dispatchEvent(new Event("visibilitychange"));
  await wait(() => expect(dialog()!.textContent).toContain(cannotTell));
  expect(openList()).toEqual([]);
  choose("Branches");
  await wait(() =>
    expect(dialog()!.textContent).toContain(
      "We can’t tell if these devices already have a backup waiting or running. You can still start, but they may get another one.",
    ),
  );
  expect(button("Start Backup").disabled).toBe(false);
  button("Start Backup").click();
  await wait(() => expect(dialog()).toBeNull());
  expect(state.runs).toEqual([{ routerIds: [1], groupIds: [5] }]);
  expect(state.writes).toEqual([]);
}, 20000);

it("follows the queue while the window stays open", async () => {
  const state = serve();
  history.replaceState({ actorId: 7, deviceTargets: [1] }, "", "/backups");
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    render();
    await wait(() => expect(state.queueReads).toBe(1));
    await wait(() => expect(dialog()!.textContent).not.toContain(checking));
    expect(dialog()!.textContent).not.toMatch(/already|can’t tell/);
    // Someone else starts one. It is still there when this read is answered.
    state.queue = [{ id: 1, name: "East", openBackup: "waiting", groupIds: [] }];
    vi.advanceTimersByTime(15_000);
    await wait(() => expect(openList()).toEqual(["EastBackup waiting"]));
    state.queue = [];
    vi.advanceTimersByTime(15_000);
    await wait(() => expect(openList()).toEqual([]));
    expect(dialog()!.textContent).not.toMatch(/already|can’t tell/);
    button("Cancel").click();
    await wait(() => expect(dialog()).toBeNull());
    vi.advanceTimersByTime(60_000);
    expect(state.queueReads).toBe(3);
  } finally {
    vi.useRealTimers();
  }
});
