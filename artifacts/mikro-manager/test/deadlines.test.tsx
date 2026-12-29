import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "../src/contexts/auth-context";
import { ConfirmProvider } from "../src/components/confirm-dialog";
import { Findings } from "../src/components/governance/policies";
import Governance from "../src/pages/governance";

const start = Date.parse("2026-10-25T00:00:00.000Z");
const until = new Date(start + 60000).toISOString();
const policy = { id: 8, revision: 2, name: "Remote access" };
const row = {
  device: "Branch East",
  routerId: 7,
  policyId: 8,
  revision: 2,
  policy: policy.name,
  check: "recheck",
  checkedAt: new Date(start - 120000).toISOString(),
  validUntil: new Date(start - 1000).toISOString(),
  status: "upcoming",
  position: 0,
  effective: true,
  until,
};
const snapshot = {
  asOf: new Date(start).toISOString(),
  nextExpiry: until,
  page: 1,
  pages: 1,
  upcoming: 1,
  expired: 0,
  omitted: 0,
  items: [row],
  policies: [policy],
};
const path = "/governance?tab=exceptions";
const wait = (cb: () => void) => vi.waitFor(cb, { timeout: 3500, interval: 15 });
const content = () => document.body.textContent ?? "";
const review = () => document.querySelector<HTMLAnchorElement>('a[aria-label^="Review policy"]');
function press(label: string) {
  const el = [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith(label));
  if (!el) throw Error("Missing " + label);
  el.click();
}
let root: Root;
let client: QueryClient;
function render(role = "admin", body = <Governance />) {
  client ??= new QueryClient();
  root ??= createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider
        value={{ user: { id: 1, role, scoped: role !== "admin", scopeOps: ["compliance"] } } as any}
      >
        <ConfirmProvider>{body}</ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}
