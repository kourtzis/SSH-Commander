// node scripts/test/windows-backup.mjs [powershell-executable]
// No live tasks, account, Docker endpoint, secrets or installed project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { targetSetup } from "./windows-target-cases.mjs";

const ps = process.argv[2] || "pwsh";
const source = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const env = { NO_COLOR: "1" };
for (const name of [
  "PATH",
  "SystemRoot",
  "SystemDrive",
  "TEMP",
  "TMP",
  "HOME",
  "USERPROFILE",
  "LOCALAPPDATA",
  "APPDATA",
  "PSModulePath",
  "LD_LIBRARY_PATH",
]) {
  if (process.env[name]) env[name] = process.env[name];
}
function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), "ssh scheduled "));
  const root = join(base, "do-not-emit checkout");
  const path = (file) => join(root, file);
  const write = (name, data) => writeFileSync(path(name), data);
  mkdirSync(path("scripts"), { recursive: true });
  for (const name of ["Dockerfile", "docker-compose.yml", "docker-entrypoint.sh", "test shell.exe"])
    write(name, "test");
  write("package.json", "{}");
  write(
    ".env",
    "SESSION_SECRET=do-not-emit\nDB_PASSWORD=do-not-emit\nCREDENTIAL_ENCRYPTION_KEY=do-not-emit\n",
  );
  write("docker.cjs", source("test/windows-docker.cjs"));
  write("daily.cjs", source("test/windows-backup-docker.cjs"));
  for (const name of ["windows", "windows-preflight", "windows-backup-folder"])
    write(`scripts/${name}.ps1`, source(`${name}.ps1`));
  write(
    "scripts/windows-backup-schedule.ps1",
    source("windows-backup-schedule.ps1") + "\n" + source("test/windows-scheduler-stub.ps1"),
  );
  const startup = source("windows-startup.ps1")
    .replace(/\$cli = Get-Command docker .*/, `$cli = @{Source='${process.execPath.replaceAll("'", "''")}'}`)
    .replace(
      "$p.StartInfo.Arguments = $quoted -join ' '",
      "[void]$p.StartInfo.EnvironmentVariables.Remove('LD_LIBRARY_PATH')\n $p.StartInfo.Arguments = 'docker.cjs ' + ($quoted -join ' ')",
    )
    .replace(
      "LimitMs=1000*$Seconds",
      "LimitMs=$(if ($Name -eq 'Scheduled archive' -and (Get-Content scenario) -eq 'daily-hang') { 2000 } else { 1000*$Seconds })",
    );
  assert(!startup.includes("Get-Command docker") && startup.includes("'docker.cjs '"));
  write("scripts/windows-startup.ps1", startup);
  const task = () => JSON.parse(readFileSync(path("task.json"), "utf8"));
  const folders = () => readdirSync(base).filter((n) => n.startsWith("SSHCommander-Database-"));
  const files = () => folders().flatMap((n) => readdirSync(join(base, n)).map((f) => join(base, n, f)));
  const calls = () =>
    existsSync(path("calls")) ? readFileSync(path("calls"), "utf8").trim().split("\n").map(JSON.parse) : [];
  async function run(mode, scenario = "ok", expected = 0, at) {
    write("scenario", `daily-${scenario}`);
    write(
      "target.json",
      JSON.stringify(targetSetup(scenario === "remote" ? "remote-backup" : "default").fixture),
    );
    const args = [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      path("scripts/windows.ps1"),
      "BackupSchedule",
      "-Mode",
      mode,
    ];
    if (at) args.push("-At", at);
    const child = spawn(ps, args, { cwd: root, env, timeout: 180000, windowsHide: true });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => (output += d));
    const [code, signal] = await once(child, "close");
    assert(
      !output.includes(base) &&
        !/do-not-emit|postgresql:|DB_PASSWORD|SESSION_SECRET|data\.dump|\.partial|ssh-db-/.test(output),
      "Private output escaped",
    );
    assert.equal(signal, null, output);
    assert.equal(code, expected, `${mode} / ${scenario}: ${output}`);
    if (expected) assert.match(output, /\[FAILED\]/);
    else assert.doesNotMatch(output, /\[FAILED\]/);
    return output;
  }
  t.after(() => {
    try {
      for (const a of calls()) {
        assert(
          !a.some((arg) =>
            [
              "up",
              "stop",
              "start",
              "restart",
              "down",
              "build",
              "createdb",
              "dropdb",
              "update",
              "--no-build",
            ].includes(arg),
          ),
        );
        if (a.includes("pg_restore")) assert(a.includes("--list") || a.includes("--file=/dev/null"));
        if (a[0] === "compose")
          assert(["version", "config", "ps"].includes(a[1] === "version" ? a[1] : a[3]));
      }
    } finally {
      rmSync(base, { force: true, recursive: true });
    }
  });
  return { run, task, path, write, files, folders, calls };
}

