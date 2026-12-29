// Native subprocess stand-in. Used only in the disposable test checkout.
const fs = require("node:fs");
const scenario = fs.readFileSync("scenario", "utf8");
const argv = process.argv.slice(2);
const calls = fs.existsSync("calls") ? fs.readFileSync("calls", "utf8").trim().split("\n").map(JSON.parse) : [];
fs.appendFileSync("calls", JSON.stringify(argv) + "\n");
const canary = "postgresql://private:do-not-emit@db:5432/private";
if (argv[0] !== "context" || scenario === "target-warning") console.error(`SESSION_SECRET=do-not-emit ${canary}`);
function fail(message = "") {
  console.error(message);
  console.log(canary);
  process.exit(1);
}
function hang() {
  process.stdout.write("do-not-emit\n".repeat(12000));
  process.stderr.write("do-not-emit\n".repeat(12000));
  setTimeout(() => process.exit(1), 60000);
}

// A new CLI process handles each command. Keep the simulated databases, app
// connection and container files in the test checkout, not in a Docker volume.
function switchCommand(state) {
  const { databases, files } = state;
  const [, , , command, ...args] = argv;
  if (command === "up" && args.at(-1) === "db") return;
  if (command === "stop" && args.join(" ") === "app") {
    state.app = null;
    return;
  }
  if (command === "start" || command === "up") {
    if (args.at(-1) !== "app" || !databases.mikromanager) fail();
    state.app = databases.mikromanager.oid;
    return;
  }
  if (command === "cp") {
    const [src, dst] = args;
    if (dst.startsWith("db:/tmp/restore_")) {
      files[dst.slice(3)] = fs.readFileSync(src, "utf8");
    } else {
      if (!src.startsWith("db:/tmp/ssh-")) fail();
      fs.writeFileSync(dst, files[src.slice(3)]);
    }
    return;
  }
  if (command !== "exec" || args[0] !== "-T" || args[1] !== "db") fail();
  const last = args.at(-1);
  const name = args[args.indexOf("-d") + 1];
  const db = databases[name];
  switch (args[2]) {
    case "createdb":
      if (databases[last] || !/^restore_[0-9a-f]{32}$/.test(last)) fail();
      databases[last] = { oid: "202" };
      return;
    case "pg_restore":
      if (!files[last]) fail();
      if (!args.includes("--list")) Object.assign(db, JSON.parse(files[last]));
      return;
    case "pg_dump":
      if (state.app || !db || scenario === "switch-backup") fail();
      files[last] = JSON.stringify(db);
      return;
    case "rm":
      if (!last.startsWith("/tmp/")) fail();
      delete files[last];
      return;
    case "psql": break;
    default: fail();
  }

  const rename = /^alter database (\w+) rename to (\w+)$/.exec(last);
  if (rename) {
    const [, from, to] = rename;
    if (name !== "postgres" || state.app || !databases[from] || databases[to]) fail();
    if (from === "mikromanager" && scenario === "switch-original") fail();
    if (from.startsWith("restore_") && ["switch-candidate", "switch-rollback"].includes(scenario)) fail();
    if (from.startsWith("previous_") && scenario === "switch-rollback") fail();
    databases[to] = databases[from];
    delete databases[from];
    if (from === "mikromanager" && scenario === "switch-lost-reply") {
      // The server applied the rename but the CLI did not confirm it.
      fs.writeFileSync("cluster.json", JSON.stringify(state));
      fail();
    }
    return "ALTER DATABASE";
  }
  if (!db?.data) fail();
  if (last === "select oid from pg_database where datname=current_database()") {
    // Simulate a connection reaching a different database after the switch.
    if (scenario === "switch-id-mismatch" && name === "mikromanager" && !state.app) return "303";
    return db.oid;
  }
  const table = /^select to_regclass\('public\.(\w+)'\)$/.exec(last);
  if (table) return table[1];
  if (last === "select count(*) from users; select count(*) from batch_jobs") return "1\n2";
  if (/^select count\(\*\) from (batch_jobs|upgrade_runs|work_queue|fleet_changes) where /.test(last)) return "0";

  const disables = new Map([
    ["update fleet_changes set paused=true where state='scheduled'", "runbooks"],
    ["update schedules set enabled=false", "schedules"],
    ["update app_settings set value=jsonb_set(value,'{enabled}','false'::jsonb) where key='backup_schedule'", "backups"],
    ["update app_settings set value=jsonb_set(value,'{automatic}','false'::jsonb) where key='output_retention'", "retention"],
    ["update health_monitors set enabled=false", "monitoring"],
  ]);
  for (const sql of last.split("; ")) {
    if (!disables.has(sql) || state.app === null) fail();
    db.enabled = db.enabled.filter(key => key !== disables.get(sql));
  }
  return "UPDATE 1";
}

