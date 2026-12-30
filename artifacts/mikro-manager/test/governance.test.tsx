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
  it(`${width}px ${role}: scoped navigation, independent decisions, access preview and findings`, async () => {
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
    const scoped = role === "operator";
    let approved = false,
      openedRunbooks = false,
      grants: any[] | null = null;
    const assigned = [{ ...routers[0], operations: ["view", "compliance", "review"] }];
    vi.stubGlobal("fetch", async (path: string, opts?: RequestInit) => {
      const key = new URL(path, location.origin).pathname,
        body = opts?.body ? JSON.parse(String(opts.body)) : null;
      if (key === "/api/auth/me")
        return Response.json({
          id: 1,
          role,
          username: "me",
          createdAt,
          scoped,
          scopeOps: assigned[0].operations,
        });
      if (key === "/api/users")
        return Response.json([{ id: 2, username: "test operator", role: "operator", createdAt }]);
      if (key === "/api/governance/access") {
        if (body.save) grants = body.grants;
        return Response.json({ groups: [], devices: assigned, grants: body.grants ?? grants });
      }
      if (key === "/api/routers") return Response.json(assigned);
      if (key.startsWith("/api/orchestration")) openedRunbooks = true;
      if (key === "/api/governance/actions")
        return Response.json({
          page: 1,
          pages: 1,
          attention: 1,
          checked: 1,
          total: approved ? 0 : 1,
          items: approved
            ? []
            : [
                {
                  id: 3,
                  action: "review",
                  subject: "job",
                  expiresAt: new Date(Date.now() + 3600000).toISOString(),
                },
              ],
        });
      if (key === "/api/governance")
        return Response.json({
          settings: { jobs: true, upgrades: true, hours: 24 },
          policies: [],
          reviews: [
            {
              id: 3,
              by: "Requester",
              jobId: 8,
              kind: "job",
              count: 1,
              createdAt,
              state: approved ? "approved" : "pending",
              reason: approved ? "Checked the change" : null,
              reviewer: approved ? 1 : null,
              expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
              canReview: true,
              mine: false,
            },
          ],
          findings: [
            { id: 1, routerId: 1, name: "East 1", status: "unknown", evidence: "No backup available" },
          ],
        });
      if (key === "/api/governance/reviews/3")
        return Response.json({
          name: "Test request",
          risk: "May interrupt services",
          settings: { autoConfirm: true },
          targets: [{ ...assigned[0], change: "show fixture" }],
        });
      if (key === "/api/governance/decision") {
        approved = body.action === "approve" && body.reason === "Checked the change";
        return Response.json({ id: 3 });
      }
      return Response.json([]);
    });
    history.replaceState(null, "", scoped ? "/" : "/users");
    const [{ default: App }] = await Promise.all([
      import("../src/App"),
      import("../src/pages/governance"),
      scoped ? import("../src/pages/scoped-fleet") : import("../src/pages/users"),
    ]);
    root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(<App />);
    if (scoped) {
      await wait(() => expect(text()).toContain("1 assigned devices"));
      await wait(() => expect(text()).toContain("My next actions (1)"));
      expect(text()).toContain("Review request");
      expect(text()).toContain("Expires");
      expect(text()).toContain("Policy findings: 1 need attention");
      expect(openedRunbooks).toBe(false);
      expect(text()).not.toContain("New job");
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
      await wait(() => expect(document.querySelector("[role=dialog]")?.textContent).toContain("Approvals"));
      expect(document.querySelector("[role=dialog]")?.textContent).not.toContain("Batch Jobs");
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    } else {
      await wait(() => button("Access").click());
      await wait(() => expect(document.body.textContent).toContain("Legacy operator access"));
      button("Clear grants").click();
      await wait(() => expect(button("Revoke fleet access").disabled).toBe(true));
      button("Preview access").click();
      await wait(() => expect(button("Revoke fleet access").disabled).toBe(false));
      button("Revoke fleet access").click();
      await wait(() => expect(document.body.textContent).toContain("Scoped access saved"));
      expect(grants).toEqual([]);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    }
    if (scoped) {
      const link = document.querySelector<HTMLAnchorElement>('main section[aria-labelledby="next-actions-title"] li a')!;
      expect(link.getAttribute("href")).toBe("/governance?tab=approvals&review=3");
      link.click();
    } else {
      history.pushState(null, "", "/governance");
      await wait(() => button("Inspect change").click());
    }
    await wait(() => expect(text()).toContain("show fixture"));
    expect(button("Approve").disabled).toBe(true);
    const input = document.querySelector<HTMLInputElement>('input[placeholder^="Explain your decision"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      "Checked the change",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(() => expect(button("Approve").disabled).toBe(false));
    button("Approve").click();
    await wait(() => expect(text()).toContain("Checked the change"));
    if (scoped) {
      // Back after deciding: the action is gone, so the summary takes focus.
      history.back();
      await wait(() =>
        expect(document.activeElement?.textContent).toBe("No actions need your attention right now."),
      );
      expect(text()).toContain("My next actions (0)");
      expect(text()).not.toContain("Review request");
      history.forward();
      await wait(() => expect(text()).toContain("Checked the change"));
    }
    button("Findings").click();
    await wait(() => expect(text()).toContain("No backup available"));
    expect(text().includes("Manage access")).toBe(!scoped);
    if (scoped) {
      history.pushState(null, "", "/");
      await wait(() => expect(text()).toContain("No actions need your attention"));
      expect(text()).not.toContain("Review request");
      expect(openedRunbooks).toBe(false);
    }
  }, 90000);
}
