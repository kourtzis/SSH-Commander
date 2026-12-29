import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
let root: Root;
afterEach(() => {
  root?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const wait = (cb: () => void) => vi.waitFor(cb, { timeout: 4000, interval: 25 });
const button = (label: string) => {
  const b = [...document.querySelectorAll("main button")].find(
    (b) => b.textContent?.trim() === label,
  ) as HTMLButtonElement;
  if (!b) throw Error(`Missing ${label}`);
  return b;
};
for (const width of [390, 1280])
  it(`${width}px: plan a reviewed change, track progress and navigate documented topology`, async () => {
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
    const d = {
      title: "Branch names",
      templateId: 1,
      revision: 1,
      steps: ["health", "review", "change", "validate"],
      bindings: [{ name: "node", source: "name" }],
      age: 60,
      failure: "hold",
      verifyBackup: false,
      checkPolicy: false,
    };
    const book = { series: "test", id: 1, version: 1, definition: d, createdAt: new Date().toISOString() };
    const plan = {
      settings: { strategy: "staged", stopAt: 1, requireContinue: true },
      devices: [
        {
          id: 1,
          name: "North",
          before: "old-name",
          after: "new-name",
          policy: "passed",
          health: "reachable",
          batch: 1,
        },
      ],
      steps: d.steps,
      warnings: [],
      missing: [],
      windowOpen: true,
      templateName: "Branch identity",
      revision: 1,
      fingerprint: "test",
    };
    const summary = {
      id: 4,
      title: d.title,
      owner: 1,
      version: 1,
      ids: [1],
      jobId: 6,
      reviewId: 7,
      bookId: 1,
      state: "running",
      due: book.createdAt,
    };
    let starts = 0,
      paused = false;
    vi.stubGlobal("fetch", async (url: string, opts?: RequestInit) => {
      const p = new URL(url, location.origin).pathname;
      if (p === "/api/auth/me") return Response.json({ id: 1, role: "admin", username: "test" });
      if (p === "/api/orchestration") return Response.json({ books: [book], changes: [summary] });
      if (p === "/api/job-templates")
        return Response.json([
          {
            id: 1,
            revision: 1,
            definition: {
              name: "Branch identity",
              settings: plan.settings,
              targetRouterIds: [1],
              targetGroupIds: [],
              inputs: [{ name: "node", kind: "text" }],
            },
          },
        ]);
      if (p.endsWith("orchestration/preview")) return Response.json(plan);
      if (p.endsWith("orchestration/submit")) {
        starts++;
        return Response.json({ id: 4 });
      }
      if (p.endsWith("orchestration/changes/4")) {
        if (opts?.body) {
          paused = JSON.parse(String(opts.body)).action === "pause";
          return Response.json({ id: 4 });
        }
        return Response.json({
          summary: { ...summary, paused },
          review: "released",
          plan,
          devices: [{ id: 1, batch: 1, status: "pending" }],
          snapshots: [],
          history: [],
          events: [],
          batch: 1,
          phase: "running",
        });
      }
      if (p.endsWith("/topology"))
        return Response.json({
          devices: [
            { id: 1, name: "North", site: "Main", health: "reachable" },
            { id: 2, name: "West", site: "Depot", health: "unknown" },
          ],
          links: [{ a: 1, b: 2, label: "Trunk A" }],
        });
      return Response.json([]);
    });
    history.replaceState(null, "", "/changes");
    const { default: App } = await import("../src/App");
    root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(<App />);
    const text = () => document.querySelector("main")?.textContent ?? "";
    await wait(() => button("Duplicate").click());
    await wait(() => expect(text()).toContain("Ordered steps"));
    button("Cancel").click();
    await wait(() => button("Open preview").click());
    await wait(() => button("Preview change").click());
    await wait(() => expect(text()).toContain("new-name"));
    expect(text()).toContain("old-name");
    expect(starts).toBe(0);
    button("Submit for review").click();
    await wait(() => expect(text()).toContain("Device progress"));
    expect(starts).toBe(1);
    button("Pause").click();
    await wait(() => expect(button("Resume")).toBeTruthy());
    expect(paused).toBe(true);
    document.querySelector<HTMLAnchorElement>('main a[href^="/topology"]')!.click();
    await wait(() => expect(text()).toContain("1 devices · 0 documented"));
    document.querySelector<HTMLInputElement>('main input[type="checkbox"]')!.click();
    await wait(() => expect(text()).toContain("Trunk A"));
    button("List").click();
    await wait(() => expect(text()).toContain("Depot"));
    expect(document.querySelector('main a[href="/routers/2"]')).not.toBeNull();
  }, 15000);
