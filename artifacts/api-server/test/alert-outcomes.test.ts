import { it, expect, vi } from "vitest";
import {
  alertDiagnostic,
  identifyAlert,
  deliverRule,
  DeliveryError,
  failureReason,
  summarize,
  safeChannelError,
} from "../src/lib/alert-outcomes.js";

const available = [1, 2, 3].map((id) => ({ id, type: "email" as const, enabled: id !== 3 }));
const sensitive = "private@example.invalid /private-url/ hidden-provider-response";
it("returns only type-matched numeric sources and recognized diagnostic codes", () => {
  expect(identifyAlert("device_down", "router:12").source).toEqual({ kind: "router", id: 12 });
  expect(identifyAlert("schedule_failed", "job:45").source).toEqual({ kind: "job", id: 45 });
  for (const key of [
    "router:0",
    "router:2147483648",
    "router:12/path",
    `router:12${sensitive}`,
    "job:45",
    null,
  ])
    expect(identifyAlert("device_down", key)).toEqual({ eventType: "device_down" });
  expect(alertDiagnostic(new Error(sensitive, { cause: { code: "42703", detail: sensitive } }))).toBe(
    "missing_column",
  );
  expect(alertDiagnostic({ code: sensitive })).toBe("unknown");
});
it("uses each intended channel once and keeps only fixed failure codes", async () => {
  const send = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error(sensitive));
  const remember = vi.fn().mockResolvedValue(undefined);
  const result = await deliverRule([1, 1, 2, 3, 4], available, false, send, remember);
  expect(send).toHaveBeenCalledTimes(2);
  expect(remember).toHaveBeenCalledTimes(2);
  expect(result.status).toBe("partial");
  expect(result.outcomes.map((c) => c.outcome)).toEqual(["sent", "failed", "disabled", "missing"]);
  expect(summarize(result.outcomes)).toMatchObject({ intended: 4, sent: 1, failed: 1, skipped: 2 });
  expect(JSON.stringify([remember.mock.calls, result])).not.toContain(sensitive);
});
it("never reports success for empty, disabled, missing or suppressed destinations", async () => {
  const send = vi.fn(),
    remember = vi.fn();
  for (const ids of [[], [3], [3, 4], [4]]) {
    expect((await deliverRule(ids, available, false, send, remember)).status).toBe("no_destination");
  }
  const result = await deliverRule([1, 2, 4], available, true, send, remember);
  expect(result.status).toBe("suppressed");
  expect(result.outcomes.every((c) => c.outcome === "suppressed")).toBe(true);
  expect(send).not.toHaveBeenCalled();
  expect(remember).not.toHaveBeenCalled();
});
it("distinguishes full acceptance, unavailable destinations and partial email acceptance", async () => {
  const ok = vi.fn().mockResolvedValue(undefined);
  expect((await deliverRule([1, 2], available, false, ok, ok)).status).toBe("sent");
  expect((await deliverRule([1, 3], available, false, ok, ok)).status).toBe("partial");
  expect(
    (
      await deliverRule(
        [1],
        available,
        false,
        async () => {
          throw new DeliveryError("some_rejected");
        },
        ok,
      )
    ).status,
  ).toBe("partial");
  const timeout = Object.assign(new Error(sensitive), { code: "ETIMEDOUT" });
  const failed = await deliverRule(
    [1, 2],
    available,
    false,
    async () => {
      throw timeout;
    },
    ok,
  );
  expect(failed.status).toBe("failed");
  expect(failed.outcomes[1].reason).toBe("timeout");
  expect(failureReason(new DOMException(sensitive, "TimeoutError"))).toBe("timeout");
  expect(failureReason({ responseCode: 550, response: sensitive })).toBe("rejected");
  expect(safeChannelError(sensitive)).toBe("Could not confirm delivery");
  expect(safeChannelError(null)).toBeNull();
});
