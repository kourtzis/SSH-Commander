import { expect, it } from "vitest";
import { compareImport, normalizeHost, parseImport } from "../src/lib/device-import.js";

const device = { name: "Edge", ipAddress: "edge.example", sshPort: 22 };
const plan = (routers: unknown[]) => {
  const rows = parseImport({ routers }, true)!;
  const eligible = compareImport(rows, [device]);
  return { results: rows.map((r) => r.result), eligible: eligible.map(({ device }) => device) };
};

it("normalizes endpoints without confusing names, alternate ports, or invalid first occurrences", () => {
  const { eligible, results } = plan([
    { sourceRow: 3, name: "Different", ipAddress: " EDGE.EXAMPLE. " },
    { sourceRow: 8, name: "Backup", ipAddress: "edge.example", sshPort: "02222" },
    { sourceRow: 10, name: "Copy", ipAddress: "edge.example", sshPort: 2222 },
    { sourceRow: 13, name: " Edge ", ipAddress: "192.0.2.3" },
    { sourceRow: 15, name: "Backup", ipAddress: "192.0.2.3" },
    { sourceRow: 17, name: "", ipAddress: "192.0.2.3" },
    { sourceRow: 19, name: "edge", ipAddress: "192.0.2.3", sshPassword: " sample " },
    { sourceRow: 20, name: "V6", ipAddress: "[2001:0DB8:0::1]" },
    { sourceRow: 21, name: "V6 copy", ipAddress: "2001:db8::1", sshPort: " " },
  ]);
  expect(results.map((r) => r.status)).toEqual([
    "existing",
    "new",
    "duplicate",
    "name_conflict",
    "name_conflict",
    "invalid",
    "new",
    "new",
    "duplicate",
  ]);
  expect(results[2].error).toContain("row 8");
  expect(results[8].error).toContain("row 20");
  expect(eligible).toHaveLength(3);
  expect(eligible[1]).toMatchObject({
    name: "edge",
    sshUsername: "admin",
    sshPort: 22,
    sshPassword: " sample ",
  });
  expect(eligible[2].ipAddress).toBe("2001:db8::1");
  expect(JSON.stringify(results)).not.toContain("sample");
});

it("rejects invalid ports, fields, malformed addresses and ambiguous row references safely", () => {
  for (const raw of [
    "",
    "http://host",
    "edge@host",
    "host:22",
    "bad..host",
    "-x",
    "300.2.3.4",
    "01.2.3.4",
    "12345",
    "[host]",
    "fe80::1%eth0",
    "a".repeat(64),
  ]) {
    expect(normalizeHost(raw)).toBeNull();
  }
  const { results } = plan([
    ...[null, "22xx", "1.0", "1e2", 0, -1, 1.3, 65536, true, {}].map((sshPort) => ({ ...device, sshPort })),
    { ...device, sshPassword: "sample\0" },
    { ...device, description: "x".repeat(1001) },
    { ...device, sshUsername: 123 },
    { ...device, name: "x".repeat(129) },
    null,
    { ...device, sourceError: "cell" },
  ]);
  expect(results.every((r) => r.status === "invalid")).toBe(true);
  expect(JSON.stringify(results)).not.toContain("sample");
  expect(parseImport({ routers: [] }, true)).toBeNull();
  expect(parseImport({ routers: Array(10001).fill(device) }, true)).toBeNull();
  expect(parseImport({ routers: [device, { ...device, sourceRow: 2 }] }, true)).toBeNull();
  expect(parseImport({ routers: [{ ...device, sourceRow: 2.5 }] }, true)).toBeNull();
  expect(
    parseImport({ routers: [{ ...device, sshPassword: "not-accepted" }] }, false)?.[0].result.status,
  ).toBe("invalid");
});
