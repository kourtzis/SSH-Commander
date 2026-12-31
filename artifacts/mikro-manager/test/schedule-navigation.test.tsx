import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";

let root: Root;
const wait = (check: () => void) => vi.waitFor(check, { interval: 20, timeout: 6000 });
const dialog = () => document.querySelector('[role="alertdialog"]');
const main = () => document.querySelector("main")!;
const nameField = () => document.querySelector<HTMLInputElement>('main input[placeholder^="e.g."]')!;
const input = (type: string) => document.querySelector<HTMLInputElement>(`main input[type="${type}"]`)!;
const link = (path: string) => document.querySelector<HTMLAnchorElement>(`nav a[href="${path}"]`)!;
function button(label: string) {
  const all = [...document.querySelectorAll("button")];
  const found = all.find((b) => b.textContent?.trim() === label) ?? all.find((b) => b.textContent?.trim().startsWith(label));
  if (!found) throw Error(`Button missing: ${label}`);
  return found;
}
function type(field: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLInputElement ? "input" : "change", { bubbles: true }));
}
// Chosen days, from the only styling that tells them apart.
const days = () =>
  ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].filter((d) => button(d).className.includes("bg-primary "));
const warnsOnReload = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const dirty = (expected: boolean) => wait(() => expect(warnsOnReload()).toBe(expected));
const answer = async (label: string) => {
  await wait(() => expect(dialog()?.textContent).toContain("Discard"));
  button(label).click();
  await wait(() => expect(dialog()).toBeNull());
};

