import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MapDevice, User } from "@workspace/api-client-react";
import { AuthContext } from "@/contexts/auth-context";
import Topology from "@/pages/topology";

let root: Root | undefined;
const wait = (fn: () => void) => vi.waitFor(fn, { interval: 20, timeout: 3000 });
const user: User = { id: 1, role: "operator", username: "User", createdAt: "2026-12-10T12:00:00Z", accessRevision: "a" };
const device = (id: number, name: string, health: string, affected = false): MapDevice => ({
  id,
  name,
  address: `192.0.2.${id}`,
  site: id < 3 ? "North" : "",
  health,
  affected,
});
const view = { actorId: 1, accessRevision: "a", q: "sw", site: "North", health: "stale", affected: true, map: false };
const field = (label: string) =>
  [...document.querySelectorAll("label")]
    .find((l) => l.textContent?.trim().startsWith(label))!
    .querySelector<HTMLInputElement & HTMLSelectElement>("input,select")!;
const pressed = () => document.querySelector('button[aria-pressed="true"]')?.textContent;
const filters = () => ({
  q: field("Search inventory").value,
  site: field("Site").value,
  health: field("Health").value,
  affected: field("Affected only").checked,
  map: pressed() === "Map",
});
const clean = { q: "", site: "", health: "", affected: false, map: true };

afterEach(() => {
  root?.unmount();
  root = undefined;
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

async function open(state: unknown, { path = "/topology", as = user, devices = [
  device(1, "Switch 1", "stale", true),
  device(2, "Switch 2", "stale", true),
  device(3, "Router 3", "reachable"),
] } = {}) {
  root?.unmount();
  document.body.replaceChildren();
  vi.stubGlobal("innerWidth", 1280);
  vi.stubGlobal("fetch", async () => Response.json({ devices, links: [{ a: 1, b: 2, label: "Trunk" }] }));
  history.replaceState(state, "", path);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthContext.Provider
        value={{ user: as, logout: vi.fn(), login: vi.fn(), isLoading: false, isLoggingIn: false }}
      >
        <Topology />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  await wait(() => expect(document.querySelector("h1")).toBeTruthy());
}
const { actorId: _, accessRevision: __, ...chosen } = view;

it("names the limit after which a saved check is stale", async () => {
  await open(null);
  expect(document.querySelector("header p")?.textContent).toBe(
    "Managed inventory and documented connections only. Reachability comes from the last saved check and shows as stale when that check is more than 15 minutes old.",
  );
});

it("restores this visit's filters, view and device, and focuses the device once", async () => {
  await open({ sshPosition: 4, topology: { ...view, focus: 2 } });
  expect(filters()).toEqual(chosen);
  await wait(() => expect(document.activeElement?.getAttribute("href")).toBe("/routers/2"));
  // Other owners of this history entry keep their data. Focus is used up.
  expect(history.state.sshPosition).toBe(4);
  expect(history.state.topology).toEqual({ ...view, focus: undefined });
});

it("ignores another account, changed access, damaged data and unfiltered visits", async () => {
  for (const state of [
    null,
    { topology: { ...view, actorId: 2, focus: 2 } },
    { topology: { ...view, accessRevision: "b", focus: 2 } },
    { topology: { ...view, q: { nested: true } } },
    { topology: "text" },
  ]) {
    await open(state);
    expect(filters(), JSON.stringify(state)).toEqual(clean);
    expect(document.activeElement).toBe(document.body);
  }
  // A proposal link starts with its own devices. A return keeps the user's choice.
  await open(null, { path: "/topology?devices=3" });
  expect(filters()).toEqual({ ...clean, affected: true });
  expect(document.querySelector('[role="status"]')?.textContent).toContain("1 devices");
  await open({ topology: { ...view, ...clean } }, { path: "/topology?devices=3" });
  expect(filters()).toEqual(clean);
});

it("shows an active filter that no longer matches and does not focus a hidden device", async () => {
  await open({ topology: { ...view, focus: 1 } }, { devices: [device(1, "Switch 1", "reachable", true)] });
  expect(filters()).toEqual(chosen);
  expect(document.body.textContent).toContain("No matching devices.");
  expect(document.activeElement).toBe(document.body);
});

it("saves only to its own visit, and separates two visits to the same address", async () => {
  await open(null);
  const type = (text: string) => {
    const input = field("Search inventory");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  type("Switch");
  await wait(() => expect(history.state?.topology?.q).toBe("Switch"));
  // The menu link opens the same address again.
  history.pushState(null, "", "/topology");
  await wait(() => expect(history.state?.topology?.q).toBe("Switch"));
  type("Router");
  await wait(() => expect(history.state?.topology?.q).toBe("Router"));
  history.back();
  await wait(() => expect(field("Search inventory").value).toBe("Switch"));
  history.forward();
  await wait(() => expect(field("Search inventory").value).toBe("Router"));
  // Another page's entry is never written, even while this one is still mounted.
  type("Late");
  history.pushState({ other: true }, "", "/routers/3");
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(history.state).toEqual({ other: true });
});
