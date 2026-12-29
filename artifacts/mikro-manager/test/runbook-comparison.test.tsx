import { afterEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "react-dom/client";
import Changes from "../src/pages/changes";

vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ user: { id: 3, role: "operator", accessRevision: 1 } }),
}));
let root: Root;
let client: QueryClient;
const wait = (cb: () => void) => vi.waitFor(cb, { timeout: 3500, interval: 25 });
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const text = () => dialog()?.textContent ?? "";
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;
function change(index: number, value: string) {
  const el = dialog()!.querySelectorAll("select")[index];
  el.value = value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}
afterEach(() => {
  root?.unmount();
  client?.clear();
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});
for (const width of [390, 768, 1280])
  it(`${width}px: compares saved versions, restores context and opens only the selected preview form`, async () => {
    vi.stubGlobal("innerWidth", width);
    history.replaceState(null, "", "/changes?view=Library");
    const books = [4, 3, 2, 1].map((id) => ({
      id,
      version: id === 4 ? 1 : id,
      series: id === 4 ? "other" : "sample",
      createdAt: "2026-04-01T09:30:00Z",
      definition: {
        title: id === 4 ? "Other" : "Site settings",
        templateId: 1,
        revision: 1,
        steps: ["review", "change", "validate"],
        bindings: [],
        age: 30,
        failure: "hold",
        checkPolicy: false,
        verifyBackup: false,
      },
      configuration:
        id === 1
          ? undefined
          : { scriptCode: "PRIVATE_CONFIGURATION", settings: { validateContains: "PRIVATE_TEXT" } },
    }));
    const writes: string[] = [],
      requests: string[] = [];
    let denied = false;
    vi.stubGlobal("fetch", async (path: string, opts?: RequestInit) => {
      const url = new URL(path, location.origin);
      if (
        (opts?.method ?? "GET") !== "GET" ||
        url.pathname.endsWith("preview") ||
        url.pathname.endsWith("submit")
      )
        writes.push(path);
      if (url.pathname === "/api/orchestration") return Response.json({ books, changes: [], more: false });
      if (url.pathname === "/api/job-templates")
        return Response.json([{ id: 1, revision: 1, definition: { inputs: [] } }]);
      if (url.pathname !== "/api/orchestration/comparison") throw Error("Unexpected request");
      requests.push(url.search);
      if (denied) return Response.json({ error: "PRIVATE_ERROR" }, { status: 403 });
      const side = (key: string) => {
        const id = Number(url.searchParams.get(key));
        return { id, version: id, snapshot: id !== 1, source: id === 1 ? "unavailable" : "current" };
      };
      const from = side("from"),
        to = side("to");
      return Response.json({
        from,
        to,
        rows: [
          { section: "Template", label: "Template ID", before: "1", after: "1", change: "unchanged" },
          ...(from.id === to.id
            ? []
            : [
                {
                  section: "Inputs",
                  label: "node · binding",
                  before: "Not included",
                  after: "Site",
                  change: "added",
                },
                {
                  section: "Steps",
                  label: "Capture backup",
                  before: "Step 2",
                  after: "Not included",
                  change: "removed",
                },
                { section: "Rollout", label: "Batch size", before: "3", after: "2", change: "modified" },
              ]),
        ],
      });
    });
    client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30000 } } });
    root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(
      <QueryClientProvider client={client}>
        <Changes />
      </QueryClientProvider>,
    );
    await wait(() => expect(button("Compare versions")).toBeTruthy());
    const filter = document.querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filter, "Site");
    filter.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(() => expect(document.querySelectorAll("article")).toHaveLength(1));
    const earlier = document.querySelector("details")!;
    earlier.open = true;
    const trigger = button("Compare versions");
    trigger.focus();
    trigger.click();
    await wait(() => expect(text()).toContain("3 differences"));
    expect(requests).toEqual(["?from=2&to=3"]);
    expect(dialog()?.querySelectorAll("select")[0].options).toHaveLength(3);
    for (const value of ["Added", "Removed", "Modified", "Capture backup", "node · binding", "Batch size"])
      expect(text()).toContain(value);
    expect(text()).not.toMatch(/PRIVATE_|Unchanged|Template ID/);
    dialog()!.querySelector<HTMLInputElement>("input")!.click();
    await wait(() => expect(text()).toContain("Unchanged"));
    change(0, "3");
    await wait(() => expect(text()).toContain("Same version selected"));
    expect(text()).not.toContain("Batch size");
    change(0, "1");
    await wait(() => expect(text()).toContain("No saved template copy"));
    expect(text()).toContain("unavailable or retired");
    denied = true;
    change(1, "2");
    await wait(() => expect(text()).toContain("Comparison unavailable"));
    expect(dialog()!.querySelector("a")).toBeNull();
    expect(text()).not.toMatch(/PRIVATE_|Batch size/);
    denied = false;
    button("Retry").click();
    await wait(() => expect(text()).toContain("Open preview for v2"));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await wait(() => expect(document.activeElement).toBe(trigger));
    expect(filter.value).toBe("Site");
    expect(earlier.open).toBe(true);
    trigger.click();
    await wait(() => expect(text()).toContain("3 differences"));
    change(1, "2");
    await wait(() => expect(text()).toContain("Open preview for v2"));
    dialog()!.querySelector<HTMLAnchorElement>("a")!.click();
    await wait(() => expect(document.querySelector("h2")?.textContent).toContain("Site settings · v2"));
    expect(button("Preview change")).toBeTruthy();
    expect(button("Submit for review")).toBeUndefined();
    button("Back to library").click();
    await wait(() => expect(document.querySelector("input")?.value).toBe("Site"));
    expect(writes).toEqual([]);
  }, 12000);
