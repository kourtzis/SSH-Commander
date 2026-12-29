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
let root: Root;
const wait = (check: () => void) => vi.waitFor(check, { interval: 25, timeout: 4000 });
const text = () => document.querySelector("main")?.textContent ?? "";
function button(label: string) {
  const el = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  if (!el) throw new Error(`Missing button: ${label}`);
  return el;
}
afterEach(() => {
  root?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

for (const [width, role] of [
  [390, "operator"],

  [1280, "admin"],
] as const) {
  it(`${width}px ${role}: preview group rules, review target snapshot, continue rollout`, async () => {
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
    vi.stubGlobal(
      "EventSource",
      class {
        close() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    const posts: Array<[string, unknown]> = [];
    const settings = {
      strategy: "staged",
      canary: 1,
      batchSize: 2,
      delaySeconds: 0,
      preBackup: true,
      requireContinue: true,
      stopAt: 1,
      validateContains: "",
      notify: "failures",
    };
    const row = {
      id: 3,
      revision: 1,
      definition: {
        name: "Canary example",
        inputs: [],
        scriptCode: "example",
        timeoutSeconds: 30,
        settings,
        autoConfirm: true,
        targetRouterIds: [1, 2, 3],
        targetGroupIds: [],
      },
    };
    const job = {
      ...row.definition,
      id: 8,
      createdAt,
      status: "running",
      rollout: {
        templateId: 3,
        revision: 1,
        settings,
        batch: 1,
        batches: 2,
        phase: "awaiting continue",
        events: ["Ready for review"],
      },
      totalTasks: 3,
      completedTasks: 1,
      failedTasks: 0,
      tasks: routers.map((r) => ({
        id: r.id,
        routerId: r.id,
        routerName: r.name,
        routerIp: r.ipAddress,
        status: r.id === 1 ? "success" : "pending",
      })),
    };
    const data: Record<string, unknown> = {
      "/api/auth/me": { id: 1, username: "fixture", role, createdAt },
      "/api/job-templates": [row],
      "/api/jobs/8": job,
      "/api/routers": routers,
      "/api/groups-counts": {},
    };
    vi.stubGlobal("fetch", async (path: string, opts?: RequestInit) => {
      const key = new URL(path, location.origin).pathname;
      if (opts?.method === "POST") {
        posts.push([key, JSON.parse(String(opts.body))]);
        if (key.endsWith("/preview"))
          return Response.json({
            devices: routers,
            fingerprint: "0".repeat(64),
            windowOpen: true,
            script: "example",
          });
        if (key.endsWith("/rollout")) job.rollout.phase = "running";
        return Response.json({ id: 8 });
      }
      return Response.json(data[key] ?? []);
    });
    history.replaceState(null, "", "/groups");
    const { default: App } = await import("../src/App");
    root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(<App />);
    await wait(() => button(role === "admin" ? "New Smart Group" : "Preview Smart Group").click());
    await wait(() => {
      const field = document.querySelector<HTMLSelectElement>('select[aria-label="Rule 1"]');
      expect(field).toBeTruthy();
      field!.value = "drift";
      field!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await wait(() => {
      expect(button("Preview matches").disabled).toBe(false);
      button("Preview matches").click();
    });
    await wait(() => expect(document.body.textContent).toContain("3 matching devices"));
    expect(posts[0]).toEqual([
      "/api/smart-groups/preview",
      { match: "all", rules: [{ field: "drift", value: "true" }] },
    ]);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    history.pushState(null, "", "/jobs/templates");
    await wait(() => button("Run or schedule").click());
    await wait(() => button("Preview run").click());
    await wait(() => expect(text()).toContain("3 devices in dispatch order"));
    expect(posts).toHaveLength(2);
    button("Confirm and start").click();
    await wait(() => expect(text()).toContain("Batch 1 of 2"));
    expect(text()).toContain("2 unstarted");
    button("Continue to batch 2").click();
    await wait(() => expect(text()).not.toContain("Continue to batch 2"));
    expect(posts.at(-1)).toEqual(["/api/jobs/8/rollout", { action: "continue", batch: 1 }]);
  }, 15000);
}
