import { afterEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { UnresolvedTarget, UnresolvedTargetPage } from "@workspace/api-client-react";
import { ConfirmProvider } from "../src/components/confirm-dialog";
import SavedTargets from "../src/pages/scheduler/targets";
import Scheduler from "../src/pages/scheduler/index";
import Templates from "../src/pages/jobs/templates";

const admin = { id: 3, role: "admin", accessRevision: 1 };
const account = vi.hoisted(() => ({ user: { id: 3, role: "admin", accessRevision: 1 } }));
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => account }));
let root: Root;
let client: QueryClient;
const wait = (cb: () => void) => vi.waitFor(cb, { timeout: 3500, interval: 25 });
const text = () => document.body.textContent ?? "";
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;
const rows = () => [...document.querySelectorAll("li")];
const links = (row: Element) =>
  [...row.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);

const gone = { saved: 2, missing: 1, ids: [41] };
const job = (id: number, editable = true, status: "scheduled" | "completed" = "scheduled") => ({
  id,
  name: `Job ${id}`,
  status,
  editable,
});
const saved = (id: number, more: Partial<UnresolvedTarget> = {}): UnresolvedTarget => ({
  kind: "job",
  id,
  name: `Job ${id}`,
  editable: true,
  job: job(id),
  devices: gone,
  ...more,
});
const report = (items: UnresolvedTarget[], more: Partial<UnresolvedTargetPage> = {}) =>
  Response.json({
    view: "removed",
    checkedAt: "2026-12-31T10:00:00.000Z",
    total: items.length,
    page: 1,
    pages: 1,
    items,
    ...more,
  });

