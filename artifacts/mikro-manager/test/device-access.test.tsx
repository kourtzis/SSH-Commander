import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";

const createdAt = "2026-12-10T20:00:00Z";
const device = { id: 8, name: "Sample branch", sshPort: 22, ipAddress: "192.0.2.2", createdAt, activity: [] };
const admin = { id: 1, role: "admin", username: "Manager", createdAt };
const operator = { id: 2, role: "operator", username: "Test operator", createdAt };
const accounts = Array.from({ length: 11 }, (_, i) => ({
  id: i + 1,
  username: i === 0 ? admin.username : i === 1 ? operator.username : `User ${i + 1}`,
  role: i === 0 ? "admin" : "operator",
  operations: ["view", "run"],
  sources:
    i === 0
      ? [{ kind: "administrator", operations: [] }]
      : i === 1
        ? [
            { kind: "direct", operations: ["view", "terminal"] },
            { kind: "nested", groupName: "West", operations: ["view", "run"] },
          ]
        : [{ kind: "legacy", operations: [] }],
  restrictions: i === 1 ? ["Terminal is disabled on this account."] : [],
}));
let root: Root;
const wait = (fn: () => void) => vi.waitFor(fn, { interval: 25, timeout: 6000 });
const area = () =>
  document.querySelector<HTMLElement>('main section[aria-labelledby="device-access-heading"]');
const text = () => area()?.textContent ?? "";
const button = (name: string) =>
  [...area()!.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)!;
afterEach(() => {
  root?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function render(user: typeof admin & { scoped?: boolean; scopeOps?: string[] }, path: string) {
  vi.resetModules();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "EventSource",
    class {
      close() {}
      addEventListener() {}
      removeEventListener() {}
    },
  );
  const api = {
    rows: accounts,
    status: 200,
    paths: [] as string[],
    posts: [] as unknown[],
    hold: undefined as Promise<void> | undefined,
  };
  vi.stubGlobal("fetch", async (raw: string, options?: RequestInit) => {
    const { pathname, searchParams } = new URL(raw, location.origin);
    api.paths.push(pathname);
    if (options?.method === "POST") api.posts.push(JSON.parse(String(options.body)));
    if (pathname === "/api/auth/me") return Response.json(user);
    if (pathname === "/api/routers/8/overview") return Response.json(device);
    if (pathname === "/api/routers/9/overview")
      return Response.json({ ...device, id: 9, name: "Second branch" });
    if (pathname === "/api/routers") return Response.json([{ ...device, operations: ["view"] }]);
    if (pathname === "/api/users") return Response.json([admin, operator]);
    if (pathname === "/api/governance/access") return Response.json({ grants: [], devices: [], groups: [] });
    if (pathname === "/api/governance/device-access") {
      if (api.hold) await api.hold;
      if (api.status !== 200) return Response.json({ error: "private-fixture" }, { status: api.status });
      if (searchParams.get("deviceId") === "9")
        return Response.json({
          deviceId: 9,
          page: 1,
          pages: 1,
          total: 1,
          accounts: [{ ...accounts[1], id: 55, username: "Second operator" }],
        });
      if (searchParams.get("deviceId") !== "8") return Response.json({}, { status: 404 });
      const q = searchParams.get("q") ?? "";
      const matches = api.rows.filter((row) => row.username.toLowerCase().includes(q.toLowerCase()));
      const pages = Math.max(1, Math.ceil(matches.length / 10));
      const page = Math.min(pages, Number(searchParams.get("page")));
      return Response.json({
        deviceId: 8,
        page,
        pages,
        total: matches.length,
        accounts: matches.slice((page - 1) * 10, page * 10),
      });
    }
    return Response.json([]);
  });
  history.replaceState(null, "", path);
  const [{ default: App }] = await Promise.all([
    import("../src/App"),
    import("../src/pages/device-overview"),
    import("../src/pages/users"),
  ]);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<App />);
  return api;
}
it("keeps only the current access list when switching directly between cached devices", async () => {
  await render(admin, "/routers/8?access=1");
  await wait(() => expect(text()).toContain("Test operator"));
  // Warm both overview caches, then navigate without an intermediate loading page.
  for (const id of [9, 8, 9]) {
    history.pushState(null, "", `/routers/${id}?access=1`);
    await wait(() => {
      expect(document.querySelector("main h1")?.textContent).toBe(id === 9 ? "Second branch" : device.name);
      expect(document.querySelectorAll('main section[aria-labelledby="device-access-heading"]')).toHaveLength(
        1,
      );
      expect(text()).toContain(id === 9 ? "Second operator" : "Test operator");
      expect(text()).not.toContain(id === 9 ? "Test operator" : "Second operator");
    });
  }
}, 30000);

