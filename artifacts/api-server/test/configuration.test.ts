import { describe, it, expect } from "vitest";
import { baseline, settingsMatch } from "../src/lib/orchestration/config.js";
describe("RouterOS configuration projections", () => {
  const proposal =
    "/ip dns set servers=192.0.2.53\n/system clock set time-zone-name=Europe/Athens\n/system ntp client set enabled=true";
  const exportText = [
    "/ip dns",
    'set allow-remote-requests=yes comment="ignore servers=198.51.100.1" \\',
    '    servers="192.0.2.53" cache-size=2048KiB',
    "/system clock",
    'set time-zone-autodetect=no time-zone-name="Europe/\\',
    '    Athens"',
    "/system ntp client",
    "set mode=unicast enabled=yes servers=192.0.2.90",
    "/different section",
    "set enabled=no servers=192.0.2.70",
  ].join("\r\n");
  it("extracts only the approved properties from multi-property lines for the review", () => {
    expect(baseline(proposal, exportText)).toBe(proposal.replace("=true", "=yes"));
  });
  it("verifies combined settings and normalizes exported booleans without accepting drift", () => {
    expect(settingsMatch(proposal, exportText)).toBe(true);
    for (const key of ["192.0.2.53", "Athens", "enabled=yes"])
      expect(settingsMatch(proposal, exportText.replace(key, "other"))).toBe(false);
  });
  it("excludes escaped and quoted unrelated text and unsupported values", () => {
    const config =
      '/ip dns\nset comment="ignore \\" servers=192.0.2.53 \\" text"\n/other\nset servers=192.0.2.53';
    expect(baseline("/ip dns set servers=192.0.2.53", config)).toBe("/ip dns set servers=[not observed]");
    expect(
      settingsMatch("/system identity set name=office", '/system identity set name="office" comment=other'),
    ).toBe(true);
    expect(() => settingsMatch("hostname office", "hostname office")).toThrow(/supported setting/);
  });
});