function mount(
  Page: ComponentType,
  path: string,
  answer: (query: URLSearchParams) => Response | Promise<Response>,
  others: (path: string) => unknown = () => [],
) {
  const state = { checks: [] as string[], writes: [] as string[] };
  history.replaceState(null, "", path);
  vi.stubGlobal("fetch", async (input: string, opts?: RequestInit) => {
    const url = new URL(input, location.origin);
    if ((opts?.method ?? "GET") !== "GET") state.writes.push(url.pathname);
    if (url.pathname !== "/api/saved-targets/unresolved") return Response.json(others(url.pathname));
    state.checks.push(url.search);
    return answer(url.searchParams);
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30000 } } });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <Page />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
  return state;
}
afterEach(() => {
  root?.unmount();
  client?.clear();
  document.body.replaceChildren();
  account.user = admin;
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

it("links only the editors this administrator can use and keeps the three views apart", async () => {
  const state = mount(SavedTargets, "/scheduler/targets", (query) => {
    const view = query.get("view");
    if (view === "groups")
      return report(
        [
          saved(6, {
            devices: { saved: 0, missing: 0, ids: [] },
            groups: { saved: 3, empty: 1, emptyNames: ["North"], removed: 1, removedIds: [77] },
          }),
        ],
        { view },
      );
    if (view === "history")
      return report([saved(7, { editable: false, job: job(7, false, "completed") })], { view });
    return report([
      saved(12, {
        kind: "schedule",
        name: "Nightly",
        job: job(4),
        enabled: true,
        nextRunAt: "2027-01-01T02:00:00.000Z",
      }),
      saved(13, { kind: "schedule", name: "Rollout plan", job: job(5, false), enabled: false }),
      saved(4, {
        devices: { saved: 40, missing: 13, ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
        groups: { saved: 2, empty: 1, emptyNames: ["North"], removed: 0, removedIds: [] },
      }),
      saved(5, { editable: false, job: job(5, false) }),
      saved(8, { kind: "template", name: "Mine", job: undefined }),
      saved(9, { kind: "template", name: undefined, job: undefined, editable: false, owner: "maria" }),
      saved(10, { kind: "template", name: undefined, job: undefined, editable: false }),
    ]);
  });
  await wait(() => expect(rows()).toHaveLength(7));
  expect(text()).toContain("7 records. Checked");
  const [nightly, plan, mixed, fixed, mine, theirs, orphan] = rows();
  expect(nightly.textContent).toContain("Job: Job 4 #4");
  expect(nightly.textContent).toContain("Next run Jan 1, 2027");
  expect(nightly.textContent).toContain("1 of 2 saved devices removed: #41");
  expect(links(nightly)).toEqual([
    ["Edit job", "/jobs/new?edit=4"],
    ["Edit schedule", "/scheduler/new?edit=12"],
  ]);
  expect(plan.textContent).toContain("Paused");
  expect(links(plan)).toEqual([
    ["View job", "/jobs/5"],
    ["Edit schedule", "/scheduler/new?edit=13"],
  ]);
  expect(mixed.textContent).toContain(
    "13 of 40 saved devices removed: #1, #2, #3, #4, #5, #6, #7, #8, #9, #10, 3 more",
  );
  expect(mixed.textContent).toContain("1 of 2 saved groups empty: North");
  expect(links(fixed)).toEqual([["View job", "/jobs/5"]]);
  expect(fixed.textContent).toContain("Schedule a new run from Job Templates.");
  expect(links(mine)).toEqual([["Edit template", "/jobs/templates?edit=8"]]);
  // Another account's template is reported without its name or a link.
  expect(theirs.textContent).toContain("Another account’s template");
  expect(theirs.textContent).toContain("Only maria can open and edit it.");
  expect(orphan.textContent).toContain("nobody can open it");
  expect(theirs.querySelector("a") ?? orphan.querySelector("a")).toBeNull();

  button("Empty groups").click();
  await wait(() => expect(rows()).toHaveLength(1));
  expect(location.search).toBe("?view=groups");
  expect(button("Empty groups").getAttribute("aria-pressed")).toBe("true");
  expect(rows()[0].textContent).toContain("1 of 3 saved groups empty: North");
  expect(rows()[0].textContent).toContain("1 of 3 saved groups deleted: #77");
  expect(rows()[0].textContent).not.toContain("saved devices");
  expect(text()).toContain("No device is missing from these.");

  button("History only").click();
  await wait(() => expect(rows()[0]?.textContent).toContain("completed"));
  expect(links(rows()[0])).toEqual([["View job", "/jobs/7"]]);
  expect(text()).toContain("need no fix");
  history.back();
  await wait(() => expect(button("Empty groups").getAttribute("aria-pressed")).toBe("true"));
  expect(state.writes).toEqual([]);
});

it("rechecks on request and hides every row when the check fails", async () => {
  let respond = () => report([saved(4), saved(6)]);
  const state = mount(SavedTargets, "/scheduler/targets?view=unknown&page=x", () => respond());
  await wait(() => expect(rows()).toHaveLength(2));
  expect(state.checks).toEqual(["?view=removed&page=1"]);
  // The device behind job 4 was restored.
  respond = () => report([saved(6)]);
  button("Check again").focus();
  button("Check again").click();
  await wait(() => expect(rows()).toHaveLength(1));
  expect(document.activeElement).toBe(button("Check again"));
  for (const [status, copy] of [
    [403, "Only signed-in administrators"],
    [429, "Wait a minute"],
    [503, "Could not check every saved target, so no list is shown."],
  ] as const) {
    respond = () => Response.json({ error: "PRIVATE_ERROR" }, { status });
    button("Check again").click();
    await wait(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain(copy));
    expect(rows()).toHaveLength(0);
    expect(text()).not.toMatch(/Job 6|PRIVATE_|records?\./);
  }
  respond = () => report([]);
  button("Check again").click();
  await wait(() => expect(text()).toContain("No saved job, schedule or active template points to"));
  expect(text()).toContain("0 records.");
  expect(state.writes).toEqual([]);
});

it("pages through a long list without losing the pager", async () => {
  mount(SavedTargets, "/scheduler/targets?view=history", (query) => {
    const page = Math.min(Number(query.get("page")), 3);
    return report([saved(page * 100)], { view: "history", total: 45, page, pages: 3 });
  });
  await wait(() => expect(text()).toContain("Page 1 of 3"));
  const next = button("Next");
  expect(button("Previous").getAttribute("aria-disabled")).toBe("true");
  next.focus();
  next.click();
  await wait(() => expect(text()).toContain("Page 2 of 3"));
  expect(location.search).toBe("?view=history&page=2");
  await wait(() => expect(next.getAttribute("aria-disabled")).toBe("false"));
  next.click();
  await wait(() => expect(text()).toContain("Page 3 of 3"));
  expect(document.activeElement).toBe(next);
  next.click();
  expect(location.search).toBe("?view=history&page=3");
  // Another view starts on its first page.
  button("Removed devices").click();
  await wait(() => expect(location.search).toBe("?view=removed"));
});

it("offers the check only to administrators", async () => {
  account.user = { ...admin, role: "operator" };
  const state = mount(SavedTargets, "/scheduler/targets", () => report([saved(4)]));
  await wait(() => expect(text()).toContain("Administrator access required."));
  expect(state.checks).toEqual([]);
  root.unmount();
  const entry = () => document.querySelector('a[href="/scheduler/targets"]');
  mount(Scheduler, "/scheduler", () => report([]));
  await wait(() => expect(text()).toContain("New Schedule"));
  expect(entry()).toBeNull();
  root.unmount();
  account.user = admin;
  mount(Scheduler, "/scheduler", () => report([]));
  await wait(() => expect(entry()?.textContent).toBe("Check saved targets"));
});

it("opens a linked template once, from a fresh read", async () => {
  const definition = (name: string) => ({
    name,
    scriptCode: "example",
    inputs: [],
    targetRouterIds: [41],
    targetGroupIds: [],
    autoConfirm: true,
    timeoutSeconds: 30,
    retryCount: 0,
    retryBackoffSeconds: 5,
    settings: {
      strategy: "staged",
      canary: 1,
      batchSize: 2,
      delaySeconds: 0,
      preBackup: false,
      requireContinue: true,
      stopAt: 1,
      validateContains: "",
      notify: "none",
    },
  });
  const templates = [
    { id: 8, revision: 3, definition: definition("Linked") },
    { id: 9, revision: 1, definition: definition("Other") },
  ];
  const others = (path: string) =>
    path === "/api/job-templates"
      ? templates
      : path === "/api/job-templates/impact"
        ? { templateId: 8, revision: 3, affected: 0, outdated: 0, unknown: 0, page: 1, pages: 1, items: [] }
        : [];
  const state = mount(Templates, "/jobs/templates?edit=8", () => report([]), others);
  await wait(() => expect(text()).toContain("Edit revision 3"));
  await wait(() => expect(text()).toContain("Unavailable device #41"));
  expect(document.querySelector("input")?.value).toBe("Linked");
  expect(location.pathname + location.search).toBe("/jobs/templates");
  button("Discard edits").click();
  await wait(() => expect(button("New template")).toBeTruthy());
  expect(text()).not.toContain("not available");
  root.unmount();
  mount(Templates, "/jobs/templates?edit=80", () => report([]), others);
  await wait(() => expect(text()).toContain("That template is not available."));
  expect(button("New template")).toBeTruthy();
  expect(state.writes).toEqual([]);
});
