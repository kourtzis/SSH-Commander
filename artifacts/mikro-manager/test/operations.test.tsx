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
  it(`${width}px: reconcile without replay, pause queue, preview before archiving`, async () => {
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
    let paused = false,
      verified = false,
      applied = false;
    vi.stubGlobal("fetch", async (url: string, opts?: RequestInit) => {
      const path = new URL(url, location.origin).pathname;
      if (path === "/api/auth/me") return Response.json({ id: 1, username: "admin", role: "admin" });
      if (path !== "/api/operations") return Response.json([]);
      if (opts?.body) {
        const body = JSON.parse(String(opts.body));
        if (body.action === "preview") return Response.json({ archive: 12, purge: 0, revision: "fixture" });
        if (body.action === "apply") applied = body.confirm === "ARCHIVE" && body.revision === "fixture";
        if (body.action === "limits") paused = body.paused;
        if (body.action === "acknowledge") verified = body.confirm === "VERIFIED" && body.id === 1;
        return Response.json({ ok: true, archive: 12, purge: 0 });
      }
      return Response.json({
        status: {
          generatedAt: new Date().toISOString(),
          worker: "Healthy",
          scheduler: "Healthy",
          database: "Connected",
          databaseMiB: 7,
          freeMiB: 2300,
          counts: { interrupted: verified ? 0 : 1 },
        },
        limits: { groups: [], global: 12, paused },
        groups: [],
        retentionPolicy: { archiveDays: 90, purgeDays: 90, purge: false, automatic: false },
        items: verified
          ? []
          : [
              {
                kind: "job",
                runKey: "1",
                id: 1,
                device: "East",
                note: "Verify device before clearing",
                state: "interrupted",
                updatedAt: new Date().toISOString(),
              },
            ],
      });
    });
    history.replaceState(null, "", "/admin/operations");
    const { default: App } = await import("../src/App");
    root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(<App />);
    await wait(() => button("Verify device").click());
    expect(verified).toBe(false);
    button("I verified the device").click();
    await wait(() => expect(document.body.textContent).toContain("No matching work."));
    button("Limits").click();
    await wait(() => document.querySelector<HTMLInputElement>("main input[type=checkbox]")!.click());
    button("Save limits").click();
    await wait(() => expect(document.body.textContent).toContain("Queue paused."));
    button("Retention").click();
    await wait(() => button("Preview counts").click());
    await wait(() => expect(document.body.textContent).toContain("Archive 12"));
    expect(button("Apply retention").disabled).toBe(true);
    expect(applied).toBe(false);
    const field = document.querySelector<HTMLInputElement>("main input:not([type]),main input[type=text]")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "ARCHIVE");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(() => expect(button("Apply retention").disabled).toBe(false));
    button("Apply retention").click();
    await wait(() => expect(document.body.textContent).toContain("Archived 12, deleted 0."));
    expect(applied).toBe(true);
  }, 12000);
