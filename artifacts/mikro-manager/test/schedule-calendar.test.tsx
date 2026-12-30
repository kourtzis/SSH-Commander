import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SchedulerList from "../src/pages/scheduler";

vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ user: { id: 4, role: "operator", accessRevision: 1 } }),
}));
vi.mock("@/components/confirm-dialog", () => ({ useConfirm: () => vi.fn() }));

let root: Root;
let client: QueryClient;
afterEach(() => {
  root?.unmount();
  client?.clear();
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
});
function type(label: string, value: string) {
  const input = [...document.querySelectorAll("input")].find(
    (node) => node.labels?.[0]?.textContent?.includes(label) || node.placeholder === label,
  );
  if (!input) throw Error(`Missing field ${label}`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return input;
}
const wait = (check: () => void) => vi.waitFor(check, { timeout: 4000, interval: 20 });
const text = () => document.body.textContent ?? "";
function button(selector: string) {
  const node = document.querySelector<HTMLButtonElement>(`button[${selector}]`);
  if (!node) throw Error(`Missing button ${selector}`);
  return node;
}
const day = (n: number) => button(`data-testid="calendar-day-${n}"`);
const named = (label: string) => button(`aria-label="${label}"`);
function mount(reply: (p: URLSearchParams) => Response | Promise<Response>) {
  const requests: URL[] = [];
  localStorage.setItem("scheduler.view", "calendar");
  vi.stubGlobal("fetch", (path: string) => {
    const url = new URL(path, location.origin);
    requests.push(url);
    return url.pathname.endsWith("/calendar") ? reply(url.searchParams) : Response.json([]);
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root.render(
    <QueryClientProvider client={client}>
      <SchedulerList />
    </QueryClientProvider>,
  );
  return requests;
}
function response(p: URLSearchParams, empty = false) {
  const year = Number(p.get("year")),
    month = Number(p.get("month")),
    day = Number(p.get("day")),
    page = Number(p.get("page"));
  const counts = Array<number>(new Date(year, month, 0).getDate()).fill(0);
  if (!empty) counts[day - 1] = 31;
  const entries = empty
    ? []
    : Array.from({ length: page === 1 ? 30 : 1 }, (_, i) => ({
        scheduleId: i + 1,
        scheduleName: page === 1 ? "Early starts" : "Last start",
        jobName: "Status",
        datetime: new Date(year, month - 1, day, 1, i).toISOString(),
        windowOpen: page === 1,
        window: { days: [0, 1], start: "22:00", end: "04:00", zone: "Europe/Athens" },
      }));
  return Response.json({
    year,
    month,
    day,
    page,
    pages: empty ? 1 : 2,
    pageSize: 30,
    zone: p.get("zone"),
    schedulerZone: "UTC",
    counts,
    total: counts[day - 1],
    dayTotal: counts[day - 1],
    entries,
  });
}

it("loads only one local date, browses pages and switches back to the preserved list", async () => {
  const requests = mount((p) => response(p));
  await wait(() => expect(text()).toContain("1–30 of 31 runs"));
  expect(requests).toHaveLength(1);
  expect(requests[0].searchParams.get("zone")).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(text()).toContain("Inside window");
  expect(named("Previous page").disabled).toBe(true);
  expect(named("History for Early starts")).toBeTruthy();
  named("Next page").click();
  await wait(() => expect(text()).toContain("31–31 of 31 runs"));
  expect(text()).toContain("Outside window");
  expect(text()).not.toContain("Early starts");
  expect(document.querySelectorAll("time")).toHaveLength(1);
  expect(named("Last page").disabled).toBe(true);
  named("First page").click();
  await wait(() => expect(text()).toContain("Early starts"));
  named("Next month").click();
  await wait(() => expect(day(1).getAttribute("aria-label")).toContain("31 runs"));
  expect(requests.at(-1)?.searchParams.get("day")).toBe("1");
  day(1).focus();
  day(1).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  expect(document.activeElement).toBe(day(8));
  day(8).click();
  await wait(() => expect(day(8).getAttribute("aria-label")).toContain("31 runs"));
  expect(requests.at(-1)?.searchParams.get("page")).toBe("1");
  expect(day(8).getAttribute("aria-pressed")).toBe("true");
  named("Previous month").click();
  await wait(() => expect(day(1).getAttribute("aria-label")).toContain("31 runs"));
  button('data-testid="scheduler-view-toggle"').click();
  await wait(() => expect(requests.some((u) => u.pathname.endsWith("/jobs"))).toBe(true));
  expect(localStorage.getItem("scheduler.view")).toBe("list");
  expect(document.querySelector("[data-testid='calendar-month-title']")).toBeNull();
});

it("never presents a failed load as an empty month and retries the same day", async () => {
  let retry = false;
  const requests = mount((p) =>
    retry ? response(p, true) : Response.json({ error: "private reason" }, { status: 503 }),
  );
  await wait(() => expect(text()).toContain("Could not load the complete calendar"));
  expect(text()).not.toMatch(/No upcoming|private reason/);
  retry = true;
  const retryButton = document.querySelector<HTMLButtonElement>("[role='alert'] button");
  expect(retryButton?.textContent).toBe("Retry");
  retryButton?.click();
  await wait(() => expect(text()).toContain("No upcoming runs on this day."));
  expect(requests[0].href).toBe(requests[1].href);
  expect(document.querySelector("[role='alert']")).toBeNull();
});

it("searches the whole month, keeps the search across dates and starts at page one", async () => {
  let gate: Promise<void> | undefined;
  const requests = mount(async (p) => {
    await gate;
    return response(p, p.get("q") === "nothing");
  });
  const calls = () => requests.filter((u) => u.pathname.endsWith("/calendar"));
  const asked = () => Object.fromEntries(calls().at(-1)!.searchParams);
  await wait(() => expect(text()).toContain("1–30 of 31 runs"));
  expect(asked()).not.toHaveProperty("q");
  expect(text()).not.toContain("Clear search");
  named("Next page").click();
  await wait(() => expect(text()).toContain("31–31 of 31 runs"));

  // One request for the finished text. Old counts are gone while it loads.
  const before = calls().length;
  let answer!: () => void;
  gate = new Promise((resolve) => (answer = resolve));
  const field = "Find a schedule or job in this month";
  type(field, "50%");
  type(field, "  50% _A+B ");
  await wait(() => expect(text()).toContain("Loading upcoming runs…"));
  expect(text()).not.toMatch(/\d runs|Last start/);
  expect(document.querySelector("[data-testid^='calendar-day-'][aria-label*='run']")).toBeNull();
  await wait(() => expect(calls()).toHaveLength(before + 1));
  expect(asked()).toMatchObject({ q: "50% _A+B", page: "1" });
  expect(text()).not.toMatch(/\d runs|Last start/);
  answer();
  gate = undefined;
  await wait(() => expect(text()).toContain("1–30 of 31 matching runs"));
  expect(text()).toContain("31 matching runs upcoming in");
  expect(location.href).not.toContain("50");

  named("Next page").click();
  await wait(() => expect(text()).toContain("31–31 of 31 matching runs"));
  expect(asked()).toMatchObject({ q: "50% _A+B", page: "2" });
  named("Next month").click();
  await wait(() => expect(day(1).getAttribute("aria-label")).toContain("31 matching runs"));
  expect(asked()).toMatchObject({ q: "50% _A+B", page: "1", day: "1" });
  day(9).click();
  await wait(() => expect(day(9).getAttribute("aria-label")).toContain("31 matching runs"));
  expect(asked()).toMatchObject({ q: "50% _A+B", page: "1", day: "9" });
  [...document.querySelectorAll("button")].find((b) => b.textContent === "Today")!.click();
  await wait(() => expect(asked().day).toBe(String(new Date().getDate())));
  expect(asked().q).toBe("50% _A+B");

  const input = type(field, "nothing");
  await wait(() => expect(text()).toContain("match “nothing”."));
  expect(text()).toContain("No matching runs on this day. Try part of the name, or another month.");
  [...document.querySelectorAll("button")].find((b) => b.textContent === "Clear search")!.click();
  await wait(() => expect(text()).toContain("1–30 of 31 runs"));
  expect(asked()).not.toHaveProperty("q");
  expect([input.value, document.activeElement]).toEqual(["", input]);
  // The list keeps its own, separate filter.
  type(field, "Early");
  button('data-testid="scheduler-view-toggle"').click();
  await wait(() => expect(document.querySelector("input")?.placeholder).toBe("Search schedules..."));
  expect(document.querySelector("input")!.value).toBe("");
  type("Search schedules...", "list only");
  button('data-testid="scheduler-view-toggle"').click();
  await wait(() => expect(text()).toContain("1–30 of 31 runs"));
  expect(asked()).not.toHaveProperty("q");
  expect(document.querySelector("input")!.value).toBe("");
});
