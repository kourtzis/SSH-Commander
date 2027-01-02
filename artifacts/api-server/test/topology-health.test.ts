import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Access } from "../src/lib/governance/access.js";
import { health, topology } from "../src/lib/orchestration/inventory.js";
// The page names this limit, so the API must apply the same one.
import { STALE_CHECK_MINUTES } from "../../mikro-manager/src/lib/utils.js";

const execute = vi.hoisted(() => vi.fn());
vi.mock("@workspace/db", async () => ({
  ...(await vi.importActual<object>("@workspace/db/schema")),
  db: { execute, select: () => ({ from: () => ({ where: async () => [] }) }) },
}));

const now = Date.parse("2026-06-01T12:00:00Z");
const ago = (minutes: number, ms = 0) => new Date(now - minutes * 60000 - ms).toISOString();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});
afterEach(() => vi.useRealTimers());

// One device per saved check. The scoped account may see every device, but no
// health for the devices in `hidden`.
async function map(checks: [boolean | null, string | null][], hidden: number[] = []) {
  const rows = checks.map(([ok, at], id) => ({ id, name: `R${id}`, address: "192.0.2.1", site: "", ok, at }));
  execute.mockResolvedValue({ rows });
  const ids = rows.map((r) => r.id);
  const account = { grants: [], ids: () => ids, can: (op: string, id: number) => op === "view" || !hidden.includes(id) };
  return (await topology(account as unknown as Access)).devices.map((d) => d.health);
}

it("shows a saved check as stale only when it is older than the limit the page names", async () => {
  expect(STALE_CHECK_MINUTES).toBe(15);
  const inside = ago(STALE_CHECK_MINUTES);
  const outside = ago(STALE_CHECK_MINUTES, 1);
  expect(
    await map([[true, inside], [false, inside], [true, outside], [false, outside], [true, ago(59)], [null, null]]),
  ).toEqual(["reachable", "unreachable", "stale", "stale", "stale", "unknown"]);
});

it("keeps health restricted, whatever the age of the check", async () => {
  const checks: [boolean, string][] = [[true, ago(1)], [true, ago(16)], [true, ago(1)]];
  expect(await map(checks, [0, 1])).toEqual(["restricted", "restricted", "reachable"]);
});

it("keeps the age that a change plan passes", () => {
  expect(health(true, ago(60), 60)).toBe("reachable");
  expect(health(true, ago(60, 1), 60)).toBe("stale");
  expect(health(true, ago(5, 1), 5)).toBe("stale");
});
