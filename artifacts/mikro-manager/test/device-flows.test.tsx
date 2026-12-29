import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";

// Mount the real routes and API hooks against an in-memory fleet. No live
// account, backend, browser storage, background jobs or outbound calls.
const createdAt = "2026-12-01T00:00:00.000Z";
const routers = ["East 1", "East 2", "West 3"].map((name, i) => ({
  id: i + 1,
  name,
  ipAddress: `192.0.2.${i + 1}`,
  sshPort: 22,
  createdAt,
  sshUsername: "fixture",
}));
const parent = {
  id: 7,
  name: "Example run",
  status: "completed",
  createdAt,
  scriptCode: "example",
  autoConfirm: true,
  completedTasks: 1,
  failedTasks: 2,
  totalTasks: 3,
  tasks: routers.map((r, i) => ({
    id: i + 1,
    routerName: r.name,
    routerIp: r.ipAddress,
    status: i === 0 ? "success" : "failed",
    routerId: r.id,
  })),
};
const plan = {
  revision: "0".repeat(64),
  devices: routers.map((r, i) => ({
    taskId: i + 1,
    name: r.name,
    address: r.ipAddress,
    unreachable: i === 1,
    exclusion: i === 0 ? "Already succeeded" : null,
  })),
};
let root: Root;
const wait = (check: () => void) => vi.waitFor(check, { interval: 25, timeout: 4000 });
const text = () => document.querySelector("main")?.textContent ?? "";
function button(label: string) {
  const el = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  if (!el) throw new Error(`Missing button: ${label}`);
  return el;
}
function click(selector: string) {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`Missing ${selector}`);
  el.click();
}

