import { afterEach, it, vi, expect } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "../src/contexts/auth-context";
import Drift from "../src/pages/drift";
import { formatDate } from "../src/lib/utils";

const when = "2026-12-29T12:30:12.000Z";
const config = {
  id: 9,
  groupId: 1,
  name: "West",
  groupName: "Remote",
  ruleCount: 2,
  revision: 2,
  routerCount: 3,
  driftedCount: 0,
  inSyncCount: 0,
};
const finding = {
  id: 42,
  goldenConfigId: 9,
  routerId: 77,
  routerName: "Member",
  backupId: 155,
  checkedAt: when,
  baselineRevision: null,
  inSync: true,
};
const preview = {
  from: 2,
  to: 3,
  beforeGroupId: 1,
  afterGroupId: 2,
  beforeRules: 2,
  afterRules: 2,
  changes: ["Target group", "Configuration"],
  sections: [{ label: "/ip address", before: 8, after: 10 }],
};
const saved = {
  ...config,
  authorId: 15,
  baselineId: 9,
  changedAt: when,
  reason: "Move to branch",
  changes: ["Target group"],
  hasUnknown: true,
};
const requests: { path: string; method: string; body: any }[] = [];
let root: Root, client: QueryClient;
const wait = (test: () => void) => vi.waitFor(test, { interval: 15, timeout: 5000 });
const text = () => document.body.textContent ?? "";
const find = (label: string) =>
  [...document.querySelectorAll("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim() === label,
  );
async function press(label: string) {
  await wait(() => expect(find(label)?.disabled, label).toBe(false));
  find(label)!.click();
}
function input(id: string, value: string) {
  const element = document.getElementById("baseline-" + id)!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, value);
  element.dispatchEvent(new Event(element.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
}
function render(role = "admin", conflict = false, results?: object[]) {
  history.replaceState(null, "", "/drift?baseline=9");
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let current: any = config;
  vi.stubGlobal("fetch", async (path: string, opts: RequestInit) => {
    const method = opts.method ?? "GET";
    const body = opts.body && JSON.parse(String(opts.body));
    requests.push({ path, method, body });
    if (path.includes("/groups"))
      return Response.json([
        { id: 1, name: "Remote" },
        { id: 2, name: "Local" },
      ]);
    if (path.includes("/preview"))
      return Response.json(
        body.baselineId ? preview : { ...preview, from: 0, to: 1, beforeGroupId: null, beforeRules: 0 },
      );
    if (path.includes("/history")) return Response.json({ hasMore: false, items: [saved] });
    if (path.includes("/comparison")) return Response.json({ ...preview, from: 1, to: 2 });
    if (path.includes("/evidence")) return Response.json({ hasMore: false, items: [finding] });
    if (results && path.endsWith("/results")) return Response.json(results);
    if (path.endsWith("/results"))
      return Response.json(
        current?.revision === 2
          ? [
              finding,
              {
                ...finding,
                id: 50,
                routerId: 90,
                routerName: "Branch",
                inSync: false,
                baselineRevision: 2,
                addedLines: 1,
                removedLines: 1,
                diff: "@@ -5,1 +5,1 @@  /ip firewall filter\nChanged: action\n- add action=[hidden]\n+ add action=[hidden]",
              },
            ]
          : [],
      );
    if (method === "PUT" || method === "POST") {
      if (conflict) return Response.json({ error: "failed" }, { status: 409 });
      current = {
        ...config,
        revision: method === "POST" ? 1 : 3,
        groupId: 2,
        groupName: "Local",
        name: body.name,
      };
      return Response.json(current);
    }
    if (method === "DELETE") {
      current = null;
      return Response.json({ message: "Retired" });
    }
    return Response.json(current ? [current] : []);
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { id: 4, role } } as any}>
        <Drift />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}
afterEach(() => {
  root?.unmount();
  client?.clear();
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  requests.length = 0;
});

it("keeps unknown results distinct and hides baseline management from operators", async () => {
  render("operator");
  await wait(() => expect(text()).toContain("Revision unknown"));
  expect(text()).toContain("Not current");
  expect(text()).toContain("Check needed");
  expect(find("Revision history")).toBeUndefined();
  expect(find("Edit West")).toBeUndefined();
  expect(requests.every((r) => r.method === "GET" && !r.path.includes("/history"))).toBe(true);
});

it("shows the changed device section and masked settings without a live lookup", async () => {
  render("operator");
  await press("View Diff");
  await wait(() => expect(text()).toContain("Changed: action"));
  expect(text()).toContain("/ip firewall filter");
  expect(text()).toContain("−");
  expect(text()).toContain("- add action=[hidden]");
  expect(text()).toContain("+ add action=[hidden]");
  expect(requests.every((r) => r.method === "GET" && !r.path.includes("/backups"))).toBe(true);
});

it("shows when each difference was first found and never uses the check time as a start", async () => {
  const note = "The start is the first check that found the current difference.";
  const startedAt = "2026-11-03T08:15:00.000Z";
  const differs = { ...finding, baselineRevision: 2, inSync: false, addedLines: 1, removedLines: 1 };
  render("operator", false, [
    { ...differs, id: 1, routerName: "Started", driftStartedAt: startedAt },
    { ...differs, id: 2, routerName: "Unknown", driftStartedAt: null },
    { ...differs, id: 3, routerName: "Old check", baselineRevision: null, driftStartedAt: null },
    { ...finding, id: 4, routerName: "Matches", baselineRevision: 2, driftStartedAt: null },
  ]);
  await wait(() => expect(text()).toContain("Matches"));
  const times = () => {
    const at = [...document.querySelectorAll("thead th")].findIndex((h) => h.textContent === "Last Checked");
    return [...document.querySelectorAll("tbody tr")].map((row) => row.children[at].textContent);
  };
  const checked = formatDate(when);
  expect(times()).toEqual([
    `${checked}Drift started ${formatDate(startedAt)}`,
    `${checked}Drift start not recorded`,
    `${checked}Drift start not recorded`,
    checked,
  ]);
  expect(text()).toContain(note);
  // An API that is not updated yet has not said whether a start was saved.
  root.unmount();
  document.body.replaceChildren();
  render("operator", false, [{ ...differs, routerName: "Older API" }]);
  await wait(() => expect(text()).toContain("Older API"));
  expect(times()).toEqual([checked]);
  expect(text()).not.toContain(note);
});

it("previews before save, leaves untouched rules out, and refreshes the revision on success", async () => {
  render();
  await press("Edit West");
  await wait(() => expect(document.querySelectorAll("option")).toHaveLength(3));
  expect(find("Preview changes")?.disabled).toBe(true);
  input("group", "2");
  input("reason", "Move to branch");
  document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
  await wait(() => expect(document.getElementById("baseline-content")).not.toBeNull());
  input("content", "/ip address\nprivate-input");
  await press("Preview changes");
  await wait(() => expect(find("Save revision 3")?.disabled).toBe(false));
  expect(text()).toContain("/ip address");
  expect(text()).not.toContain("private-input");
  expect(requests.some((r) => r.method === "PUT")).toBe(false);
  await press("Back to edit");
  await wait(() => expect(find("Preview changes")).toBeDefined());
  expect(find("Save revision 3")).toBeUndefined();
  await press("Preview changes");
  await press("Save revision 3");
  await wait(() => expect(text()).toContain("West · Revision 3"));
  await wait(() => expect(text()).toContain("No results yet"));
  expect(requests.find((r) => r.method === "PUT")?.body).toEqual({
    name: "West",
    expectedRevision: 2,
    groupId: 2,
    reason: "Move to branch",
    content: "/ip address\nprivate-input",
  });
});

it("requires an export and reason before previewing a new baseline", async () => {
  render();
  await press("New Golden Config");
  await wait(() => expect(document.querySelectorAll("option")).toHaveLength(3));
  input("group", "2");
  input("name", "Local baseline");
  input("content", "/ip address\nprivate-input");
  expect(find("Preview changes")?.disabled).toBe(true);
  input("reason", "Start monitoring");
  await press("Preview changes");
  await wait(() => expect(text()).toContain("Review changes"));
  expect(text()).not.toContain("private-input");
  await press("Save revision 1");
  await wait(() => expect(text()).toContain("Local baseline · Revision 1"));
  expect(requests.filter((r) => r.method === "POST").map((r) => r.path)).toEqual([
    "/api/golden-configs/preview",
    "/api/golden-configs",
  ]);
  expect(requests.find((r) => r.path.endsWith("/preview"))?.body).not.toHaveProperty("expectedRevision");
});

it("does not silently reload or retry a conflicting edit", async () => {
  render("admin", true);
  await press("Edit West");
  await wait(() => expect(document.querySelectorAll("option")).toHaveLength(3));
  input("group", "2");
  input("reason", "New scope");
  await press("Preview changes");
  await press("Save revision 3");
  await wait(() => expect(text()).toContain("Close, refresh and reopen"));
  expect((document.getElementById("baseline-reason") as HTMLInputElement).value).toBe("New scope");
  expect(requests.filter((r) => r.method === "PUT")).toHaveLength(1);
  expect(find("Save revision 3")).toBeUndefined();
});

it("compares the selected pair and retrieves pre-tracking evidence without guessing", async () => {
  render();
  await press("View revisions");
  await wait(() => expect(text()).toContain("Move to branch"));
  await press("Compare revisions");
  await wait(() => expect(text()).toContain("Revision 1 → 2"));
  expect(requests.some((r) => r.path.includes("/comparison?baselineId=9&from=1&to=2"))).toBe(true);
  await press("Revision unknown");
  await wait(() => expect(text()).toContain("Revision unknown · before tracking"));
  expect(requests.some((r) => r.path.includes("/evidence?baselineId=9&revision=0"))).toBe(true);
  expect(requests.every((r) => r.method === "GET")).toBe(true);
});

it("retires only the selected revision and retains the history entry point", async () => {
  render();
  await press("Retire West");
  await wait(() => expect(find("Retire baseline")?.disabled).toBe(true));
  input("reason", "No longer deployed");
  await press("Retire baseline");
  await wait(() => expect(text()).toContain("No active baselines"));
  expect(requests.find((r) => r.method === "DELETE")?.body).toEqual({
    expectedRevision: 2,
    reason: "No longer deployed",
  });
  await press("Revision history");
  await wait(() => expect(text()).toContain("Move to branch"));
});
