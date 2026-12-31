import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Changes from "../src/pages/changes";
import { createTransport } from "../e2e/runbook-transport";

const account = { id: 1, role: "operator", accessRevision: "7" };
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => ({ user: { ...account } }) }));
vi.mock("@/components/confirm-dialog", () => ({ useConfirm: () => vi.fn() }));

let root: Root;
let client: QueryClient;
afterEach(() => {
  root?.unmount();
  client?.clear();
  Object.assign(account, { id: 1, role: "operator", accessRevision: "7" });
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
const action = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === name)!;
const searchBox = () => element<HTMLInputElement>("input[aria-label='Filter by title or change number']").value;
const view = (name: string) => element<HTMLAnchorElement>(`a[href="/changes?view=${name}"]`).click();
function search(value: string) {
  const input = element<HTMLInputElement>("input[aria-label='Filter by title or change number']");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function mount(query: string, transport: (url: URL) => Response | Promise<Response>) {
  history.pushState(null, "", `/changes?${query}`);
  render(transport);
}
function render(transport: (url: URL) => Response | Promise<Response>) {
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
  let asked = "";
  mount("view=History", ({ pathname, searchParams: params }) => {
    if (pathname === "/api/orchestration") {
      asked = params.toString();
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
  search("shift");
  await wait(() => expect(asked).toBe("page=1&q=shift"));
  await wait(() => expect(text()).toContain("#101 ·"));
  action("Older").click();
  await wait(() => expect(text()).toContain("#102 ·"));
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
  expect(searchBox()).toBe("shift");
  expect(text()).toContain("Page 2 · up to 30 records");
  expect(asked).toBe("page=2&q=shift");
});

// 65 changes, newest first. The one titled Night shift is the oldest.
function longHistory() {
  const rows = Array.from({ length: 65 }, (_, i) => ({
    ...row(165 - i),
    title: i === 64 ? "Night shift" : "Morning shift",
    ids: [1, 2],
  }));
  const asked: string[] = [];
  const state = { status: 200, gate: undefined as Promise<void> | undefined };
  async function transport({ pathname, searchParams: params }: URL) {
    if (pathname === "/api/job-templates") return Response.json([]);
    if (pathname === "/api/orchestration/calendar")
      return Response.json({ ...page(1), month: params.get("month"), pages: 1, total: 0, changes: [], counts: Array(31).fill(0) });
    if (pathname !== "/api/orchestration") return Response.json({}, { status: 404 });
    asked.push(params.toString());
    await state.gate;
    if (state.status !== 200) return Response.json({ error: "private error" }, { status: state.status });
    const q = (params.get("q") ?? "").toLowerCase();
    const found = rows.filter((r) => `#${r.id} ${r.title}`.toLowerCase().includes(q));
    const start = (Number(params.get("page")) - 1) * 30;
    return Response.json({ books: [], changes: found.slice(start, start + 30), more: found.length > start + 30 });
  }
  return { asked, state, transport };
}
const shown = () => [...document.querySelectorAll<HTMLElement>("[data-change]")].map((a) => Number(a.dataset.change));
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

it("finds a change beyond the current history page and keeps other views independent", async () => {
  const { asked, state, transport } = longHistory();
  mount("view=History", transport);
  await wait(() => expect(shown()).toHaveLength(30));
  expect(shown()).not.toContain(101);
  action("Older").click();
  await wait(() => expect(shown()[0]).toBe(135));

  // Rows for another search never stay on screen as if they were its results.
  let answer!: () => void;
  state.gate = new Promise((resolve) => (answer = resolve));
  search("NIGHT");
  await wait(() => expect(text()).toContain("Searching change history…"));
  expect(shown()).toEqual([]);
  expect(action("Older")).toBeUndefined();
  await wait(() => expect(asked.at(-1)).toBe("page=1&q=NIGHT"));
  expect(shown()).toEqual([]);
  answer();
  await wait(() => expect(shown()).toEqual([101]));
  expect(action("Older")).toBeUndefined();

  // A search with several pages. Stray spaces are the same search.
  search("morning");
  await wait(() => expect(shown()).toHaveLength(30));
  action("Older").click();
  await wait(() => expect(shown()[0]).toBe(135));
  action("Older").click();
  await wait(() => expect(shown()).toEqual([105, 104, 103, 102]));
  expect(asked.at(-1)).toBe("page=3&q=morning");
  expect(action("Older").disabled).toBe(true);
  const reads = asked.length;
  search("morning ");
  await settle();
  expect(text()).toContain("Page 3 · up to 30 records");
  expect(asked).toHaveLength(reads);

  // Library and Calendar start with their own empty search.
  view("Library");
  await wait(() => expect(text()).toContain("Create your first runbook"));
  expect(searchBox()).toBe("");
  search("library text");
  view("Calendar");
  await wait(() => expect(text()).toContain("No changes start this month."));
  expect(searchBox()).toBe("");
  view("History");
  await wait(() => expect(shown()).toEqual([105, 104, 103, 102]));
  expect(searchBox()).toBe("morning ");

  // Clearing starts again at the newest changes.
  search("");
  await wait(() => expect(shown()[0]).toBe(165));
  expect(text()).toContain("Page 1 · up to 30 records");
  expect(asked.some((q) => q.includes("library"))).toBe(false);
  expect(location.search).toBe("?view=History");
});

it("tells no matches from a failed history read, and drops a search when access changes", async () => {
  const { asked, state, transport } = longHistory();
  mount("view=History", transport);
  await wait(() => expect(shown()).toHaveLength(30));
  search("nothing like this");
  await wait(() => expect(text()).toContain("No matching changes."));
  expect(document.querySelector("[role=alert]")).toBeNull();

  const failed = () => {
    expect(element("[role=alert]").textContent).toBe("Could not load change history. Try again.");
    expect(text()).not.toMatch(/No matching|private error/);
    expect(shown()).toEqual([]);
    expect(action("Older")).toBeUndefined();
  };
  state.status = 500;
  search("night");
  await wait(failed);
  expect(searchBox()).toBe("night");
  state.status = 200;
  action("Retry").click();
  await wait(() => expect(shown()).toEqual([101]));
  // A refused refresh hides rows that were already on screen.
  state.status = 403;
  await client.invalidateQueries({ queryKey: ["runbooks"] });
  await wait(failed);

  // Another account or changed access starts without the earlier search or rows.
  state.status = 200;
  state.gate = new Promise(() => {});
  for (const as of [{ accessRevision: "8" }, { id: 2 }]) {
    Object.assign(account, as);
    root.render(
      <QueryClientProvider client={client}>
        <Changes />
      </QueryClientProvider>,
    );
    await wait(() => expect(searchBox()).toBe(""));
    expect(shown()).toEqual([]);
    await wait(() => expect(asked.at(-1)).toBe("page=1"));
    search("night");
    await wait(() => expect(asked.at(-1)).toBe("page=1&q=night"));
  }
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

const link = (name: string) => [...document.querySelectorAll("a")].find((a) => a.textContent === name);

// 62 starts on March 31, 2030 across three pages, with change #4 on the second.
// `rows` can change between visits, as the real calendar does.
function busyDay() {
  const fleet = createTransport("pending");
  const requests: Record<string, string>[] = [];
  const state = {
    rows: [...Array.from({ length: 40 }, (_, i) => row(i + 101)), row(4), ...Array.from({ length: 21 }, (_, i) => row(i + 201))],
    status: 200,
    gate: undefined as Promise<void> | undefined,
  };
  async function transport({ pathname, searchParams }: URL) {
    if (pathname === "/api/orchestration")
      return Response.json({ books: [], changes: [{ ...row(4), ids: [1] }], more: false });
    if (pathname !== "/api/orchestration/calendar") {
      const reply = await fleet.respond("requester", "GET", pathname);
      if (reply === "dropped") throw Error("No reply");
      return Response.json(reply.json, { status: reply.status });
    }
    const request = Object.fromEntries(searchParams);
    requests.push(request);
    await state.gate;
    if (state.status !== 200) return Response.json({ error: "private error" }, { status: state.status });
    const { rows } = state;
    const busy = request.focus || request.month === "2030-03";
    const day = request.focus ? 31 : Number(request.day) || undefined;
    const found = busy && (!day || day === 31) ? rows : [];
    const pages = Math.max(1, Math.ceil(found.length / 30));
    const at = request.focus
      ? Math.floor(rows.findIndex((r) => r.id === Number(request.focus)) / 30) + 1
      : Math.min(Number(request.page), pages);
    return Response.json({
      month: request.focus ? "2030-03" : request.month,
      day,
      page: at,
      pages,
      total: found.length,
      counts: [...Array(30).fill(0), busy ? rows.length : 0],
      changes: found.slice((at - 1) * 30, at * 30),
    });
  }
  return { requests, state, transport };
}
const place = (view: object, scope = "1:operator:7") => ({
  sshPosition: 4,
  changeCalendar: { scope, selection: { month: "2030-03", day: 31, page: 2 }, q: "shift", ...view },
});
const isDay31 = () => {
  expect(document.querySelector("h2")?.textContent).toContain("March 2030");
  expect(element('button[aria-pressed="true"]').getAttribute("aria-label")).toMatch(/^Day 31,/);
  expect(searchBox()).toBe("shift");
};

it("returns from a record to the same day, filter, page and row, loading it again each time", async () => {
  const { requests, state, transport } = busyDay();
  // Starts from another visit's entry, then moves to a busy day by hand.
  history.pushState(place({ selection: { month: "2030-02", page: 1 }, q: "" }), "", "/changes?view=Calendar");
  render(transport);
  await wait(() => expect(text()).toContain("No changes start this month."));
  click("Next month");
  await wait(() => expect(text()).toContain("Full month · 62 changes"));
  click("Day 31, 62 changes");
  await wait(() => expect(text()).toContain("Day 31 · 62 changes"));
  search("shift");
  await wait(() => expect(requests.at(-1)?.q).toBe("shift"));
  await wait(() => expect(text()).toContain("Page 1 of 3"));
  click("Next page");
  await wait(() => expect(text()).toContain("Page 2 of 3"));
  element<HTMLAnchorElement>('a[href="/changes/4"]').click();

  for (const back of [() => link("← Back to calendar")!.click(), () => history.back()]) {
    await wait(() => expect(document.querySelector("h2")?.textContent).toContain("#4 · Branch names v1"));
    expect(location.href).not.toContain("shift");
    expect(link("← Change history")).toBeTruthy();
    // Nothing from the first visit may show before the new answer.
    let answer!: () => void;
    state.gate = new Promise((resolve) => (answer = resolve));
    const before = requests.length;
    back();
    await wait(() => expect(text()).toContain("Loading change calendar…"));
    expect(document.querySelector("[data-change], button[aria-label^='Day']")).toBeNull();
    await wait(() => expect(requests.length).toBe(before + 1));
    expect(requests.at(-1)).toMatchObject({ month: "2030-03", day: "31", page: "2", q: "shift" });
    answer();
    state.gate = undefined;
    await wait(() => expect(document.activeElement?.getAttribute("href")).toBe("/changes/4"));
    isDay31();
    expect(text()).toContain("Page 2 of 3");
    expect(location.pathname + location.search).toBe("/changes?view=Calendar");
    expect(history.state.sshPosition).toBe(4);
    history.forward();
  }
  await wait(() => expect(link("← Back to calendar")).toBeTruthy());
});

it("keeps the day and filter when its results moved, emptied or were refused", async () => {
  const { requests, state, transport } = busyDay();
  const everything = state.rows;
  // Fewer pages than before: the server answers with the last one.
  state.rows = everything.slice(0, 5);
  history.pushState(place({ opened: 4 }), "", "/changes?view=Calendar");
  render(transport);
  await wait(() => expect(text()).toContain("Day 31 · 5 changes"));
  isDay31();
  expect(document.activeElement).toBe(document.body);
  root.unmount();

  state.rows = [];
  history.pushState(place({ opened: 4 }), "", "/changes?view=Calendar");
  render(transport);
  await wait(() => expect(text()).toContain("No matching changes."));
  isDay31();
  expect(document.activeElement).toBe(document.body);
  root.unmount();

  state.status = 403;
  history.pushState(place({ opened: 4 }), "", "/changes?view=Calendar");
  render(transport);
  await wait(() => expect(text()).toContain("This calendar or linked change is unavailable."));
  expect(text()).not.toContain("private error");
  expect(document.querySelector("[data-change], button[aria-label^='Day']")).toBeNull();
  // Access is back. The row is still the one to return to.
  Object.assign(state, { status: 200, rows: everything });
  [...document.querySelectorAll("button")].find((b) => b.textContent === "Retry")!.click();
  await wait(() => expect(document.activeElement?.getAttribute("href")).toBe("/changes/4"));
  expect(requests.every((r) => r.q === "shift" && r.day === "31")).toBe(true);
});

it("starts clean for another account, changed access or a damaged entry", async () => {
  const { requests, transport } = busyDay();
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const damaged = { month: "2030-3", day: 31, page: 2 };
  for (const [state, as] of [
    [place({ opened: 4 }), { id: 2 }],
    [place({ opened: 4 }), { accessRevision: "8" }],
    [place({ opened: 4 }), { role: "admin" }],
    [place({ selection: damaged }), {}],
    [place({ q: { nested: true } }), {}],
    [{ changeCalendar: "text" }, {}],
  ] as const) {
    Object.assign(account, { id: 1, role: "operator", accessRevision: "7" }, as);
    requests.length = 0;
    history.pushState(state, "", "/changes?view=Calendar");
    render(transport);
    await wait(() => expect(text()).toContain("No changes start this month."));
    const { zone: _, ...asked } = requests[0];
    expect([requests.length, asked, searchBox()], JSON.stringify(state)).toEqual([1, { month, page: "1" }, ""]);
    expect(document.activeElement).toBe(document.body);
    // The earlier search text does not stay behind in this entry.
    await wait(() => expect(JSON.stringify(history.state)).not.toMatch(/shift|nested|text/));
    root.unmount();
  }
});

it("returns to an overlap link, and leaves direct and History visits as they were", async () => {
  const { requests, transport } = busyDay();
  mount("view=Calendar&focus=135", transport);
  await wait(() => expect(text()).toContain("Page 2 of 3"));
  const linked = () => element('a[aria-current="true"]').getAttribute("href");
  expect(linked()).toBe("/changes/135");
  element<HTMLAnchorElement>('a[href="/changes/4"]').click();
  await wait(() => expect(link("← Back to calendar")).toBeTruthy());
  link("← Back to calendar")!.click();
  // Still the linked change's own day, with the row that was opened.
  await wait(() => expect(document.activeElement?.getAttribute("href")).toBe("/changes/4"));
  expect(linked()).toBe("/changes/135");
  expect(requests.at(-1)).toMatchObject({ focus: "135" });
  expect(requests.at(-1)).not.toHaveProperty("month");
  expect(location.search).toBe("?view=Calendar&focus=135");

  view("History");
  await wait(() => {
    expect(document.querySelector('section[aria-label="Change calendar"]')).toBeNull();
    expect(document.querySelector('a[href="/changes/4"]')).toBeTruthy();
  });
  element<HTMLAnchorElement>('a[href="/changes/4"]').click();
  await wait(() => expect(text()).toContain("#4 · Branch names v1"));
  expect(link("← Back to calendar")).toBeUndefined();
  root.unmount();
  history.pushState(null, "", "/changes/4");
  render(transport);
  await wait(() => expect(link("← Change history")).toBeTruthy());
  expect(link("← Back to calendar")).toBeUndefined();
  // A record that can no longer be read still leads back to its calendar.
  root.unmount();
  history.pushState({ fromCalendar: true }, "", "/changes/99");
  render((url) => (url.pathname.endsWith("/99") ? Response.json({}, { status: 403 }) : transport(url)));
  await wait(() => expect(text()).toContain("This change is unavailable."));
  expect(link("← Back to calendar")).toBeTruthy();
});

it("keeps two calendar visits apart and never writes to another page's entry", async () => {
  const { transport } = busyDay();
  history.pushState(place({ q: "", selection: { month: "2030-03", page: 1 } }), "", "/changes?view=Calendar");
  render(transport);
  await wait(() => expect(text()).toContain("Full month · 62 changes"));
  const day = () => document.querySelector('button[aria-pressed="true"]')?.getAttribute("aria-label");
  view("Calendar");
  await wait(() => expect(history.state?.changeCalendar?.selection.month).toBe("2030-03"));
  click("Day 31, 62 changes");
  await wait(() => expect(history.state?.changeCalendar?.selection.day).toBe(31));
  history.back();
  await wait(() => expect(text()).toContain("Full month · 62 changes"));
  expect(day()).toBeUndefined();
  history.forward();
  await wait(() => expect(day()).toBe("Day 31, 62 changes"));
  click("Day 2, 0 changes");
  view("History");
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(history.state?.changeCalendar).toBeUndefined();
});