afterEach(() => {
  root?.unmount();
  client?.clear();
  root = undefined!;
  client = undefined!;
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("drops cached deadlines on wake, retries safely and never runs the inbox on this tab", async () => {
  vi.setSystemTime(start);
  history.replaceState(null, "", path);
  let release!: (value: Response) => void;
  const calls: string[] = [];
  vi.stubGlobal("fetch", (url: string, opts: RequestInit) => {
    calls.push(`${opts.method} ${url.split("?")[0]}`);
    return new Promise<Response>((resolve) => {
      release = resolve;
    });
  });
  render();
  await wait(() => expect(calls).toHaveLength(1));
  release(Response.json(snapshot));
  await wait(() => expect(content()).toContain("Due within 7 days"));
  expect(content()).toContain("Recheck needed");
  expect(content()).toContain("revision 2");
  expect(content()).toContain("2026-10-25 00:01:00 UTC");
  expect(review()?.getAttribute("href")).toBe("/governance?tab=policies&policy=8&revision=2");
  expect(content()).not.toContain("Save policy");
  vi.setSystemTime(start + 60000);
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(() => expect(content()).toContain("deadline was reached"));
  expect(review()).toBeNull();
  expect(content()).not.toContain("Branch East");
  await wait(() => expect(calls).toHaveLength(2));
  release(Response.json(snapshot)); // A late reply must not revive the exemption.
  await wait(() => expect(client.isFetching()).toBe(0));
  expect(review()).toBeNull();
  expect(calls).toHaveLength(2);
  window.dispatchEvent(new Event("focus"));
  await wait(() => expect(calls).toHaveLength(3));
  release(Response.json({ error: "private-error" }, { status: 503 }));
  await wait(() => expect(content()).toContain("Could not verify"));
  expect(content()).not.toContain("private-error");
  press("Refresh");
  await wait(() => expect(calls).toHaveLength(4));
  release(Response.json({ ...snapshot, asOf: until, nextExpiry: null, upcoming: 0, expired: 1, items: [] }));
  await wait(() => expect(content()).toContain("No upcoming exceptions"));
  expect(content()).toContain("Expired (1)");
  press("Expired");
  await wait(() => expect(calls).toHaveLength(5));
  release(
    Response.json({
      ...snapshot,
      asOf: until,
      nextExpiry: null,
      upcoming: 0,
      expired: 1,
      items: [{ ...row, status: "expired", effective: false }],
    }),
  );
  await wait(() => expect(review()).toBeTruthy());
  expect(content()).not.toContain("Due within 7 days");
  expect(new Set(calls)).toEqual(new Set(["GET /api/governance/exceptions"]));
  render("operator");
  await wait(() => expect(content()).toContain("Only administrators"));
  expect(review()).toBeNull();
  expect(calls).toHaveLength(5);
});

it("refreshes at the exact expiry while visible, including the expired view", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(start);
  history.replaceState(null, "", path);
  const fetcher = vi.fn(async () =>
    Response.json(
      Date.now() < start + 60000
        ? snapshot
        : { ...snapshot, asOf: until, nextExpiry: null, upcoming: 0, expired: 1, items: [] },
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  render();
  await wait(() => expect(review()).toBeTruthy());
  await vi.advanceTimersByTimeAsync(start + 59999 - Date.now());
  expect(review()).toBeTruthy();
  await vi.advanceTimersByTimeAsync(1);
  await wait(() => expect(content()).toContain("Expired (1)"));
  expect(review()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("applies policy and day filters and only opens a fresh matching revision", async () => {
  vi.setSystemTime(start);
  history.replaceState(null, "", path);
  let latest = new URLSearchParams(),
    revision = 2;
  const methods: string[] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    methods.push(options.method ?? "");
    const u = new URL(url, location.origin);
    if (u.pathname.endsWith("/exceptions")) {
      latest = u.searchParams;
      return Response.json({ ...snapshot, omitted: 1 });
    }
    if (u.pathname.endsWith("/governance")) {
      const definition = {
        name: policy.name,
        required: [],
        ignore: [],
        goldenId: 1,
        maxAgeHours: 5,
        exceptions: [{ id: 7, until, reason: "Scheduled work" }],
      };
      return Response.json({
        reviews: [],
        findings: [],
        policies: [
          { id: 5, revision: 2, definition: { ...definition, name: "Not the selected policy" } },
          { id: 8, revision, definition },
        ],
      });
    }
    return Response.json([]);
  });
  render();
  await wait(() => expect(review()).toBeTruthy());
  expect(content()).toContain("1 excluded");
  const select = document.querySelector("select")!;
  select.value = "8";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(() => expect(latest.get("policyId")).toBe("8"));
  const [from, to] = document.querySelectorAll("input[type=date]");
  function input(el: Element, v: string) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  input(from, "2026-10-25");
  await wait(() => expect(latest.get("from")).toBe("2026-10-25"));
  input(to, "2026-10-24");
  await wait(() => expect(content()).toContain("start date no later"));
  expect(review()).toBeNull();
  input(to, "2026-10-25");
  await wait(() => expect(latest.get("to")).toBe("2026-10-25"));
  await wait(() => expect(review()).toBeTruthy());
  review()!.click();
  await wait(() => expect(content()).toContain("Edit policy"));
  expect(document.querySelector<HTMLInputElement>("input[maxlength='90']")?.value).toBe(policy.name);
  expect(content()).not.toContain("Not the selected policy");
  expect(document.querySelector<HTMLInputElement>("input[type=datetime-local]")?.value).toBe(
    until.slice(0, 16),
  );
  revision = 3;
  await client.invalidateQueries();
  await wait(() => expect(content()).toContain("revision changed"));
  expect(document.querySelector("input[maxlength='90']")).toBeNull();
  expect(methods.every((method) => method === "GET")).toBe(true);
});

it("keeps a historical exemption but never treats it as a live finding after expiry", async () => {
  vi.setSystemTime(start);
  const findings = [
    { name: "Branch", routerId: 7, status: "exempt", evidence: "Original evidence", validUntil: until },
  ];
  render("admin", <Findings rows={findings} />);
  await wait(() => expect(content()).toContain("Original evidence"));
  vi.setSystemTime(start + 60000);
  window.dispatchEvent(new Event("focus"));
  await wait(() => expect(content()).toContain("Exception ended"));
  render("admin", <Findings rows={findings} historical />);
  await wait(() => expect(content()).toContain("Original evidence"));
});
