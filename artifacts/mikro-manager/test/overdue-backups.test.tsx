import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route } from "wouter";
import { AttentionList } from "@/components/fleet/health-lists";

const wait = (fn: () => void) => vi.waitFor(fn, { interval: 20, timeout: 4000 });
const text = () => document.querySelector("main")?.textContent ?? "";
// Headings and device names in the order that they are on the page.
const outline = () =>
  [...document.querySelectorAll("main h2, main a > p:first-child")].map((el) => el.textContent);
const button = (name: string) =>
  [...document.querySelectorAll("main button")].find((b) => b.textContent?.trim() === name) as HTMLButtonElement;
const byAge = "Oldest last successful capture first, then name.";
const byName = "Sorted by name. The date shown is when the device was added, not a backup.";

type Row = { title: string; at: string; neverBackedUp?: boolean };
let root: Root;
let requests: string[];
function open(path: string, rows: Row[]) {
  requests = [];
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("fetch", async (url: string) => {
    const params = new URL(url, location.origin).searchParams;
    requests.push(params.toString());
    const offset = Number(params.get("offset"));
    const kind = params.get("kind");
    const items = rows.slice(offset, offset + 25).map((row, i) => ({
      key: `${kind}:${offset + i}`,
      kind,
      detail: row.neverBackedUp ? "No successful backup · added" : "Last successful backup",
      href: "/backups?device=1",
      ...row,
    }));
    return Response.json({ items, total: rows.length, unread: rows.length });
  });
  history.replaceState(null, "", path);
  root = createRoot(document.body.appendChild(document.createElement("main")));
  root.render(
    <QueryClientProvider client={new QueryClient()}>
      <Route path="/attention/:kind" component={AttentionList} />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  root?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const late = (n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({
    title: `Late ${i + 1}`,
    at: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    neverBackedUp: false,
  }));
const added = (n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({ title: `New ${i + 1}`, at: "2020-05-05T12:00:00Z", neverBackedUp: true }));
const titles = (rows: Row[], from = 0, to?: number) => rows.slice(from, to).map((row) => row.title);

it("says which order is used and separates devices that were never backed up on every page", async () => {
  const rows = [...late(27), ...added(25)];
  open("/attention/backups?days=7", rows);
  await wait(() => expect(text()).toContain("Overdue backups (52)"));
  // The server ranks and pages. The browser shows its rows as they come.
  expect(outline()).toEqual(["Overdue", ...titles(rows, 0, 25)]);
  expect(text()).toContain(byAge);
  expect(text()).toContain("Devices that were never backed up come after these.");
  expect(text()).not.toContain(byName);
  expect(text()).toContain("1–25 of 52");
  button("Next").click();
  await wait(() => expect(text()).toContain("26–50 of 52"));
  expect(outline()).toEqual(["Overdue", "Late 26", "Late 27", "Never backed up", ...titles(rows, 27, 50)]);
  expect(text()).toContain(byAge);
  expect(text()).toContain(byName);
  expect(text()).toContain("No successful backup · added · May 5, 2020");
  button("Next").click();
  await wait(() => expect(text()).toContain("51–52 of 52"));
  expect(outline()).toEqual(["Never backed up", "New 24", "New 25"]);
  expect(text()).not.toContain(byAge);
  expect(button("Next").disabled).toBe(true);
  expect(requests).toEqual([0, 25, 50].map((offset) => `kind=backups&days=7&offset=${offset}`));
});

it("describes no order that the server did not send", async () => {
  const plain = late(2).map(({ title, at }) => ({ title, at }));
  // Another kind, and a server from before this order existed.
  for (const kind of ["outages", "backups"]) {
    open(`/attention/${kind}?days=7`, plain);
    await wait(() => expect(text()).toContain("(2)"));
    expect(outline()).toEqual(titles(plain));
    expect(text()).not.toMatch(/capture first|Sorted by name/);
    root.unmount();
    document.body.replaceChildren();
  }
  open("/attention/backups?days=7", []);
  await wait(() => expect(text()).toContain("Nothing on this page."));
  expect(outline()).toEqual([]);
});
