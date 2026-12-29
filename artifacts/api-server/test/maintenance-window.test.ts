import { describe, it, expect } from "vitest";
import { planningEnd } from "../src/lib/rollout-policy.js";
const end = (iso: string, days: number[], start: string, finish: string) =>
  planningEnd(new Date(iso), { zone: "Europe/Athens", days, start, end: finish }).toISOString();
describe("change calendar planning intervals", () => {
  it("handles a UTC date boundary and attributes an overnight opening to the previous local weekday", () => {
    expect(end("2030-01-01T22:45:00Z", [2], "23:00", "02:00")).toBe("2030-01-02T00:00:00.000Z");
    expect(end("2030-01-02T00:00:00Z", [2], "23:00", "02:00")).toBe("2030-01-02T00:00:00.000Z");
  });
  it("uses real elapsed minutes across skipped and repeated local hours", () => {
    expect(end("2026-03-29T02:00:00+02:00", [0], "02:00", "05:00")).toBe("2026-03-29T02:00:00.000Z");
    expect(end("2026-10-25T02:00:00+03:00", [0], "02:00", "05:00")).toBe("2026-10-25T03:00:00.000Z");
  });
  it("estimates an hour only for unrestricted templates", () => {
    expect(planningEnd(new Date("2030-03-01T03:15:00-08:00")).toISOString()).toBe("2030-03-01T12:15:00.000Z");
  });
});
