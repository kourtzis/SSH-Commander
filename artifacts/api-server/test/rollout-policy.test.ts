import { it, expect } from "vitest";
import { batchSizes, compile, control, windowOpen } from "../src/lib/rollout-policy.js";
import type { JobBlueprint, RolloutStatus } from "@workspace/api-zod";
const d: JobBlueprint = {
  name: "test",
  scriptCode: "check {{count}} {{active}} {{device}} {{address}}",
  inputs: [
    { name: "count", kind: "number" },
    { name: "active", kind: "boolean" },
    { name: "device", kind: "text" },
    { name: "address", kind: "ip" },
  ],
  targetRouterIds: [1],
  targetGroupIds: [],
  autoConfirm: true,
  timeoutSeconds: 30,
  retryCount: 0,
  retryBackoffSeconds: 5,
  settings: {
    strategy: "staged",
    canary: 1,
    batchSize: 3,
    stopAt: 1,
    requireContinue: true,
    delaySeconds: 0,
    preBackup: false,
    validateContains: "",
    notify: "none",
  },
};
it("handles DST skips, repeated time and overnight end boundaries in Athens", () => {
  const w = { zone: "Europe/Athens", days: [6], start: "23:00", end: "03:30" };
  for (const [instant, expected] of [
    ["2026-03-28T21:00Z", true],
    ["2026-03-29T00:59Z", true],
    ["2026-03-29T01:00Z", false],
    ["2026-10-25T00:20Z", true],
    ["2026-10-25T01:20Z", true],
    ["2026-10-25T01:30Z", false],
    ["2026-10-25T22:00Z", false],
  ] as const)
    expect(windowOpen(w, new Date(instant)), instant).toBe(expected);
});
it("validates complete typed inputs before substitution", () => {
  const values = { count: "4", active: "false", device: "test-2", address: "192.0.2.7" };
  expect(compile(d, values)).toBe("check 4 false test-2 192.0.2.7");
  for (const change of [
    { count: "2x" },
    { active: "yes" },
    { address: "0.2" },
    { device: "test\nline" },
    { extra: "x" },
  ])
    expect(() => compile(d, { ...values, ...change })).toThrow();
});
it("never silently releases an explicit gate on resume or stale continue", () => {
  const s = { phase: "awaiting continue", batch: 1, events: [] } as unknown as RolloutStatus;
  control(s, "pause", 1);
  expect(() => control(s, "continue", 1)).toThrow();
  control(s, "resume", 1);
  expect(s.phase).toBe("awaiting continue");
  expect(() => control(s, "continue", 0)).toThrow();
  control(s, "continue", 1);
  expect(() => control(s, "continue", 1)).toThrow();
  expect(batchSizes(8, d.settings)).toEqual([1, 3, 3, 1]);
  expect(batchSizes(2, { ...d.settings, strategy: "sequential" })).toEqual([1, 1]);
  expect(batchSizes(3, { ...d.settings, strategy: "parallel" })).toEqual([3]);
});