it("loads only on request, searches all pages, explains permissions and opens the existing editor without saving", async () => {
  const api = await render(admin, "/routers/8");
  await wait(() => expect(button("Review access")).toBeTruthy());
  expect(api.paths).not.toContain("/api/governance/device-access");
  button("Review access").click();
  await wait(() => expect(text()).toContain("11 accounts with access"));
  expect(location.search).toBe("?access=1");
  expect(text()).toContain("Administrator role");
  expect(text()).toContain("Legacy operator access");
  expect(text()).toContain("Direct grant");
  expect(text()).toContain("Via nested membership: West");
  expect(text()).toContain("Terminal is disabled on this account");
  expect(
    area()?.querySelector('[aria-label="Effective permissions for Test operator"]')?.textContent,
  ).not.toContain("Open terminal");
  expect(area()?.querySelector('a[href="/users?access=1"]')).toBeNull();
  button("Next").click();
  await wait(() => expect(text()).toContain("User 11"));
  expect(text()).not.toContain("Manager");
  button("Previous").click();
  await wait(() => expect(text()).toContain("Manager"));
  const search = async (value: string) => {
    const field = area()!.querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(() => expect(field.value).toBe(value));
    button("Search").click();
  };
  await search("User 11");
  await wait(() => expect(text()).toContain("1 account with access"));
  expect(text()).not.toContain("Test operator");
  await search("absent");
  await wait(() => expect(text()).toContain("No matching accounts"));
  button("Clear").click();
  await wait(() => expect(text()).toContain("11 accounts with access"));
  const editor = area()!.querySelector<HTMLAnchorElement>('a[href="/users?access=2"]')!;
  editor.click();
  await wait(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Access for Test operator"),
  );
  await wait(() => expect(document.body.textContent).toContain("Scoped access saved"));
  expect(api.posts).toEqual([{ userId: 2, save: false }]);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await wait(() => expect(location.search).toBe(""));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
}, 30000);

it("drops stale accounts during refresh and after errors, revocation and role changes", async () => {
  const api = await render(admin, "/routers/8?access=1");
  await wait(() => expect(text()).toContain("Test operator"));
  let release!: () => void;
  api.hold = new Promise((resolve) => {
    release = resolve;
  });
  api.rows = [accounts[0]];
  button("Refresh access").click();
  await wait(() => expect(text()).toContain("Checking current permissions"));
  expect(text()).not.toContain("Test operator");
  release();
  await wait(() => expect(text()).toContain("1 account with access"));
  expect(text()).not.toContain("West");
  for (const [status, message] of [
    [503, "Could not verify access"],
    [403, "administrator session is required"],
  ] as const) {
    api.status = status;
    button("Refresh access").click();
    await wait(() => expect(text()).toContain(message));
    expect(text()).not.toMatch(/Manager|account with access|private-fixture/);
  }
  button("Hide access").click();
  await wait(() => expect(location.search).toBe(""));
  expect(api.posts).toEqual([]);
  expect(api.paths.filter((p) => /reachability|fingerprint|\/ping|\/terminal/.test(p))).toEqual([]);
}, 30000);

for (const scoped of [true, false]) {
  it(`denies a direct device access URL to an operator (scoped=${scoped})`, async () => {
    const api = await render({ ...operator, scoped, scopeOps: ["view"] }, "/routers/8?access=1");
    await wait(() =>
      expect(document.querySelector("main")?.textContent).toContain(
        scoped ? device.name : "Only administrators can review device access",
      ),
    );
    expect(area()).toBeNull();
    expect(api.paths).not.toContain("/api/governance/device-access");
    expect(api.paths).not.toContain("/api/users");
    expect(api.posts).toEqual([]);
  }, 30000);
}
it("denies a direct access editor link to non-administrators", async () => {
  const api = await render(operator, "/users?access=2");
  await wait(() => expect(document.body.textContent).toContain("Access Denied"));
  expect(api.paths).not.toContain("/api/users");
  expect(api.posts).toEqual([]);
}, 30000);
