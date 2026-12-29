import { describe, expect, it } from "vitest";
import { isUnreachable } from "../src/lib/connection-outcome.js";
import { planRetry, selectedTasks } from "../src/lib/retry-plan.js";

const source = {
  id: 7,
  scriptCode: "example {{N}}",
  retryCount: 0,
  retryBackoffSeconds: 5,
  timeoutSeconds: 40,
  autoConfirm: true,
};
const current = Array.from({ length: 12 }, (_, i) => ({
  id: i + 1,
  name: `Test ${i}`,
  ipAddress: `192.0.2.${i + 1}`,
  sshPort: 22,
  credentialProfileId: null,
}));
const attempts = current.map((router) => ({
  id: 100 + router.id,
  routerId: router.id,
  routerName: router.name,
  routerIp: router.ipAddress,
  status: "failed" as const,
  unreachable: false,
  resolvedScript: `example ${router.id}`,
  claimed: false,
}));

describe("selective retry safety", () => {
  it("uses transport metadata, not authentication errors or CLI output", () => {
    for (const code of [
      "ETIMEDOUT",
      "EHOSTUNREACH",
      "ECONNREFUSED",
      "ENETUNREACH",
      "ENOTFOUND",
      "EAI_AGAIN",
    ]) {
      expect(isUnreachable({ code })).toBe(true);
    }
    expect(isUnreachable({ level: "client-timeout" })).toBe(true);
    for (const e of [
      "ETIMEDOUT",
      null,
      { level: "client-authentication" },
      { code: "ECONNRESET" },
      { message: "network unreachable" },
    ]) {
      expect(isUnreachable(e)).toBe(false);
    }
  });
  it("excludes missing, active, duplicate, claimed, successful, unfinished and ambiguous targets", () => {
    const plan = planRetry(
      source,
      [
        { ...attempts[0], status: "success", unreachable: true },
        { ...attempts[1], unreachable: true },
        { ...attempts[2], unreachable: null },
        { ...attempts[3], status: "needs_attention" },
        { ...attempts[4], status: "waiting_input" },
        { ...attempts[5], claimed: true },
        { ...attempts[6], routerIp: "192.0.2.255" },
        { ...attempts[7], resolvedScript: null },
        { ...attempts[8], resolvedScript: "{{N}}" },
        attempts[9],
        { ...attempts[9], id: 300, status: "success" },
        attempts[10],
        attempts[11],
      ],
      current.slice(0, -1),
      new Set([11]),
      3,
    );
    expect([...selectedTasks(plan, "failed")]).toEqual([102, 103]);
    expect([...selectedTasks(plan, "unreachable")]).toEqual([102]);
    expect(plan.devices.filter((row) => row.exclusion)).toHaveLength(11);
    expect(JSON.stringify(plan)).not.toContain("example");
  });
  it("invalidates confirmation on settings, command, identity, inventory or availability changes", () => {
    const token = planRetry(source, attempts, current, new Set(), 3).revision;
    for (const plan of [
      planRetry({ ...source, autoConfirm: false }, attempts, current, new Set(), 3),
      planRetry(
        source,
        attempts.map((t) => ({ ...t, resolvedScript: "changed" })),
        current,
        new Set(),
        3,
      ),
      planRetry(source, attempts, current, new Set(), 4),
      planRetry(source, attempts, current.slice(1), new Set(), 3),
      planRetry(
        source,
        attempts,
        current.map((r) => ({ ...r, sshPort: 2222 })),
        new Set(),
        3,
      ),
      planRetry(source, attempts, current, new Set([2]), 3),
    ])
      expect(plan.revision).not.toEqual(token);
  });
});