test("preview is inert; explicit enable, verify, disable offline and change the daily time", async (t) => {
  const { run, task, path, files, folders, calls } = fixture(t);
  const preview = await run("Preview", "ok", 0, "02:35");
  assert.match(preview, /Daily at 02:35 local/);
  assert.match(preview, /%LOCALAPPDATA%/);
  assert.match(preview, /SYSTEM only/);
  assert.deepEqual(folders(), []);
  assert(!existsSync(path("task.json")));
  await run("Enable", "ok", 6, "25:30");
  await run("Enable", "ok", 6);
  await run("Run", "ok", 6);
  await run("Enable", "ok", 0, "02:35");
  const enabled = task();
  assert.match(enabled.Triggers[0].StartBoundary, /^\d{4}-\d{2}-\d{2}T02:35:00$/);
  assert.equal(enabled.Actions.length, 1);
  assert.match(
    enabled.Actions[0].Arguments,
    /^-NoProfile -NonInteractive -File ".+windows\.ps1" BackupSchedule -Mode Run$/,
  );
  assert.deepEqual(enabled.Principal, {
    UserId: "S-1-5-21-1234",
    LogonType: "Interactive",
    RunLevel: "Limited",
  });
  assert.deepEqual(enabled.Settings, { Enabled: true, MultipleInstances: "IgnoreNew", Maximum: 40 });
  assert(!calls().some((a) => a.includes("pg_dump")));
  await run("Run");
  const first = files()[0];
  assert.match(first, /ssh-db-\d{8}T\d{6}Z-[a-f0-9]{32}\.dump$/);
  const old = readFileSync(first);
  assert.match(await run("Test"), /Archive read and copy verified/);
  assert.equal(files().length, 2);
  const before = calls().length;
  const status = await run("Status", "remote");
  assert.match(status, /enabled. Daily at 02:35/);
  assert.match(status, /Last success evidence/);
  assert.match(status, /Last scheduled result: dump, archive verification or copy failed/);
  assert.doesNotMatch(status, /LOCALAPPDATA|SSHCommander-Database/);
  await run("Disable", "remote");
  assert.equal(task().Settings.Enabled, false);
  await run("Run", "ok", 6);
  assert.equal(calls().length, before);
  assert.deepEqual(old, readFileSync(first));
  assert.equal(files().length, 2);
  await run("Enable", "ok", 0, "03:25");
  assert.match(task().Triggers[0].StartBoundary, /^\d{4}-\d{2}-\d{2}T03:25:00$/);
  assert.match(await run("Status"), /enabled. Daily at 03:25/);
});

test("foreign tasks and unavailable Task Scheduler are never replaced or disabled", async (t) => {
  const { run, task, write } = fixture(t);
  await run("Enable", "ok", 0, "09:15");
  const original = task();
  for (const name of ["short", "DOMAIN\\short", "MicrosoftAccount\\fixture", "AzureAD\\fixture"]) {
    const displayed = structuredClone(original);
    displayed.Principal.UserId = name;
    write("task.json", JSON.stringify(displayed));
    assert.match(await run("Status"), /enabled. Daily at 09:15/);
    await run("Disable", "other-owner", 6);
    assert.deepEqual(task(), displayed);
  }
  for (const edit of [
    (x) => (x.Triggers[0].StartBoundary += "+03:00"),
    (x) => (x.Description = "foreign"),
    (x) => (x.Actions[0].Arguments = "not ours"),
    (x) => (x.Principal.UserId = "S-1-5-99"),
  ]) {
    const other = structuredClone(original);
    edit(other);
    write("task.json", JSON.stringify(other));
    await run("Disable", "ok", 6);
    await run("Enable", "ok", 6, "09:15");
    assert.deepEqual(task(), other);
  }
  await run("Status", "service", 6);
});

test("wrong target, wrong project, stopped database, insecure or full storage block the dump", async (t) => {
  const { run, calls, files } = fixture(t);
  for (const scenario of ["remote", "foreign", "volume", "offline", "unhealthy"]) {
    const before = calls().length;
    await run("Test", scenario, 4);
    if (scenario === "remote")
      assert.deepEqual(
        calls()
          .slice(before)
          .map((a) => a[0]),
        ["context", "context"],
      );
  }
  for (const scenario of ["inside", "full", "host-full", "denied", "public"]) await run("Test", scenario, 3);
  assert(!calls().some((a) => a.includes("pg_dump")));
  assert.deepEqual(files(), []);
});

test("dump, list, payload, copy, fingerprint and timeout failures never publish partial data", async (t) => {
  const { run, files, calls } = fixture(t);
  await run("Test");
  const [original] = files();
  const data = readFileSync(original);
  for (const scenario of ["dump", "list", "read", "write", "corrupt", "hang"]) {
    await run("Test", scenario, 5);
    assert.deepEqual(
      files().filter((f) => f.endsWith(".dump")),
      [original],
    );
    assert.deepEqual(readFileSync(original), data);
    assert(calls().at(-1).includes("rmdir"));
  }
  assert.equal(files().filter((f) => f.endsWith(".partial")).length, 2);
  assert.match(await run("Status"), /Last success evidence/);
});

test("Test cannot overlap a scheduled run", async (t) => {
  const { run, path, write, calls, files } = fixture(t);
  await run("Enable", "ok", 0, "04:00");
  const first = run("Run", "overlap");
  let ended = false;
  const mark = () => (ended = true);
  first.then(mark, mark);
  try {
    // PowerShell alone can take over 20 seconds to start on a hosted runner.
    const until = Date.now() + 90000;
    while (!ended && !existsSync(path("in-dump")) && Date.now() < until) await delay(50);
    assert(existsSync(path("in-dump")));
    assert.match(await run("Test", "overlap", 2), /already in progress/);
  } finally {
    write("release-dump", "");
    await first;
  }
  assert.equal(calls().filter((a) => a.includes("pg_dump")).length, 1);
  assert.equal(files().length, 1);
});
