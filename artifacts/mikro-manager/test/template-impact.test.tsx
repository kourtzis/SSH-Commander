import { afterEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "react-dom/client";
import type { TemplateImpact } from "@workspace/api-client-react";
import { ConfirmProvider } from "../src/components/confirm-dialog";
import Templates from "../src/pages/jobs/templates";

const account = vi.hoisted(() => ({ user: { id: 3, role: "operator", accessRevision: 1 } }));
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => account }));
let root: Root;
let client: QueryClient;
const wait = (cb: () => void) => vi.waitFor(cb, { timeout: 3500, interval: 25 });
const page = () => document.body.textContent ?? "";
const panel = () => document.querySelector<HTMLElement>('[aria-labelledby="template-impact"]');
const text = () => panel()?.textContent ?? "";
const buttons = (label: string) =>
  [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label);
const button = (label: string) => buttons(label)[0];
const settings = {
  strategy: "staged",
  canary: 1,
  batchSize: 2,
  delaySeconds: 0,
  preBackup: false,
  requireContinue: true,
  stopAt: 1,
  validateContains: "",
  notify: "none",
};
const template = (id: number, revision: number) => ({
  id,
  revision,
  definition: {
    name: `Template ${id}`,
    scriptCode: "example",
    inputs: [],
    targetRouterIds: [],
    targetGroupIds: [],
    autoConfirm: true,
    timeoutSeconds: 30,
    retryCount: 0,
    retryBackoffSeconds: 5,
    settings,
  },
});
const impact = (data: Partial<TemplateImpact> = {}): TemplateImpact => ({
  templateId: 1,
  revision: 2,
  affected: 0,
  outdated: 0,
  unknown: 0,
  page: 1,
  pages: 1,
  items: [],
  ...data,
});

function mount(answer: (query: URLSearchParams) => Response | Promise<Response>) {
  const state = {
    templates: [template(1, 2), template(5, 1)],
    checks: [] as string[],
    writes: [] as string[],
  };
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async (path: string, opts?: RequestInit) => {
    const url = new URL(path, location.origin);
    const method = opts?.method ?? "GET";
    if (method !== "GET") {
      state.writes.push(`${method} ${url.pathname}`);
      if (method === "DELETE") {
        state.templates = state.templates.filter((t) => !url.pathname.endsWith(`/${t.id}`));
        return Response.json({ id: 1 });
      }
      return Response.json({ ...JSON.parse(String(opts?.body)), revision: 3 });
    }
    if (url.pathname === "/api/job-templates/impact") {
      state.checks.push(url.search);
      return answer(url.searchParams);
    }
    if (url.pathname === "/api/job-templates") return Response.json(state.templates);
    return Response.json([]);
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30000 } } });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <Templates />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
  return state;
}
afterEach(() => {
  root?.unmount();
  client?.clear();
  document.body.replaceChildren();
  account.user = { id: 3, role: "operator", accessRevision: 1 };
  vi.unstubAllGlobals();
});

