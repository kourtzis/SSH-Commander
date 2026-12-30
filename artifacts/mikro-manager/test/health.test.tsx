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
  it(`${width}px ${role}: dashboard filters, inbox and monitoring settings`, async () => {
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
    let preferences = { days: 7, widgets: ["activity", "trends", "coverage"] };
    let enabled = false,
      ack = false;
    const row = {
      key: "failed:1",
      kind: "failures",
      title: "Test failure",
      detail: "One task failed",
      at: createdAt,
      href: "/jobs/1",
    };
    vi.stubGlobal("fetch", async (path: string, opts?: RequestInit) => {
      const url = new URL(path, location.origin),
        key = url.pathname;
      const write = opts?.method === "PUT" ? JSON.parse(String(opts.body)) : null;
      if (key === "/api/auth/me") return Response.json({ id: 1, username: "test", role, createdAt });
      if (key === "/api/governance/actions") {
        const page = Number(url.searchParams.get("page"));
        const expiresAt = new Date(Date.now() + 3600000).toISOString();
        return Response.json({
          page,
          pages: 2,
          total: 6,
          checked: 4,
          attention: 1,
          nextExpiry: expiresAt,
          items:
            page === 1
              ? [
                  { id: 4, action: "release", subject: "job", expiresAt },
                  { id: 4, action: "held", subject: "change" },
                  { id: 8, action: "paused", subject: "change" },
                  { id: 9, action: "held", subject: "change" },
                  { id: 10, action: "paused", subject: "change" },
                ]
              : [{ id: 16, action: "paused", subject: "change" }],
        });
      }
      if (key === "/api/orchestration/changes/16") return Response.json({}, { status: 403 });
      if (key === "/api/fleet/preferences") {
        preferences = write;
        return Response.json(preferences);
      }
      if (key === "/api/fleet/summary")
        return Response.json({
          preferences,
          counts: { prompts: 0, failures: 1, drift: 0, outages: 0, backups: 0, upgrades: 0 },
          active: 0,
          devices: 3,
          groups: 0,
          snippets: 0,
          knownFirmware: 1,
          protectedDevices: 0,
          trend: [],
          activity: [row],
          frequent: [],
          upcoming: [],
        });
      if (
        key === "/api/fleet/issues" &&
        url.searchParams.get("days") === "14" &&
        url.searchParams.get("kind") === "failures"
      )
        return Response.json({ items: [row], total: 1 });
      if (key === "/api/fleet/receipts") {
        ack = write.key === row.key && write.action === "acknowledge";
        return Response.json(write);
      }
      if (key === "/api/fleet/inbox")
        return Response.json({
          total: 1,
          unread: ack ? 0 : 1,
          items: [{ ...row, acknowledged: ack, seen: ack }],
        });
      if (key === "/api/routers/1/overview")
        return Response.json({ ...routers[0], activity: [], driftedCount: 0 });
      if (key === "/api/fleet/devices/1") {
        if (write) {
          enabled = write.enabled;
          return Response.json(write);
        }
        return Response.json({
          supported: true,
          status: enabled ? "waiting for first reading" : "disabled",
          settings: { enabled, intervalMinutes: 15 },
          history: [
            {
              at: createdAt,
              status: "partial",
              metrics: [{ name: "CPU load", value: "0%" }],
              interfaces: [{ name: "test-link", running: false, rxErrors: 0 }],
            },
          ],
          stale: true,
          uptime: [],
          outages: [{ startedAt: createdAt, endedAt: createdAt }],
        });
      }
      return Response.json([]);
    });
    history.replaceState(null, "", "/");
    // Keep cold transforms outside the per-interaction wait budget.
    const [{ default: App }] = await Promise.all([
      import("../src/App"),
      import("../src/pages/dashboard"),
      import("../src/pages/changes"),
      import("../src/pages/alerts"),
      import("../src/pages/device-overview"),
    ]);
    root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(<App />);
    await wait(() => expect(text()).toContain("Needs Attention"));
    await wait(() => expect(text()).toContain("My next actions (6)"));
    const panel = document.querySelector('main section[aria-labelledby="next-actions-title"]')!;
    expect(panel.querySelectorAll("li a")).toHaveLength(5);
    const release = panel.querySelector("li a")!;
    expect(release.getAttribute("href")).toBe("/governance?tab=approvals&review=4");
    expect(release.textContent).toContain("approved request for release");
    const held = panel.querySelector<HTMLAnchorElement>('a[href="/changes/4"]')!;
    held.focus();
    expect(document.activeElement).toBe(held);
    expect(held.textContent).toContain("held change");
    expect(panel.querySelector('a[href="/changes/8"]')?.textContent).toContain("paused change");
    expect(panel.querySelector('a[href="/governance?tab=findings"]')?.textContent).toContain("4 checked");
    expect(panel.querySelector("li button")).toBeNull();
    button("Next").click();
    await wait(() => expect(text()).toContain("Page 2 of 2"));
    expect(panel.querySelector('a[href="/changes/16"]')).not.toBeNull();
    expect(button("Next").disabled).toBe(true);
    panel.querySelector<HTMLAnchorElement>('a[href="/changes/16"]')!.click();
    await wait(() => expect(text()).toContain("Loading change…"));
    history.back();
    await wait(() => expect(document.activeElement?.getAttribute("href")).toBe("/changes/16"));
    expect(text()).toContain("Page 2 of 2");
    expect(text()).toContain("Needs Attention");
    const period = document.querySelector<HTMLSelectElement>('[aria-label="Dashboard time range"]')!;
    period.value = "14";
    period.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(() => expect(text()).toContain("14 UTC days"));
    button("Customize").click();
    await wait(() => {
      const input = document.querySelector<HTMLInputElement>("main fieldset input");
      expect(input).toBeTruthy();
      input!.click();
    });
    button("Save dashboard").click();
    await wait(() => expect(text()).toContain("Total Devices"));
    document.querySelector<HTMLAnchorElement>('main a[href="/attention/failures?days=14"]')!.click();
    await wait(() => expect(text()).toContain("Failed jobs (1)"));
    expect(text()).toContain("Test failure");
    history.pushState(null, "", "/alerts");
    await wait(() => button("Acknowledge").click());
    await wait(() => expect(text()).toContain("0 unread"));
    expect(button("Reopen")).toBeTruthy();
    history.pushState(null, "", "/routers/1");
    await wait(() => expect(text()).toContain("Stale reading"));
    expect(text()).toContain("0%");
    expect(text()).toContain("test-link");
    expect(text().includes("Monitoring settings")).toBe(role === "admin");
    if (role === "admin") {
      button("Monitoring settings").click();
      await wait(() => {
        const toggle = document.querySelector<HTMLInputElement>("main fieldset input[type=checkbox]");
        expect(toggle).toBeTruthy();
        toggle!.click();
      });
      button("Save monitoring").click();
      await wait(() => expect(text()).toContain("waiting for first reading"));
    }
  }, 90000);
}