function respond() {
  const [cmd, arg] = argv;
  const target = JSON.parse(fs.readFileSync("target.json", "utf8"));
  if (cmd === "context") {
    if (arg === "show") return target.selected;
    if (arg !== "inspect" || argv.length !== 4 || argv[3] !== "{{.Name}}|{{.Endpoints.docker.Host}}") fail();
    if (scenario === "target-timeout") return hang();
    if (scenario === "target-error") fail();
    return target.report;
  }
  // Simulate the saved context changing as soon as inspection finishes.
  // Every later process must use the verified endpoint, not that selection.
  if (process.env.DOCKER_CONTEXT || process.env.DOCKER_HOST !== target.expectedHost) fail();
  if (scenario.startsWith("daily-")) return require("./daily.cjs")(scenario, argv, fail, hang);
  if (cmd === "info") {
    if (scenario === "engine-off" || (scenario === "delayed" && !calls.some(a => a[0] === "info"))) fail();
    if (scenario === "engine-hangs") return hang();
    return scenario === "windows-engine" ? "windows" : "linux";
  }
  if (cmd === "volume") return scenario === "old-volume" ? "private-do-not-emit" : "";
  if (cmd === "inspect") {
    if (scenario.startsWith("pre-")) {
      const format = argv.at(-2);
      if (format.includes("project.working_dir")) {
        if (scenario === "pre-wrong-project" && argv.at(-1) === "db-id") return "do-not-emit";
        return process.cwd();
      }
      if (format.includes("project.config_files")) return require("node:path").join(process.cwd(), "docker-compose.yml");
      if (format.includes(".Mounts")) return scenario === "pre-wrong-volume" ? "bind" : "volume";
      if (format.includes(".Config.Labels.version")) {
        if (scenario === "pre-next") return "2.0.0";
        if (scenario === "pre-unlabeled") return "do-not-emit";
      }
    }
    if (argv.at(-1) === "db-id") {
      const n = calls.filter(a => a[0] === "inspect" && a.at(-1) === "db-id").length;
      if (scenario === "delayed" && n < 2) return n ? "running:unhealthy" : "running:starting";
      if (scenario === "db-unhealthy") return "running:unhealthy";
      if (scenario === "db-slow") return "running:starting";
      if (scenario === "db-stopped" || scenario === "pre-db-stopped") return "exited:unhealthy";
      return "running:healthy";
    }
    if (argv.at(-1) !== "app-id" || !argv.includes("{{.Config.Labels.version}}")) fail();
    if (scenario === "version-hangs") return hang();
    return scenario === "mismatch" ? "other-do-not-emit" : process.env.SSH_BUILD_VERSION;
  }
  if (cmd !== "compose") fail();
  if (arg === "version") {
    if (scenario === "compose-missing") fail();
    return "2.36.0";
  }
  if (argv[2] !== "docker-compose.yml") fail();
  if (scenario.startsWith("switch-") && ["exec", "cp", "stop", "start", "up"].includes(argv[3])) {
    const state = JSON.parse(fs.readFileSync("cluster.json", "utf8"));
    const result = switchCommand(state);
    fs.writeFileSync("cluster.json", JSON.stringify(state));
    return result;
  }
  switch (argv[3]) {
    case "config":
      if (scenario === "config-error") fail();
      return "";
    case "ps":
      if (scenario === "install" || scenario === "busy") {
        if (!calls.some(a => a[3] === "up" && a.at(-1) === argv.at(-1))) return "";
      }
      if (argv.at(-1) === "db") return "db-id";
      return ["no-app", "port-race", "pre-app-stopped"].includes(scenario) ? "" : "app-id";
    case "port":
      return "127.0.0.1:" + (scenario === "port-changed" ? "1" : fs.readFileSync("port", "utf8"));
    case "build":
      if (scenario === "build-hangs") return hang();
      return "";
    case "up":
      if (argv.at(-1) === "app") {
        if (scenario === "port-race") fail("Ports are not available: " + canary);
        fs.writeFileSync("launched", "");
      }
      return "";
    case "exec":
      if (scenario.startsWith("pre-")) {
        if (argv.includes("df")) {
          if (scenario === "pre-unknown-space") return canary;
          const free = scenario === "pre-low-docker" ? 128 : 1048576;
          return `Filesystem 1024-blocks Used Available Capacity Mounted on\noverlay 2097152 1048576 ${free} 50% /`;
        }
        if (!argv.includes("psql")) fail();
        if (argv.at(-1) === "select pg_database_size(current_database())") {
          return scenario === "pre-unknown-size" ? canary : "67108864";
        }
        if (argv.at(-1).startsWith("select exists(")) {
          if (scenario === "pre-timeout") return hang();
          if (scenario === "pre-unknown-work") fail();
          if (scenario === "pre-malformed-work") return "f|f|f";
          return scenario === "pre-busy" ? "t|t|t|t" : "f|f|f|f";
        }
        fail();
      }
      if (argv.includes("psql")) {
        const sql = argv.at(-1);
        if (sql === "select to_regclass('public.batch_jobs')") return "batch_jobs";
        if (sql === "select count(*) from batch_jobs where status='running'") return scenario === "active" ? "1" : "0";
        if (sql === "select count(*) from users; select count(*) from batch_jobs") return "1\n2";
        if (sql.startsWith("select to_regclass(")) return "";
        fail();
      }
      if (scenario === "bad-dump" && argv.includes("pg_restore")) fail();
      return "";
    case "cp":
      if (scenario === "restore" && argv.at(-1).startsWith("db:/tmp/restore_")) {
        if (!argv.at(-2).endsWith("test copy.dump") || !fs.existsSync(argv.at(-2))) fail();
        return "";
      }
      fs.writeFileSync(argv.at(-1), "simulated dump");
      return "";
    default: fail();
  }
}
const result = respond();
if (result) console.log(result);
