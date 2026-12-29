import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Changes from "../src/pages/changes";

vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ user: { id: 1, role: "operator", accessRevision: 7 } }),
}));

let root: Root;
let client: QueryClient;
afterEach(() => {
  root?.unmount();
  client?.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const wait = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 25 });
const text = () => document.body.textContent ?? "";
function element<T extends HTMLElement = HTMLButtonElement>(selector: string) {
  const found = document.querySelector<T>(selector);
  if (!found) throw Error(`Missing ${selector}`);
  return found;
}
const click = (label: string) => element(`button[aria-label="${label}"]`).click();
const view = (name: string) => element<HTMLAnchorElement>(`a[href="/changes?view=${name}"]`).click();
function search(value: string) {
  const input = element<HTMLInputElement>("input[aria-label='Filter by title or change number']");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function mount(query: string, transport: (url: URL) => Response | Promise<Response>) {
  history.replaceState(null, "", `/changes?${query}`);
  vi.stubGlobal("fetch", (url: string) => transport(new URL(url, location.origin)));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30000 } } });
  root.render(
    <QueryClientProvider client={client}>
      <Changes />
    </QueryClientProvider>,
  );
}
const row = (id: number) => ({
  id,
  title: id === 31 ? "Night shift" : "Morning shift",
  version: 1,
  state: "scheduled",
  paused: false,
  deviceCount: 2,
  due: new Date(2030, 2, 31, 12).toISOString(),
});
const page = (n: number, day?: number) => ({
  month: "2030-03",
  day,
  page: n,
  pages: 2,
  total: 31,
  counts: [...Array(30).fill(0), 31],
  changes: n === 1 ? Array.from({ length: 30 }, (_, i) => row(i + 1)) : [row(31)],
});

it("keeps history on its own page when browsing and searching a busy local day", async () => {
  vi.stubGlobal("innerWidth", 768);
  const requests: URLSearchParams[] = [];
  mount("view=History", ({ pathname, searchParams: params }) => {
    if (pathname === "/api/orchestration") {
      const n = Number(params.get("page"));
      return Response.json({ books: [], changes: [{ ...row(100 + n), ids: [1, 2] }], more: n === 1 });
    }
    if (pathname !== "/api/orchestration/calendar") return Response.json([], { status: 500 });
    requests.push(params);
    const n = Number(params.get("page"));
    const day = Number(params.get("day")) || undefined;
    if (params.has("q"))
      return Response.json({
        ...page(1, day),
        month: params.get("month"),
        counts: [...Array(30).fill(0), 1],
        pages: 1,
        total: 1,
        changes: [row(31)],
      });
    if (day === 2)
      return Response.json({ ...page(1, day), month: params.get("month"), pages: 1, total: 0, changes: [] });
    return Response.json({ ...page(n, day), month: params.get("month") });
  });
  await wait(() => expect(text()).toContain("#101 ·"));
  const action = (name: string) =>
    [...document.querySelectorAll("button")].find((b) => b.textContent === name)!;
  action("Older").click();
  await wait(() => expect(text()).toContain("#102 ·"));
  search("102");
  view("Calendar");
  await wait(() => expect(text()).toContain("Full month · 31 changes"));
  expect(requests.at(-1)?.get("zone")).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(requests.at(-1)?.has("q")).toBe(false);
  click("Next page");
  await wait(() => expect(text()).toContain("#31 ·"));
  click("Day 31, 31 changes");
  await wait(() => expect(text()).toContain("Day 31 · 31 changes"));
  expect(requests.at(-1)?.get("page")).toBe("1");
  click("Next page");
  await wait(() => expect(text()).toContain("Page 2 of 2"));
  expect(requests.at(-1)?.get("day")).toBe("31");
  expect(element('a[href="/changes/31"]').textContent).toContain("Night shift");
  search("Night");
  await wait(() => expect(text()).toContain("Day 31 · 1 change"));
  expect(Object.fromEntries(requests.at(-1)!)).toMatchObject({ page: "1", day: "31", q: "Night" });
  expect(element('button[aria-label="Day 31, 1 change"]').getAttribute("aria-pressed")).toBe("true");
  search("");
  await wait(() => expect(text()).toContain("Day 31 · 31 changes"));
  click("Next page");
  await wait(() => expect(text()).toContain("Page 2 of 2"));
  action("Show full month").click();
  await wait(() => expect(text()).toContain("Full month · 31 changes"));
  expect(requests.at(-1)?.get("page")).toBe("1");
  expect(requests.at(-1)?.has("day")).toBe(false);
  click("Day 2, 0 changes");
  await wait(() => expect(text()).toContain("No changes start on this day."));
  click("Day 2, 0 changes");
  await wait(() => expect(text()).toContain("Full month · 31 changes"));
  click("Day 31, 31 changes");
  await wait(() => expect(text()).toContain("Day 31 · 31 changes"));
  click("Next page");
  await wait(() => expect(text()).toContain("Page 2 of 2"));
  const previous = requests.at(-1)!.get("month");
  click("Next month");
  await wait(() => expect(text()).toContain("Full month · 31 changes"));
  expect(requests.at(-1)?.get("month")).not.toBe(previous);
  expect(requests.at(-1)?.get("page")).toBe("1");
  expect(requests.at(-1)?.has("day")).toBe(false);
  view("History");
  await wait(() => expect(text()).toContain("#102 ·"));
  expect(element<HTMLInputElement>("input").value).toBe("102");
  expect(text()).toContain("Page 2 · up to 30 records");
});

it("does not display stale counts or links after a denied refresh, and retries a failed read", async () => {
  let finish!: (r: Response) => void;
  let denied = false;
  const calls: string[] = [];
  mount("view=Calendar&focus=31", ({ pathname, searchParams }) => {
    calls.push(pathname);
    if (calls.length === 1)
      return new Promise((resolve) => {
        finish = resolve;
      });
    if (denied) return Response.json({ error: "private error" }, { status: 403 });
    if (searchParams.has("focus")) return Response.json(page(2, 31));
    return Response.json({
      ...page(1),
      month: searchParams.get("month"),
      counts: Array(31).fill(0),
      changes: [],
      pages: 1,
      total: 0,
    });
  });
  await wait(() => expect(text()).toContain("Loading change calendar"));
  expect(calls).toEqual(["/api/orchestration/calendar"]);
  finish(Response.json({ error: "internal error" }, { status: 500 }));
  await wait(() => expect(text()).toContain("Could not load the change calendar"));
  expect(text()).not.toContain("internal error");
  element("section button").click();
  await wait(() => expect(text()).toContain("#31 · Night shift"));
  expect(element('a[aria-current="true"]').getAttribute("href")).toBe("/changes/31");
  expect(element('button[aria-pressed="true"]').getAttribute("aria-label")).toBe("Day 31, 31 changes");
  expect(text()).toContain("Page 2 of 2");
  denied = true;
  await client.invalidateQueries({ queryKey: ["change-calendar"] });
  await wait(() => expect(text()).toContain("unavailable"));
  expect(document.querySelector('button[aria-label^="Day"]')).toBeNull();
  expect(document.querySelector('a[href="/changes/31"]')).toBeNull();
  expect(text()).not.toContain("private error");
  denied = false;
  [...document.querySelectorAll("button")].find((b) => b.textContent === "Open current month")!.click();
  await wait(() => expect(text()).toContain("No changes start this month."));
});
