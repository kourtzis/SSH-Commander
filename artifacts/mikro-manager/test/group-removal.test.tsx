import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { GroupRemovalPreview } from "@workspace/api-client-react";
import Groups from "@/pages/groups";
import { ConfirmProvider } from "@/components/confirm-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";

let role = "admin";
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => ({ user: { id: 1, username: "test", role } }) }));

let root: Root | undefined;
afterEach(() => {
  root?.unmount();
  root = undefined;
  role = "admin";
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const wait = (test: () => void) => vi.waitFor(test, { interval: 20, timeout: 4000 });
const button = (name: string) =>
  Array.from(document.querySelectorAll("button")).find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name,
  )!;
const box = (name: string) => document.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? "";

const effect = (kind: "removed" | "unresolved" | "changed" | "retained", label: string, count = 1) => ({
  effect: kind,
  label,
  count,
  examples: count > 1 ? ["Nightly export"] : [],
});
// A minimal server: it owns the groups and the reviewed revisions, so the
// page's own requests decide what is deleted.
function serve() {
  const state = {
    groups: [
      { id: 1, name: "Site", parentId: null as number | null },
      { id: 2, name: "Rack", parentId: 1 as number | null },
      { id: 3, name: "Spare", parentId: null as number | null },
    ],
    revision: 1,
    writes: [] as { path: string; body: any }[],
    reply: undefined as undefined | (() => Response),
  };
  const token = (id: number) => `${id}${state.revision}`.padStart(64, "0");
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, options?: RequestInit) => {
    const path = new URL(String(input), "http://localhost").pathname;
    if (!options?.method || options.method === "GET") {
      if (path === "/api/groups") return Response.json(state.groups);
      if (path === "/api/groups-counts") return Response.json({});
      return Response.json([]);
    }
    const body = JSON.parse(String(options.body));
    state.writes.push({ path, body });
    if (state.reply) return state.reply();
    if (path === "/api/groups/delete-preview")
      return Response.json({
        groups: body.groupIds.map((id: number) => {
          const group = state.groups.find((g) => g.id === id);
          return group
            ? {
                id,
                name: group.name,
                smart: false,
                status: "ready",
                revision: token(id),
                effects: [
                  effect("removed", "Parent and child group links"),
                  effect("unresolved", "Schedules targeting the group", 4),
                  effect("retained", "Devices, including those in child groups", 2),
                ],
              }
            : { id, status: "missing", effects: [] };
        }),
        totals: [effect("retained", "Devices, including those in child groups", 3)],
      } satisfies GroupRemovalPreview);
    if (path !== "/api/groups/delete-confirm") throw Error(`Unexpected ${path}`);
    const stale = body.groups.some((g: any) => g.revision !== token(g.id));
    if (!stale) {
      const gone = body.groups.map((g: any) => g.id);
      state.groups = state.groups
        .filter((g) => !gone.includes(g.id))
        .map((g) => (gone.includes(g.parentId) ? { ...g, parentId: null } : g));
    }
    return Response.json(
      {
        message: stale ? "Nothing deleted" : "Groups deleted",
        results: body.groups.map((g: any, i: number) => ({
          id: g.id,
          status: stale ? (i ? "not_deleted" : "changed") : "deleted",
        })),
      },
      { status: stale ? 409 : 200 },
    );
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <ConfirmProvider>
          <Groups />
        </ConfirmProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return state;
}
const paths = (state: ReturnType<typeof serve>) => state.writes.map((w) => w.path.split("/").pop());

it("reviews one group, cancels without a request, then deletes it once and keeps its child", async () => {
  const state = serve();
  await wait(() => expect(button("Delete Site")).toBeTruthy());
  const opener = button("Delete Site");
  opener.focus();
  opener.click();
  await wait(() => expect(button("Delete 1 group")).toBeTruthy());
  for (const text of ["Removed", "Group entry", "Kept · group no longer resolves", "Nightly export · +3 more"])
    expect(dialog()).toContain(text);
  expect(dialog()).toContain("Devices and unselected child groups are never deleted.");
  expect(dialog()).not.toContain("Whole selection");
  expect(document.activeElement).toBe(button("Cancel"));
  button("Cancel").click();
  await wait(() => expect(dialog()).toBe(""));
  await wait(() => expect(document.activeElement).toBe(opener));
  expect(paths(state)).toEqual(["delete-preview"]);

  opener.click();
  await wait(() => expect(button("Delete 1 group")).toBeTruthy());
  const confirm = button("Delete 1 group");
  confirm.click();
  confirm.click();
  await wait(() => expect(dialog()).toContain("Deleted 1 group"));
  expect(paths(state)).toEqual(["delete-preview", "delete-preview", "delete-confirm"]);
  button("Done").click();
  await wait(() => {
    expect(button("Delete Site")).toBeUndefined();
    expect(button("Delete Rack")).toBeTruthy();
  });
});

it("shows bulk totals, names the changed group and requires a second review", async () => {
  const state = serve();
  await wait(() => expect(box("Select all groups")).toBeTruthy());
  box("Select all groups").click();
  await wait(() => expect(button("Delete")).toBeTruthy());
  button("Delete").click();
  await wait(() => expect(button("Delete 3 groups")).toBeTruthy());
  expect(dialog()).toContain("Whole selection");
  expect(dialog()).toContain("count once");
  state.revision++;
  button("Delete 3 groups").click();
  await wait(() => expect(dialog()).toContain("Nothing was deleted. Refresh and review again."));
  const outcomes = Array.from(document.querySelectorAll('[aria-label="Group outcomes"] section')).map(
    (s) => s.textContent,
  );
  expect(outcomes).toEqual(["Site #1Changed", "Rack #2Not deleted", "Spare #3Not deleted"]);
  expect(button("Delete 3 groups")).toBeUndefined();
  expect(state.groups).toHaveLength(3);
  button("Refresh impact").click();
  await wait(() => expect(button("Delete 3 groups")).toBeTruthy());
  button("Delete 3 groups").click();
  await wait(() => expect(dialog()).toContain("Deleted 3 groups"));
  expect(state.groups).toHaveLength(0);
  button("Done").click();
  await wait(() => expect(document.body.textContent).toContain("No groups created yet."));
});

it("blocks a group deleted elsewhere and never reports an unconfirmed deletion as done", async () => {
  const state = serve();
  await wait(() => expect(button("Delete Spare")).toBeTruthy());
  const removed = state.groups.pop()!;
  button("Delete Spare").click();
  await wait(() => expect(dialog()).toContain("1 of 1 group no longer exists"));
  expect(button("Delete 1 group")).toBeUndefined();
  state.groups.push(removed);
  button("Refresh impact").click();
  await wait(() => expect(button("Delete 1 group")).toBeTruthy());
  state.reply = () => {
    throw new TypeError("connection lost");
  };
  button("Delete 1 group").click();
  await wait(() => expect(dialog()).toContain("Deletion could not be confirmed. Check the group list"));
  expect(dialog()).not.toContain("Deleted");
  state.reply = () => Response.json({ error: "Denied" }, { status: 403 });
  button("Refresh impact").click();
  await wait(() => expect(dialog()).toContain("Administrator access is required. Nothing was deleted."));
});

it("gives operators no way to open a deletion", async () => {
  role = "operator";
  const state = serve();
  await wait(() => expect(button("Delete Site").disabled).toBe(true));
  box("Select Site").click();
  await wait(() => expect(document.body.textContent).toContain("1 group selected"));
  expect(button("Delete")).toBeUndefined();
  expect(state.writes).toEqual([]);
});
