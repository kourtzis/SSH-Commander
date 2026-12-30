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
  };
  vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
    const url = new URL(path, location.origin);
    const method = options?.method ?? "GET";
    const id = Number(url.pathname.split("/").at(-1));
    if (method !== "GET") {
      state.writes.push(`${method} ${url.pathname}`);
      const known = state.records.some((r) => r.id === id);
      state.records = state.records.filter((r) => r.id !== id);
      return Response.json({}, { status: known ? 200 : 404 });
    }
    if (url.pathname === "/api/routers") return Response.json([{ id: 1, name: "East" }, { id: 2, name: "West" }]);
    if (url.pathname === "/api/backups") {
      const p = url.searchParams;
      state.asked.push(`${p.get("routerId") ?? "all"} ${p.get("kind") ?? "any"} ${p.get("offset")}`);
      await state.gate;
      if (state.status.list !== 200) return Response.json({ error: "private" }, { status: state.status.list });
      const found = state.records.filter(
        (r) =>
          (!p.has("routerId") || r.routerId === Number(p.get("routerId"))) &&
          (!p.has("kind") || r.kind === p.get("kind")),
      );
      const offset = Number(p.get("offset"));
      return Response.json({ total: found.length, items: found.slice(offset, offset + Number(p.get("limit"))) });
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
