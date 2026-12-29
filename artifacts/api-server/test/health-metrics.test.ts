import { it, expect } from "vitest";
import { parseMetrics, delayMinutes, supported, metricRequest } from "../src/lib/health-metrics.js";

it.each([
  ["51w6d23:59:59", 8735],
  ["1d02:03:04", 26],
  ["23:59:59", 23],
  ["00:00:00", 0],
  ["1w2d3h4m5s", 219],
] as const)("reads RouterOS certificate lifetime %s", (duration, hours) => {
  const { metrics } = parseMetrics(`MM:certificates=2\nMM:expiry=99w\nMM:expiry=${duration}`);
  expect(metrics).toContainEqual({
    name: "Nearest certificate expiry",
    value: `${hours} h remaining at capture`,
  });
});

it.each(["", "MM:expiry=1d23:60:59", "MM:expiry=unavailable"])(
  "does not infer nearest expiry from an incomplete certificate set: %s",
  (second) => {
    const { metrics } = parseMetrics(`MM:certificates=2\nMM:expiry=02:03:04\n${second}`);
    expect(metrics.some((m) => m.name === "Nearest certificate expiry")).toBe(false);
  },
);

it("labels CPU and board readings separately when there is no generic temperature sensor", () => {
  expect(metricRequest).toContain('name="cpu-temperature"');
  expect(metricRequest).toContain('name="board-temperature1"');
  expect(parseMetrics("MM:cpuTemperature=48\nMM:boardTemperature=39").metrics).toEqual([
    { name: "CPU temperature", value: "48 °C" },
    { name: "Board temperature", value: "39 °C" },
  ]);
});

it("keeps partial RouterOS readings, including true zeros, without retaining raw responses", () => {
  const result = parseMetrics(
    "MM:cpu=0\nMM:disk=2048\nMM:temperature=missing\nMM:if=ether1|yes|0|42\nMM:if=link|no||\nMM:poolUsed=2\nMM:ranges=192.0.2.1-192.0.2.4\nMM:pools=1\nMM:certificates=2\nMM:expiry=1w2d\nMM:expiry=1d2h3m\nMM:unknown=secret",
  );
  expect(Object.fromEntries(result.metrics.map((m) => [m.name, m.value]))).toEqual({
    "CPU load": "0%",
    "Free storage": "2048 bytes",
    "Pool addresses used": "2",
    Certificates: "2",
    "Address pool utilization": "2 / 4 (50.0%)",
    "Nearest certificate expiry": "26 h remaining at capture",
  });
  expect(result.interfaces[0]).toEqual({ name: "ether1", running: true, rxErrors: 0, txErrors: 42 });
  expect(result.interfaces[1].rxErrors).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain("192.0.2");
  expect(parseMetrics("MM:if=wan|false|1|2\n".repeat(500)).interfaces.length).toBe(64);
  expect(supported({ vendor: null, osVersion: null })).toBe(false);
  expect(supported({ vendor: "MikroTik", osVersion: null })).toBe(true);
  expect(delayMinutes(5, 1)).toBe(10);
  expect(delayMinutes(60, 100)).toBe(360);
});
