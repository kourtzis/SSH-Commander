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
      owner: width === 390 ? 2 : 1,
      version: 1,
      ids: [1],
      jobId: 6,
      reviewId: 7,
      bookId: 1,
      state: "running",
      due: book.createdAt,
    };
    const due = "2030-01-02T00:30",
      iso = new Date(due).toISOString();
    const conflict = {
      id: 29,
      title: "Overnight",
      due: iso,
      end: new Date(+new Date(due) + 3600000).toISOString(),
      deviceIds: [1],
      estimated: true,
      paused: false,
    };
    let submission: any,
      calendarFocus: string | null = null;
    let starts = 0,
      paused = false;
    vi.stubGlobal("fetch", async (url: string, opts?: RequestInit) => {
      const p = new URL(url, location.origin).pathname;
      if (p === "/api/auth/me") return Response.json({ id: 1, role: "admin", username: "test" });
      if (p === "/api/orchestration/calendar") {
        calendarFocus = new URL(url, location.origin).searchParams.get("focus");
        return Response.json({
          month: "2030-01",
          day: 2,
          page: 2,
          pages: 2,
          total: 31,
          counts: [0, 31, ...Array(29).fill(0)],
          changes: [{ ...conflict, version: 1, state: "scheduled", deviceCount: 1 }],
        });
      }
      if (p === "/api/orchestration") {
        return Response.json({
          books: [book],
          changes: [summary],
        });
      }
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
      if (p.endsWith("orchestration/preview")) {
        const selected = JSON.parse(String(opts?.body)).due;
        return Response.json({
          ...plan,
          plannedEnd: conflict.end,
          overlapToken: selected === iso ? "ack" : "now",
          overlaps: selected === iso ? [conflict] : [],
        });
      }
      if (p.endsWith("orchestration/submit")) {
        submission = JSON.parse(String(opts?.body));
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
    expect(text()).toContain("No overlaps found");
    const changeDate = (value: string) => {
      const el = document.querySelector("input[type=datetime-local]")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    changeDate(due);
    await wait(() => expect(text()).not.toContain("Submit for review"));
    button("Preview change").click();
    await wait(() => expect(text()).toContain("Other scheduled requests share these devices"));
    expect(text()).toContain("North (#1)");
    const link = document.querySelector<HTMLAnchorElement>('main a[href*="focus="]')!;
    expect(link.getAttribute("href")).toBe("/changes?view=Calendar&focus=29");
    expect(link.target).toBe("_blank");
    expect(document.querySelector('a[href="/changes/29"]')).not.toBeNull();
    expect(starts).toBe(0);
    if (width === 390) {
      changeDate("");
      await wait(() => expect(text()).not.toContain("Overnight"));
      button("Preview change").click();
      await wait(() => button("Submit for review").click());
    } else button("Schedule request").click();
    await wait(() => expect(text()).toContain("Device progress"));
    expect(starts).toBe(1);
    expect(submission.overlapToken).toBe(width === 390 ? "now" : "ack");
    expect(submission.due).toBe(width === 390 ? undefined : iso);
    button("Pause").click();
    if (width === 390) {
      await wait(() => expect(text()).toContain("Change record updated."));
      expect(text()).not.toContain("Resume");
      expect(text()).not.toContain("Continue next batch");
      expect(button("Cancel change")).toBeTruthy();
    } else await wait(() => expect(button("Resume")).toBeTruthy());
    expect(paused).toBe(true);
    document.querySelector<HTMLAnchorElement>('main a[href^="/topology"]')!.click();
    await wait(() => expect(text()).toContain("1 devices · 0 documented"));
    document.querySelector<HTMLInputElement>('main input[type="checkbox"]')!.click();
    await wait(() => expect(text()).toContain("Trunk A"));
    button("List").click();
    await wait(() => expect(text()).toContain("Depot"));
    expect(document.querySelector('main a[href="/routers/2"]')).not.toBeNull();
    history.pushState(null, "", link.href);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await wait(() => expect(text()).toContain("#29 · Overnight"));
    expect(calendarFocus).toBe("29");
    expect(text()).toContain("Page 2 of 2");
    expect(document.querySelector('main a[aria-current="true"][href="/changes/29"]')).not.toBeNull();
    expect(document.querySelector('main button[aria-pressed=true][aria-label^="Day 2,"]')).not.toBeNull();
  }, 90000);