it("shows affected and outdated versions before saving, without gating or repeating the save", async () => {
  const state = mount(() =>
    Response.json(
      impact({
        affected: 1,
        outdated: 1,
        unknown: 1,
        items: [
          { id: 9, title: "Edge identity", version: 4, latest: true, state: "affected", templateRevision: 2 },
          {
            id: 7,
            title: "Edge identity",
            version: 3,
            latest: false,
            state: "outdated",
            templateRevision: 1,
          },
          { id: 2, version: 1, latest: true, state: "unknown" },
        ],
      }),
    ),
  );
  await wait(() => button("Edit").click());
  await wait(() => expect(text()).toContain("1 runbook version uses revision 2."));
  expect(state.checks).toEqual(["?templateId=1&revision=2&page=1"]);
  expect(text()).toContain("Saving creates revision 3.");
  expect(text()).toContain("2 runbook versions already can’t be previewed.");
  const group = (label: string) => panel()!.querySelector(`section[aria-label="${label}"]`)?.textContent;
  expect(group("Affected by this change")).toContain("Edge identity · v4");
  expect(group("Already outdated")).toContain("Template revision 1 · Earlier version");
  expect(group("Revision not recorded")).toContain("Untitled runbook · v1");
  // Opening a runbook must keep the unsaved template edit in this tab.
  const link = panel()!.querySelector("a")!;
  expect(link.getAttribute("href")).toBe("/changes?view=Library&preview=9");
  expect(link.target).toBe("_blank");
  expect(panel()!.compareDocumentPosition(button("Save template"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(state.writes).toEqual([]);
  button("Save template").click();
  await wait(() => expect(page()).toContain("Template 1 · Revision 3"));
  expect(state.writes).toEqual(["POST /api/job-templates"]);
});

it("does not check a new or duplicated template, and names an empty result", async () => {
  const state = mount(() => Response.json(impact()));
  await wait(() => button("Duplicate").click());
  await wait(() => expect(button("Save template")).toBeTruthy());
  expect(panel()).toBeNull();
  button("Discard edits").click();
  await wait(() => button("New template").click());
  await wait(() => expect(button("Save template")).toBeTruthy());
  expect(state.checks).toEqual([]);
  button("Discard edits").click();
  await wait(() => button("Edit").click());
  await wait(() => expect(text()).toContain("No saved runbooks use this template."));
  expect(panel()!.querySelector("nav, ul")).toBeNull();
});

it("reviews impact before a separate retirement confirmation and restores focus", async () => {
  const state = mount((query) =>
    Response.json(
      impact({
        templateId: Number(query.get("templateId")),
        outdated: 1,
        items: [{ id: 7, title: "Old", version: 1, latest: true, state: "outdated", templateRevision: 1 }],
      }),
    ),
  );
  await wait(() => button("Retire").click());
  await wait(() => expect(text()).toContain("No runbook versions use revision 2."));
  expect(text()).toContain("1 runbook version already can’t be previewed.");
  expect(document.activeElement?.textContent).toBe("Retire Template 1 · Revision 2");
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  button("Back to templates").click();
  await wait(() => expect(document.activeElement).toBe(button("Retire")));
  button("Retire").click();
  await wait(() => button("Retire template").click());
  await wait(() => expect(document.querySelector('[role="alertdialog"]')).toBeTruthy());
  button("Cancel").click();
  await wait(() => expect(document.querySelector('[role="alertdialog"]')).toBeNull());
  expect(state.writes).toEqual([]);
  button("Retire template").click();
  await wait(() => button("Retire").click());
  await wait(() => expect(document.activeElement?.textContent).toBe("Job Templates"));
  expect(state.writes).toEqual(["DELETE /api/job-templates/1"]);
  expect(buttons("Retire")).toHaveLength(1);
});

it("keeps the pager in place across a large list", async () => {
  let release = () => {};
  const state = mount(async (query) => {
    const current = Number(query.get("page"));
    if (current === 2) await new Promise<void>((resolve) => (release = resolve));
    return Response.json(
      impact({
        affected: 23,
        page: current,
        pages: 3,
        items: Array.from({ length: current === 3 ? 3 : 10 }, (_, i) => ({
          id: current * 100 + i,
          title: `Large ${current}-${i}`,
          version: 1,
          latest: true,
          state: "affected" as const,
          templateRevision: 2,
        })),
      }),
    );
  });
  await wait(() => button("Edit").click());
  await wait(() => expect(text()).toContain("Page 1 of 3"));
  const next = button("Next");
  expect(button("Previous").getAttribute("aria-disabled")).toBe("true");
  button("Previous").click();
  next.focus();
  next.click();
  await wait(() => expect(panel()!.querySelector('[aria-busy="true"]')).toBeTruthy());
  next.click();
  release();
  await wait(() => expect(text()).toContain("Large 2-0"));
  next.click();
  await wait(() => expect(text()).toContain("Page 3 of 3"));
  expect(text()).toContain("Affected by this change (23)");
  // The end of the list neither drops focus nor requests a missing page.
  expect(document.activeElement).toBe(next);
  expect(next.disabled).toBe(false);
  next.click();
  await wait(() => expect(panel()!.querySelectorAll("li")).toHaveLength(3));
  expect(state.checks.map((q) => new URLSearchParams(q).get("page"))).toEqual(["1", "2", "3"]);
});

it("clears rows when access, the revision or the service changes", async () => {
  let status = 200;
  const rows = impact({
    affected: 1,
    items: [
      { id: 9, title: "Hidden later", version: 1, latest: true, state: "affected", templateRevision: 2 },
    ],
  });
  const state = mount((query) =>
    status === 200 || (status === 409 && query.get("revision") === "4")
      ? Response.json({ ...rows, revision: Number(query.get("revision")) })
      : Response.json({ error: "PRIVATE_ERROR" }, { status }),
  );
  await wait(() => button("Retire").click());
  await wait(() => expect(text()).toContain("Hidden later"));
  const recheck = () => void client.invalidateQueries({ queryKey: ["/api/job-templates/impact"] });
  for (const [code, copy] of [
    [403, "You no longer have access"],
    [404, "no longer available"],
    [503, "The effect of this change is unknown."],
  ] as const) {
    status = code;
    recheck();
    await wait(() => expect(text()).toContain(copy));
    expect(text()).not.toMatch(/Hidden later|PRIVATE_/);
    expect(!!button("Check again")).toBe(code === 503);
    // The warning stays advisory even when it cannot be shown.
    expect(button("Retire template").disabled).toBe(false);
  }
  status = 200;
  button("Check again").click();
  await wait(() => expect(text()).toContain("Hidden later"));
  expect(document.activeElement).toBe(panel());

  // Another tab saved revision 4.
  status = 409;
  recheck();
  await wait(() => expect(text()).toContain("Revision 2 is no longer current."));
  state.templates = [template(1, 4)];
  button("Reload template").click();
  await wait(() => expect(text()).toContain("1 runbook version uses revision 4."));
  expect(document.activeElement?.textContent).toBe("Retire Template 1 · Revision 4");
  expect(state.writes).toEqual([]);
});
