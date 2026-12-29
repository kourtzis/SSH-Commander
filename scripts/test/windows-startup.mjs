// Run with `node scripts/test/windows-startup.mjs [path-to-powershell]`.
// No live Docker, database, application, .env or third-party test packages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { targetCases, targetSetup } from "./windows-target-cases.mjs";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const shell = process.argv[2] || "pwsh";
const repo = fileURLToPath(new URL("../../", import.meta.url));
const version = readFileSync(join(repo, "VERSION"), "utf8").trim();
const helper = readFileSync(join(repo, "scripts/windows-startup.ps1"), "utf8");
const main = readFileSync(join(repo, "scripts/windows.ps1"), "utf8");
const readOnly = [
  "context show", "context inspect --format {{.Name}}|{{.Endpoints.docker.Host}}",
  "info --format {{.OSType}}", "compose version --short",
  ...["config -q", "ps -a -q db", "ps -q app", "port app 3000"].map(c => `compose -f docker-compose.yml ${c}`),
  "inspect --type container --format {{.State.Status}}:{{if .State.Health}}{{.State.Health.Status}}{{end}} db-id",
  "inspect --type container --format {{.Config.Labels.version}} app-id",
];
const cases = [
  // Scenario, action, expected failure (or success), accelerated stage deadline
  ["delayed", "Check"],
  ["install", "Install"],
  ["upgrade", "Update"],
  ["engine-off", "Check", /Engine unavailable/, "Docker Desktop"],
  ["engine-hangs", "Check", /Engine unavailable/, "Docker Desktop"],
  ["windows-engine", "Check", /Linux containers/],
  ["compose-missing", "Check", /Compose unavailable/],
  ["config-error", "Check", /source Compose file/],
  ["invalid-port", "Check", /Invalid APP_PORT/],
  ["old-volume", "Install", /Existing Compose data/],
  ["busy", "Install", /Port unavailable/],
  ["port-race", "Update", /Port unavailable/],
  ["build-hangs", "Update", /disk space and network/, "Image build"],
  ["db-slow", "Check", /still starting/, "Database health"],
  ["db-unhealthy", "Check", /PostgreSQL is unhealthy/, "Database health"],
  ["db-stopped", "Check", /Database is not running/],
  ["active", "Update", /Let running jobs finish/],
  ["bad-dump", "Update", /Verify database status/],
  ["backup", "Backup"],
  ["restore", "Restore"],
  ["no-confirm", "Restore", /Activation replaces the active database/],
  ["no-app", "Check", /App is not running/],
  ["port-changed", "Check", /Port mismatch/],
  ["http-hangs", "Check", /No healthy HTTP response/, "App health"],
  ["mismatch", "Check", /Version mismatch/],
  ["version-hangs", "Check", /Could not verify/, "Image version"],
  ...targetCases,
];