afterEach(() => {
  root?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const blank = {
  scheduledAt: null, intervalMinutes: null, daysOfWeek: null, timeOfDay: null, dayOfMonth: null,
  monthlyMode: null, nthWeek: null, nthWeekday: null, nextRunAt: null, lastRunAt: null,
  enabled: true, runCount: 0, createdBy: 1, createdAt: "2026-12-01T12:00:00Z",
};

// Mount the real routes with isolated data. Nothing reaches a scheduler.
async function mount(path: string, broken = false) {
  vi.resetModules();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("innerWidth", 1280);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const job = (id: number, name: string) => ({
    id, name, status: "scheduled", createdAt: "2026-12-01T12:00:00Z", targetRouterIds: [1], targetGroupIds: [], tasks: [],
  });
  const schedules: Record<number, Record<string, unknown>> = {
    3: { ...blank, id: 3, name: "Weekly check", jobId: 7, type: "weekly", daysOfWeek: [5, 1], timeOfDay: "21:30" },
    4: { ...blank, id: 4, name: "Once only", jobId: 8, type: "once", scheduledAt: "2030-05-06T07:08:09Z" },
  };
  const server = {
    signedIn: true,
    writes: [] as string[],
    bodies: [] as Record<string, unknown>[],
    reject: false,
    hold: null as Promise<void> | null,
  };
  vi.stubGlobal("fetch", async (raw: string, options?: RequestInit) => {
    const key = new URL(raw, location.origin).pathname;
    const id = Number(key.split("/")[3]);
    if (key === "/api/auth/me")
      return server.signedIn
        ? Response.json({ id: 1, username: "manager", role: "admin", createdAt: "2026-12-01T12:00:00Z" })
        : Response.json({ error: "Signed out" }, { status: 401 });
    if (options?.method && options.method !== "GET" && (key.startsWith("/api/schedules") || key === "/api/auth/logout")) {
      server.writes.push(`${options.method} ${key}`);
      if (server.hold) await server.hold;
      if (server.reject) return Response.json({ error: "Not saved" }, { status: 400 });
      if (key === "/api/auth/logout") {
        server.signedIn = false;
        return Response.json({ message: "Logged out" });
      }
      const body = JSON.parse(String(options.body));
      server.bodies.push(body);
      const saved = { ...schedules[id || 5], ...blank, id: id || 5, ...body };
      schedules[saved.id] = saved;
      return Response.json(saved);
    }
    if (key === "/api/jobs") return Response.json([job(7, "Example job"), job(8, "Other job")]);
    if (key === "/api/schedules") return Response.json(Object.values(schedules));
    if (key.startsWith("/api/schedules/") && id)
      return broken ? Response.json({ error: "private" }, { status: 404 }) : Response.json(schedules[id]);
    if (key === "/api/fleet/inbox") return Response.json({ items: [], unread: 0 });
    return Response.json([]);
  });
  history.replaceState(null, "", "/scheduler");
  history.pushState(null, "", path);
  const { default: App } = await import("../src/App");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<App />);
  return server;
}

it("starts clean from a preset job, and keeps every choice and the focus after Stay", async () => {
  const { writes } = await mount("/scheduler/new?jobId=7");
  await wait(() => expect(nameField()?.value).toBe("Schedule: Example job"));
  const select = document.querySelector<HTMLSelectElement>("main select")!;
  expect(select.value).toBe("7");
  expect(warnsOnReload()).toBe(false);
  // A cleared suggestion is an edit and must not come back.
  type(nameField(), "");
  await dirty(true);
  expect(nameField().value).toBe("");
  type(nameField(), "Schedule: Example job");
  await dirty(false);
  type(input("datetime-local"), "2030-01-02T03:04");
  await dirty(true);
  type(select, "8");
  button("Recurring").click();
  await wait(() => expect(button("Weekly")).toBeTruthy());
  button("Weekly").click();
  await wait(() => expect(days()).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri"]));
  button("Sat").click();
  button("Mon").click();
  type(input("time"), "23:45");
  input("time").focus();
  const before = history.length;
  history.back();
  await wait(() => expect(document.activeElement).toBe(button("Stay")));
  expect(dialog()?.textContent).toContain("Discard unsaved schedule changes?");
  expect(dialog()?.textContent).toContain("Saved jobs and schedules stay as they are.");
  await answer("Stay");
  await wait(() => expect(document.activeElement).toBe(input("time")));
  expect(location.pathname + location.search).toBe("/scheduler/new?jobId=7");
  expect(input("time").value).toBe("23:45");
  expect(days()).toEqual(["Tue", "Wed", "Thu", "Fri", "Sat"]);
  expect(document.querySelector<HTMLSelectElement>("main select")!.value).toBe("8");
  button("One-Time").click();
  await wait(() => expect(input("datetime-local").value).toBe("2030-01-02T03:04"));
  expect(history.length).toBe(before);
  for (const storage of [history.state, sessionStorage, localStorage])
    expect(JSON.stringify(storage)).not.toMatch(/23:45|2030-01-02/);
  link("/jobs").click();
  await answer("Discard");
  await wait(() => expect(location.pathname).toBe("/jobs"));
  expect(warnsOnReload()).toBe(false);
  expect(writes).toEqual([]);
  await wait(() => expect(nameField()).toBeNull());
  history.back();
  await wait(() => expect(nameField()?.value).toBe("Schedule: Example job"));
  expect(input("datetime-local").value).toBe("");
  expect(warnsOnReload()).toBe(false);
}, 30000);

it("treats a loaded schedule as clean, and leaves only once a save succeeds", async () => {
  const server = await mount("/scheduler/new?edit=3");
  await wait(() => expect(nameField()?.value).toBe("Weekly check"));
  expect(days()).toEqual(["Mon", "Fri"]);
  expect(warnsOnReload()).toBe(false);
  // The same days in another order are the same schedule.
  button("Fri").click();
  await dirty(true);
  button("Fri").click();
  await dirty(false);
  // Looking at another type and back is not an edit. A hidden choice is.
  button("Monthly").click();
  await dirty(true);
  button("Weekly").click();
  await dirty(false);
  button("Sun").click();
  await dirty(true);

  server.reject = true;
  button("Save Changes").click();
  await wait(() => expect(document.body.textContent).toContain("Failed to update schedule"));
  expect(warnsOnReload()).toBe(true);
  link("/scheduler").click();
  await answer("Stay");
  expect(days()).toEqual(["Sun", "Mon", "Fri"]);

  server.reject = false;
  let release = () => {};
  server.hold = new Promise((resolve) => (release = resolve));
  const save = button("Save Changes");
  save.click();
  save.click();
  await wait(() => expect(main().querySelector("[inert]")).toBeTruthy());
  link("/jobs").click();
  await wait(() => expect(document.body.textContent).toContain("Wait for this schedule to finish saving"));
  expect(dialog()).toBeNull();
  release();
  await wait(() => expect(location.pathname).toBe("/scheduler"));
  expect(dialog()).toBeNull();
  expect(warnsOnReload()).toBe(false);
  expect(server.writes).toEqual(["PUT /api/schedules/3", "PUT /api/schedules/3"]);
  expect(server.bodies[0]).toMatchObject({ type: "weekly", daysOfWeek: [0, 1, 5], timeOfDay: "21:30" });

  // Reopening straight away shows what was saved, not what was loaded before.
  await wait(() => expect(document.querySelector('main a[href="/scheduler/new?edit=3"]')).toBeTruthy());
  document.querySelector<HTMLAnchorElement>('main a[href="/scheduler/new?edit=3"]')!.click();
  await wait(() => expect(nameField()).toBeTruthy());
  expect(days()).toEqual(["Sun", "Mon", "Fri"]);
  expect(warnsOnReload()).toBe(false);
}, 30000);

it("asks before a different schedule, a failed sign-out keeps the edits, and Discard writes nothing", async () => {
  const server = await mount("/scheduler/new?edit=3");
  await wait(() => expect(nameField()?.value).toBe("Weekly check"));
  type(nameField(), "Half finished");
  await dirty(true);
  history.pushState(null, "", "/scheduler/new?edit=4");
  await answer("Discard");
  await wait(() => expect(nameField()?.value).toBe("Once only"));
  const local = new Date("2030-05-06T07:08:00Z");
  expect(new Date(input("datetime-local").value).getTime()).toBe(local.getTime());
  expect(warnsOnReload()).toBe(false);
  expect(server.writes).toEqual([]);

  type(input("datetime-local"), "2031-01-02T03:04");
  await dirty(true);
  server.reject = true;
  button("Sign Out").click();
  await wait(() => expect(dialog()?.textContent).toContain("Discard schedule changes and sign out?"));
  await answer("Discard and sign out");
  await wait(() => expect(document.body.textContent).toContain("Could not sign out"));
  expect(input("datetime-local").value).toBe("2031-01-02T03:04");
  expect(warnsOnReload()).toBe(true);
  server.reject = false;
  button("Sign Out").click();
  await answer("Discard and sign out");
  await wait(() => expect(location.pathname).toBe("/login"));
  expect(warnsOnReload()).toBe(false);
  expect(server.writes).toEqual(["POST /api/auth/logout", "POST /api/auth/logout"]);
}, 30000);

it("offers no form to type in until the schedule has loaded", async () => {
  await mount("/scheduler/new?edit=3", true);
  await wait(() => expect(main()?.textContent).toContain("Loading schedule…"));
  expect(nameField()).toBeNull();
  // The app retries a failed read three times first.
  await vi.waitFor(() => expect(main().textContent).toContain("Could not load this schedule."), { timeout: 15000 });
  expect(nameField()).toBeNull();
  expect(main().textContent).not.toContain("private");
  button("Return to Scheduler").click();
  await wait(() => expect(location.pathname).toBe("/scheduler"));
  expect(dialog()).toBeNull();
}, 30000);