afterEach(() => {
  root?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

for (const width of [390, 768, 1280]) {
  it(`${width}px: reviews a fixed selection, cancels, blocks mixed results and requires a fresh confirmation`, async () => {
    vi.resetModules();
    HTMLElement.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("innerWidth", width);
    vi.stubGlobal("matchMedia", () => ({
      matches: width < 768,
      addEventListener() {},
      removeEventListener() {},
    }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const posts: Array<{ routerIds: number[]; revision: string }> = [];
    const previews: number[][] = [];
    let inventory = [...routers];
    const dialog = () => document.querySelector("[role=dialog]")?.textContent;
    let denied = false;
    vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
      const key = new URL(path, location.origin).pathname;
      if (key === "/api/auth/me")
        return Response.json({ id: 1, role: "admin", username: "fixture", createdAt });
      if (key === "/api/routers") return Response.json(inventory);
      if (key === "/api/routers/uptime") return Response.json({});
      if (key === "/api/routers/delete-preview") {
        const { routerIds } = JSON.parse(String(options?.body));
        if (denied) return Response.json({ error: "Forbidden" }, { status: 403 });
        previews.push(routerIds);
        const blocked = previews.length === 2;
        return Response.json({
          revision: String(previews.length).repeat(64),
          devices: routerIds.map((id: number) => ({
            id,
            name: routers[id - 1].name,
            address: routers[id - 1].ipAddress,
            status: id === 2 && blocked ? "blocked" : "ready",
            effects: [
              { effect: "removed", label: "Health samples", count: 2, examples: [] },
              { effect: "review", label: "Schedules", count: 1, examples: ["Nightly"] },
              { effect: "retained", label: "Configuration backup records", count: 4, examples: [] },
              ...(id === 2 && blocked
                ? [{ effect: "blocked", label: "Open terminal", count: 1, examples: [] }]
                : []),
            ],
          })),
        });
      }
      if (key === "/api/routers/delete-confirm") {
        posts.push(JSON.parse(String(options?.body)));
        if (posts.length === 1)
          return Response.json(
            {
              message: "Review again",
              results: [
                { id: 1, status: "not_deleted" },
                { id: 2, status: "blocked" },
              ],
            },
            { status: 409 },
          );
        inventory = inventory.filter((r) => r.id === 3);
        return Response.json({
          message: "Removed",
          results: [
            { id: 1, status: "deleted" },
            { id: 2, status: "deleted" },
          ],
        });
      }
      if (options?.method === "DELETE") throw Error("Unexpected direct deletion");
      return Response.json([]);
    });
    history.replaceState(null, "", "/routers");
    const { default: App } = await import("../src/App");
    root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(<App />);
    await wait(() => expect(text()).toContain("East 1"));
    click('button[aria-label="Delete East 1"]');
    await wait(() => expect(dialog()).toContain("Nightly"));
    expect(document.activeElement).toBe(button("Cancel"));
    expect(dialog()).toContain("192.0.2.1");
    expect(dialog()).toContain("Deleted with this device");
    expect(dialog()).toContain("History kept");
    expect(button("Delete 1 device").disabled).toBe(false);
    button("Cancel").click();
    await wait(() => expect(dialog()).toBeUndefined());
    expect(previews).toEqual([[1]]);
    expect(posts).toEqual([]);
    click('[aria-label="Select East 1"]');
    click('[aria-label="Select East 2"]');
    await wait(() => expect(text()).toContain("2 devices selected"));
    button("Delete").click();
    await wait(() => expect(dialog()).toContain("Open terminal"));
    expect(dialog()).not.toContain("West 3");
    expect(() => button("Delete 2 devices")).toThrow();
    button("Refresh impact").click();
    await wait(() => expect(button("Delete 2 devices").disabled).toBe(false));
    const confirm = button("Delete 2 devices");
    confirm.click();
    confirm.click();
    await wait(() => expect(dialog()).toContain("Nothing was deleted"));
    expect(dialog()).toContain("Not deleted");
    expect(dialog()).toContain("Blocked");
    expect(posts).toEqual([{ routerIds: [1, 2], revision: "3".repeat(64) }]);
    expect(() => button("Delete 2 devices")).toThrow();
    button("Refresh impact").click();
    await wait(() => expect(button("Delete 2 devices").disabled).toBe(false));
    expect(posts).toHaveLength(1);
    button("Delete 2 devices").click();
    await wait(() => expect(dialog()).toContain("Deleted 2 devices"));
    expect(posts[1]).toEqual({ routerIds: [1, 2], revision: "4".repeat(64) });
    expect(document.querySelectorAll("[role=dialog] section")).toHaveLength(2);
    button("Done").click();
    await wait(() => expect(text()).not.toContain("East 1"));
    expect(text()).not.toContain("devices selected");
    denied = true;
    click('button[aria-label="Delete West 3"]');
    await wait(() => expect(dialog()).toContain("Administrator access is required"));
    expect(() => button("Delete 1 device")).toThrow();
    expect(posts).toHaveLength(2);
  });
}

for (const [width, role] of [
  [390, "operator"],
  [768, "operator"],
  [1280, "admin"],
] as const) {
  it(`${width}px ${role}: direct device links, actions, preserved selection and confirmed retry`, async () => {
    vi.resetModules();
    HTMLElement.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("innerWidth", width);
    vi.stubGlobal("matchMedia", () => ({
      matches: width < 768,
      addEventListener() {},
      removeEventListener() {},
    }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const posts: Array<[string, unknown]> = [];
    const data: Record<string, unknown> = {
      "/api/auth/me": { id: 1, username: "fixture", role, canTerminal: width === 768, createdAt },
      "/api/routers": routers,
      "/api/routers/1/overview": {
        ...routers[0],
        reachable: false,
        lastCheckAt: createdAt,
        driftedCount: 1,
        osVersion: "7.20",
        activity: [
          { kind: "job", recordId: 7, name: parent.name, status: "success", at: createdAt },
          { kind: "backup", recordId: 6, name: "Manual backup", status: "success", at: createdAt },
          { kind: "drift", recordId: 5, name: "Baseline", status: "Drift detected", at: createdAt },
          { kind: "upgrade", recordId: 4, name: "Previous upgrade", status: "completed", at: createdAt },
        ],
      },
      "/api/jobs/7": parent,
      "/api/jobs/7/retry-preview": plan,
      "/api/jobs/8": {
        ...parent,
        id: 8,
        name: "Follow-up",
        retryOfId: 7,
        completedTasks: 1,
        failedTasks: 0,
        totalTasks: 1,
        tasks: [parent.tasks[0]],
      },
      "/api/backups": { items: [], total: 0 },
      "/api/routers/uptime": {},
    };
    vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
      const key = new URL(path, location.origin).pathname;
      if (options?.method === "POST") {
        const body = JSON.parse(String(options.body));
        if (key.endsWith("/resolve-count")) return Response.json({ count: body.targetRouterIds.length });
        if (key.includes("reachability") || key.endsWith("/ping")) return Response.json({});
        posts.push([key, body]);
        if (key === "/api/jobs/7/retry")
          return Response.json({ jobId: 8, retryOfId: 7, count: 1 }, { status: 201 });
        return Response.json({ error: "Unexpected write" }, { status: 400 });
      }
      return Response.json(data[key] ?? []);
    });
    history.replaceState(null, "", "/routers/1");
    const { default: App } = await import("../src/App");
    root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(<App />);
    await wait(() => expect(text()).toContain("Unreachable"));
    expect(text()).toContain("7.20");
    expect(text()).toContain("Unavailable");
    expect(Boolean(document.querySelector('main a[href="/routers/1/terminal"]'))).toBe(
      role === "admin" || width === 768,
    );
    expect(text().includes("Plan upgrade")).toBe(role === "admin");
    expect(Boolean(document.querySelector('button[aria-label="Open menu"]'))).toBe(width < 768);
    for (const href of ["/jobs/7", "/backups?device=1&backup=6", "/drift?baseline=5", "/upgrades?run=4"]) {
      expect(Array.from(document.querySelectorAll("main a"), (link) => link.getAttribute("href"))).toContain(
        href,
      );
    }
    button("Configuration drift").click();
    await wait(() => expect(text()).not.toContain("Previous upgrade"));
    expect(text()).toContain("Baseline");
    button("Back up").click();
    await wait(() =>
      expect(document.querySelector("[role=dialog]")?.textContent).toContain("Selected devices (1)"),
    );
    expect(history.state.deviceTargets).toEqual([1]);
    button("Cancel").click();
    history.back();
    await wait(() => expect(text()).toContain("Unreachable"));
    click('main a[href="/routers"]');
    await wait(() => expect(text()).toContain("West 3"));
    const search = document.querySelector<HTMLInputElement>('main input[placeholder^="Search by name"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "East");
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(() => expect(text()).not.toContain("West 3"));
    click('[aria-label="Select East 1"]');
    click('[aria-label="Select East 2"]');
    await wait(() => expect(text()).toContain("2 devices selected"));
    button("Run job").click();
    await wait(() => expect(text()).toContain("2 devices selected. Review"));
    expect(history.state.deviceTargets).toEqual([1, 2]);
    const chosen = Array.from(document.querySelectorAll('main label input[type="checkbox"]:checked'),
      node => node.closest("label")?.textContent);
    expect(chosen).toEqual([expect.stringContaining("East 1"), expect.stringContaining("East 2")]);
    history.back();
    await wait(() => expect(text()).toContain("2 devices selected"));
    await wait(() =>
      expect(
        document.querySelector<HTMLInputElement>('main input[placeholder^="Search by name"]')?.value,
      ).toBe("East"),
    );
    if (role === "admin") {
      button("Plan upgrade").click();
      await wait(() =>
        expect(document.querySelector("[role=dialog]")?.textContent).toContain("Selected devices (2)"),
      );
      expect(history.state.deviceTargets).toEqual([1, 2]);
      button("Cancel").click();
      history.back();
      await wait(() => expect(text()).toContain("2 devices selected"));
    } else expect(text()).not.toContain("Delete");
    click('main a[href="/routers/1"]');
    await wait(() => expect(text()).toContain("Unreachable"));
    click('main a[href="/jobs/7"]');
    await wait(() => expect(text()).toContain("Retry failed (2)"));
    button("Retry failed (2)").click();
    await wait(() =>
      expect(document.querySelector("[role=dialog]")?.textContent).toContain("2 included · 1 excluded"),
    );
    button("Close").click();
    await wait(() => expect(document.querySelector("[role=dialog]")).toBeNull());
    button("Retry unreachable (1)").click();
    await wait(() =>
      expect(document.querySelector("[role=dialog]")?.textContent).toContain("1 included · 2 excluded"),
    );
    const review = document.querySelector("[role=dialog]")!.textContent;
    expect(review).toContain("partially executed");
    expect(review).toContain("Already succeeded");
    expect(review).toContain("Not confirmed unreachable");
    expect(posts).toEqual([]);
    const confirm = button("Confirm retry (1)");
    confirm.click();
    confirm.click();
    await wait(() => expect(text()).toContain("Original job #7"));
    expect(posts).toEqual([["/api/jobs/7/retry", { mode: "unreachable", revision: plan.revision }]]);
    expect(location.pathname).toBe("/jobs/8");
  });
}
