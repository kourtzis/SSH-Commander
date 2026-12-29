import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";

// Test combinations exercise the same entry point as the Windows CLI, using
// the existing disposable checkout and the actual subprocess/HTTP probes.
const states = {
  ready: [0], next: [0],
  busy: [1, /Running batch jobs/],
  "low-host": [1, /BLOCKED\] Host backup space/],
  "low-docker": [1, /BLOCKED\] Docker backup space/],
  "wrong-project": [1, /Project mismatch/],
  "wrong-volume": [1, /UNKNOWN database volume/],
  "no-key": [1, /Required settings are missing/],
  "db-stopped": [1, /Database is not running/],
  "app-stopped": [1, /App is not running/],
  "no-env": [1, /Restore your original .env/],
  remote: [1, /Remote or unrecognized/],
  "no-dump": [2, /No recent nonempty dump/],
  stale: [2, /No recent nonempty dump/],
  future: [2, /No recent nonempty dump/],
  empty: [2, /No recent nonempty dump/],
  unlabeled: [2, /Cannot verify the running version/],
  "unknown-host": [2, /Host free space unavailable/],
  "unknown-space": [2, /Docker free space unavailable/],
  "unknown-size": [2, /Cannot estimate backup size/],
  "unknown-work": [2, /Active operations could not be confirmed/],
  "malformed-work": [2, /Active operations could not be confirmed/],
  timeout: [2, /Timed out/, "Active operations"],
};
export const preflightCases = Object.entries(states).map(([name, [code, failure, deadline]]) =>
  [`pre-${name}`, "Preflight", failure, deadline, code]);

export function preparePreflight(path, scenario, script, target) {
  for (const file of ["Dockerfile", "docker-entrypoint.sh", "docker-compose.yml", "package.json"]) {
    writeFileSync(path(file), "simulated source");
  }
  if (scenario === "pre-remote") {
    target.fixture.report = "default|ssh://do-not-emit@example.invalid";
    target.failure = true;
    writeFileSync(path("target.json"), JSON.stringify(target.fixture));
  }
  if (scenario !== "pre-no-dump") {
    mkdirSync(path("private-backups"));
    const dump = path("private-backups/do-not-emit.dump");
    writeFileSync(dump, scenario === "pre-empty" ? "" : "simulated backup");
    const date = new Date(Date.now() + (scenario === "pre-stale" ? -25 : scenario === "pre-future" ? 1 : -1) * 3600000);
    utimesSync(dump, date, date);
  }
  // Keep the real host measurement for the ready case. Other fixtures are
  // deterministic, with no bypasses or test flags in the shipped helper.
  const free = scenario === "pre-low-host" ? "1" : scenario === "pre-unknown-host" ? "$null" : "1GB";
  const copy = scenario === "pre-ready" ? script : script.replace("$free=Get-BackupDriveSpace $Directory", `$free=${free}`);
  writeFileSync(path("scripts/windows-preflight.ps1"), copy);
  return scenario === "pre-no-dump" ? null : statSync(path("private-backups/do-not-emit.dump")).mtimeMs;
}

const select = "compose -f docker-compose.yml exec -T -e PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=5000 db psql -X -v ON_ERROR_STOP=1 -U mikromanager -d mikromanager -Atc select ";
const extraReads = [
  ...["app-id", "db-id"].flatMap(id => ["working_dir", "config_files"].map(label =>
    `inspect --type container --format {{index .Config.Labels "com.docker.compose.project.${label}"}} ${id}`)),
  'inspect --type container --format {{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}{{end}}{{end}} db-id',
  "compose -f docker-compose.yml exec -T db df -Pk /tmp",
  select + "pg_database_size(current_database())",
  select + "exists(select 1 from public.batch_jobs where status='running'), exists(select 1 from public.upgrade_runs where status='running'), exists(select 1 from public.work_queue where state='active'), exists(select 1 from public.fleet_changes where state in ('checking','backup','running','verify'))",
];

export function assertPreflight({ path, scenario, calls, readOnly, output, code, dumpTime }) {
  const permitted = new Set([...readOnly, ...extraReads]);
  for (const args of calls) assert(permitted.has(args.join(" ")), "Preflight attempted an unexpected command");
  assert(!output.includes(path("")) && !/localhost|127\.0\.0\.1|ssh:|npipe:|unix:|app-id|db-id/.test(output), "connection details escaped");
  assert(!existsSync(path("launched")));
  if (dumpTime === null) assert(!existsSync(path("private-backups")));
  else {
    assert.deepEqual(readdirSync(path("private-backups")), ["do-not-emit.dump"]);
    const dump = path("private-backups/do-not-emit.dump");
    assert.equal(statSync(dump).mtimeMs, dumpTime);
    assert.equal(readFileSync(dump, "utf8"), scenario === "pre-empty" ? "" : "simulated backup");
  }
  if (code === 0) {
    assert.match(output, /\[READY\]/);
    assert.match(output, /restore are unverified/);
    assert.match(output, /Host backup space: .*estimated 144 MiB/);
    assert.match(output, /Docker backup space: .*estimated 144 MiB/);
    assert.match(output, /No active operations observed/);
    assert.match(output, scenario === "pre-next" ? /expected before an upgrade/ : /matches the checkout/);
  } else {
    assert.doesNotMatch(output, /\[READY\]/);
    assert.match(output, code === 2 ? /\[UNKNOWN\] Do not start Update/ : /\[BLOCKED\] Do not start Update/);
  }
  if (scenario === "pre-busy") {
    for (const reason of ["Firmware upgrades", "Active device work", "Fleet changes"]) assert(output.includes(reason));
  }
}