for (const [scenario, action, failure, deadline] of cases) {
  test(`${action}: ${scenario}`, { timeout: 40000 }, async t => {
    const dir = mkdtempSync(join(tmpdir(), "ssh startup "));
    const path = name => join(dir, name);
    const target = targetSetup(scenario);
    writeFileSync(path("target.json"), JSON.stringify(target.fixture));
    const requests = [];
    const http = createServer((req, res) => {
      requests.push(`${req.method} ${req.url}`);
      if (scenario === "http-hangs") return;
      if (scenario === "delayed") {
        if (requests.length === 1) return res.writeHead(503).end("do-not-emit");
        if (requests.length === 2) return res.end('{"status":"do-not-emit"}');
      }
      res.end('{"status":"ok"}');
    });
    t.after(() => {
      http.close();
      http.closeAllConnections();
      rmSync(dir, { recursive: true, force: true });
    });
    http.listen(0, "127.0.0.1");
    await once(http, "listening");
    const port = http.address().port;
    if (scenario === "install" || scenario === "port-race") {
      await new Promise(resolve => http.close(resolve));
      const watch = setInterval(() => {
        if (existsSync(path("launched"))) {
          clearInterval(watch);
          http.listen(port, "127.0.0.1");
        }
      }, 20);
      t.after(() => clearInterval(watch));
    }
    mkdirSync(path("scripts"));
    copyFileSync(join(repo, "scripts/test/windows-docker.cjs"), path("docker.cjs"));
    writeFileSync(path("scripts/windows.ps1"), main);
    writeFileSync(path("VERSION"), version);
    writeFileSync(path("scenario"), scenario);
    writeFileSync(path("port"), String(port));
    const envText = `APP_PORT=${scenario === "invalid-port" ? "do-not-emit" : port}\nDB_PASSWORD=do-not-emit\n` + (target.dotenv ?? "");
    if (action !== "Install") writeFileSync(path(".env"), envText);

    // Only change executable selection and the clock budget in this private
    // copy. Exercise the real process, argument, pipe and HTTP implementations.
    const copy = helper
      .replace("[Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT", target.windows ? "$true" : "$false")
      .replace(/\$cli = Get-Command docker .*/, `$cli = @{Source='${process.execPath.replaceAll("'", "''")}'}`)
      // A locally packaged PowerShell may set its own native library path.
      // Don't pass its private libraries to the fixture's Node runtime.
      .replace("$p.StartInfo.Arguments = $quoted -join ' '", "[void]$p.StartInfo.EnvironmentVariables.Remove('LD_LIBRARY_PATH')\n $p.StartInfo.Arguments = 'docker.cjs ' + ($quoted -join ' ')")
      .replace("$heartbeatMs = 10000", "$heartbeatMs = 350")
      .replace("$pollMs = 3000", "$pollMs = 180")
      .replace("LimitMs=1000*$Seconds", `LimitMs=$(if ($Name -eq '${deadline ?? ""}') { 2000 } else { 1000*$Seconds })`);
    assert(!copy.includes("Get-Command docker") && copy.includes("'docker.cjs '") && copy.includes("{ 2000 }"));
    writeFileSync(path("scripts/windows-startup.ps1"), copy);
    const env = { NO_COLOR: "1", ...target.env };
    for (const key of ["PATH", "SystemRoot", "SystemDrive", "TEMP", "TMP", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "PSModulePath", "LD_LIBRARY_PATH"]) {
      if (process.env[key]) env[key] = process.env[key];
    }
    const restoreArgs = [];
    if (action === "Restore") {
      writeFileSync(path("test copy.dump"), "original");
      restoreArgs.push("-File", path("test copy.dump"));
      if (scenario === "no-confirm") restoreArgs.push("-Activate");
    }
    const start = Date.now();
    const child = spawn(shell, ["-NoProfile", "-NonInteractive", "-File", path("scripts/windows.ps1"), action, "-Port", String(port), ...restoreArgs],
      { cwd: dir, env, timeout: 35000, windowsHide: true });
    let output = "", began = 0;
    for (const stream of [child.stdout, child.stderr]) stream.on("data", data => {
      output += data;
      if (!began && output.includes(`[${deadline} +0s]`)) began = Date.now();
    });
    const [code, signal] = await once(child, "close");
    const elapsed = Date.now() - began;
    assert(!/do-not-emit|postgresql:|SESSION_SECRET|DB_PASSWORD/.test(output), "private output escaped");
    const text = output.replace(/\x1b\[[\d;]*m/g, "").split(/\+\s+CategoryInfo/)[0].replace(/[\s|]+/g, " ");
    assert.equal(signal, null, text);
    assert.equal(code, failure ? 1 : 0, text);
    assert.match(text, /\[Docker target \+0s\]/);
    if (!target.failure) assert.match(text, /\[Docker Desktop \+0s\]/);
    if (deadline) {
      assert(began && elapsed >= 1700 && elapsed < 5500, `wait outside budget: ${Date.now()-start}ms ${text}`);
      assert.match(text, /Still waiting/);
      assert.equal(text.match(/Timed out\./g)?.length, 1, text);
    }
    if (failure) {
      assert.match(text, failure);
      assert.doesNotMatch(text, /ready at/);
    } else if (action === "Restore") {
      assert.match(text, /Verified restore in isolated database/);
    } else if (action === "Backup") {
      assert.match(text, /Backup saved/);
    } else {
      assert(text.includes(`SSH Commander ${version} ready at http://localhost:${port}`), text);
      assert.match(text, /Database health .*App health .*Image version /);
    }
    const calls = existsSync(path("calls")) ? readFileSync(path("calls"), "utf8").trim().split("\n").map(JSON.parse) : [];
    if (target.failure) {
      assert.equal(requests.length, 0);
      assert.doesNotMatch(text, /\[Docker Desktop /);
      assert(!existsSync(path("launched")) && !existsSync(path("private-backups")));
      if (action === "Install") assert(!existsSync(path(".env")));
      if (action === "Restore") assert.equal(readFileSync(path("test copy.dump"), "utf8"), "original");
      if (target.noCli) assert.equal(calls.length, 0);
      else assert.deepEqual(calls.map(a => a.join(" ")), readOnly.slice(0, target.onlyShow || scenario === "context-ignored" ? 1 : 2));
    } else {
      assert.deepEqual(calls.slice(0, 2).map(a => a.join(" ")), readOnly.slice(0, 2));
    }
    if (action === "Check") {
      for (const cmd of calls) assert(readOnly.includes(cmd.join(" ")), "unexpected Check operation");
      assert(!existsSync(path("private-backups")));
    }
    if (action !== "Install") assert(readFileSync(path(".env"), "utf8") === envText, "environment changed");
    if (scenario === "install") assert(readFileSync(path(".env"), "utf8").includes("APP_BIND=127.0.0.1"));
    if (scenario === "old-volume") assert(!existsSync(path(".env")));
    if (scenario === "upgrade") {
      const build = calls.findIndex(a => a.includes("build"));
      const dump = calls.findIndex(a => a.includes("pg_dump"));
      const verify = calls.findIndex(a => a.includes("pg_restore"));
      const launch = calls.findIndex(a => a.includes("--no-build"));
      assert(build >= 0 && build < dump && dump < verify && verify < launch);
    }
    if (["active", "build-hangs", "bad-dump", "backup", "restore", "no-confirm"].includes(scenario)) {
      assert(!calls.some(a => a.includes("--no-build") || a.includes("stop") || a.includes("down")));
    }
    if (scenario === "restore") {
      assert(calls.some(a => a.includes("pg_restore") && a.includes("--single-transaction")));
      assert(!calls.some(a => a.join(" ").includes("alter database")));
      assert.equal(readFileSync(path("test copy.dump"), "utf8"), "original");
    }
    if (scenario === "no-confirm") assert(!calls.some(a => a.includes("createdb") || a.includes("cp")));
    assert(requests.every(r => r === "GET /api/healthz"));
    if (scenario === "delayed") {
      assert.equal(requests.length, 3);
      assert.equal(calls.filter(a => a.at(-1) === "db-id").length, 3);
      assert.match(text, /Still waiting/);
    }
    if (scenario === "mismatch") assert.equal(requests.length, 1);
  });
}
