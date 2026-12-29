import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "../src/contexts/auth-context";
import { formatHandover, printText } from "../src/lib/handover";
import Operations from "../src/pages/operations";
import AlertHistory from "../src/pages/alert-history";
import { LinkedOccurrence } from "../src/pages/scheduler/history";

const at = "2025-10-26T00:30:00.000Z";
const privateValue = "192.0.2.3 private-note <script>secret-command</script> password=example";
const report = {
  generatedAt: "2025-10-26T04:10:00.000Z",
  from: "2025-10-25T23:00:00.000Z",
  to: "2025-10-26T03:00:00.000Z",
  zone: "Europe/Athens",
  queue: {
    total: 2,
    incomplete: false,
    entries: [{ code: "busy" as const, count: 2, id: 29, resource: privateValue }],
  },
  changes: {
    total: 1,
    incomplete: false,
    entries: [{ code: "held" as const, id: 3, count: 1, at, title: privateValue }],
  },
  schedules: {
    total: 1,
    incomplete: false,
    entries: [{ code: "missed" as const, id: 42, at, count: 1, command: privateValue }],
  },
  deliveries: {
    total: 35,
    incomplete: true,
    entries: [{ code: "partial" as const, id: 75, at, count: 1, message: privateValue }],
  },
  notes: privateValue,
};
const wait = (cb: () => void) => vi.waitFor(cb, { timeout: 3500, interval: 20 });
let root: Root;
let client: QueryClient;
const button = (action: string) => {
  const b = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === action);
  if (!b) throw Error("No " + action);
  return b;
};
const body = () => document.body.textContent ?? "";
const user = { id: 7, role: "admin" };
function render(child: React.ReactNode, role = "admin") {
  client ??= new QueryClient();
  root ??= createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { ...user, role } } as any}>{child}</AuthContext.Provider>
    </QueryClientProvider>,
  );
}
afterEach(() => {
  root?.unmount();
  client?.clear();
  root = undefined!;
  client = undefined!;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("formats only known fields, rejects malformed references and prints an isolated text document", () => {
  const safe = formatHandover({ ...report, queue: { total: null, incomplete: true, entries: [] } });
  expect(safe.text).toContain("Queue blockers: Unavailable");
  expect(safe.text).toContain("Incomplete data");
  expect(safe.text).toContain("GMT+3");
  expect(safe.text).toContain("GMT+2");
  expect(safe.text).not.toContain(privateValue);
  for (const replacement of [
    { code: privateValue },
    { id: privateValue },
    { at: privateValue },
    { count: privateValue },
  ]) {
    const changed = structuredClone(report);
    Object.assign(changed.changes.entries[0], replacement);
    expect(() => formatHandover(changed)).toThrow();
  }
  const page = document.createElement("iframe");
  document.body.appendChild(page);
  const print = vi.spyOn(page.contentWindow!, "print").mockImplementation(() => {});
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag) => (tag === "iframe" ? page : create(tag)));
  // Keep this test frame in the same document to preserve the mocked window.
  vi.spyOn(document.body, "appendChild").mockImplementation((n) => n);
  printText(safe.text);
  expect(print).toHaveBeenCalledOnce();
  expect(page.contentDocument!.body.textContent).toBe(safe.text);
  expect(page.contentDocument!.body.childElementCount).toBe(0);
});

for (const width of [390, 768, 1280])
  it(`${width}px: explicit preview and safe file, protected source links and revoked access`, async () => {
    history.replaceState(null, "", "/admin/operations?view=handover");
    vi.stubGlobal("innerWidth", width);
    let allowed = true,
      calls = 0;
    vi.stubGlobal("fetch", async (url: string, options?: RequestInit) => {
      expect(options?.method).toBe("GET");
      const u = new URL(url, location.origin);
      if (u.pathname === "/api/auth/me")
        return Response.json({ ...user, role: allowed ? "admin" : "operator" });
      if (u.pathname !== "/api/operations/handover") throw Error("Unexpected read");
      calls++;
      expect([...u.searchParams.keys()].sort()).toEqual(["from", "to", "zone"]);
      return Response.json(report);
    });
    const create = vi.fn((_blob: Blob) => "blob:redacted");
    Object.defineProperty(URL, "createObjectURL", { value: create, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(<Operations />, "operator");
    await wait(() => expect(body()).toContain("Administrator access required"));
    render(<Operations />);
    await wait(() => expect(button("Preview handover")).toBeTruthy());
    expect(calls).toBe(0);
    expect(document.querySelector("form")!.elements.length).toBeGreaterThanOrEqual(4);
    const input = document.querySelector("input")!;
    input.focus();
    expect(document.activeElement).toBe(input);
    expect(input.labels?.[0].textContent).toContain("Shift start");
    document.querySelector("form")!.requestSubmit();
    await wait(() => expect(body()).toContain("Showing 1 of 35"));
    expect(body()).not.toContain(privateValue);
    expect(calls).toBe(1);
    expect(create).not.toHaveBeenCalled();
    const links = [...document.querySelectorAll<HTMLAnchorElement>("a[target=_blank]")].map((a) =>
      a.getAttribute("href"),
    );
    expect(links).toEqual([
      "/admin/operations?reason=busy%3A29",
      "/changes/3",
      `/scheduler?history=42&planned=${encodeURIComponent(at)}`,
      "/alerts?tab=history&event=75",
    ]);
    // The file must be independent of text elsewhere on the page.
    document.body.append(privateValue);
    button("Download text").click();
    await wait(() => expect(create).toHaveBeenCalledOnce());
    const blob = create.mock.calls[0][0];
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
    expect(text).toContain("Created 26 Oct 2025");
    expect(text).toContain("Incomplete data");
    expect(text).toContain("During shift — Delivery failures: 35");
    expect(text).toContain("Current — Open changes: 1");
    expect(text).toContain("Device busy #29");
    expect(text).not.toMatch(/192\.0\.2|private-note|password|secret-command|script|\/alerts|\/changes/);
    expect(click.mock.instances[0].download).toBe("ssh-commander-handover.txt");
    const zone = document.querySelector("select")!;
    zone.value = "Europe/Athens";
    zone.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(() => expect(body()).not.toContain("Download text"));
    button("Preview handover").click();
    await wait(() => expect(button("Download text")).toBeTruthy());
    allowed = false;
    button("Download text").click();
    await wait(() => expect(body()).toContain("Administrator access changed"));
    expect(body()).not.toContain("Redacted summary");
    expect(create).toHaveBeenCalledOnce();
  });

it("requests the referenced occurrence and delivery event, not the latest page", async () => {
  const seen: URL[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    seen.push(new URL(url, location.origin));
    return Response.json({ total: 0, items: [] });
  });
  history.replaceState(null, "", "/alerts?tab=history&event=75");
  render(<AlertHistory />);
  await wait(() => expect(seen[0].searchParams.get("event")).toBe("75"));
  expect(body()).toContain("Event #75");
  render(<LinkedOccurrence params={new URLSearchParams({ history: "42", planned: at })} />);
  await wait(() => expect(body()).toContain("Occurrence unavailable"));
  expect(seen[1].pathname).toBe("/api/schedules/42/history");
  expect(seen[1].searchParams.get("planned")).toBe(at);
});
