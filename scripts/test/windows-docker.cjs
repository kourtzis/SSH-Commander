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
  if (cmd === "info") {
    if (scenario === "engine-off" || (scenario === "delayed" && !calls.some(a => a[0] === "info"))) fail();
    if (scenario === "engine-hangs") return hang();
    return scenario === "windows-engine" ? "windows" : "linux";
  }
  if (cmd === "volume") return scenario === "old-volume" ? "private-do-not-emit" : "";
  if (cmd === "inspect") {
    if (argv.at(-1) === "db-id") {
      const n = calls.filter(a => a[0] === "inspect" && a.at(-1) === "db-id").length;
      if (scenario === "delayed" && n < 2) return n ? "running:unhealthy" : "running:starting";
      if (scenario === "db-unhealthy") return "running:unhealthy";
      if (scenario === "db-slow") return "running:starting";
      if (scenario === "db-stopped") return "exited:unhealthy";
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
  switch (argv[3]) {
    case "config":
      if (scenario === "config-error") fail();
      return "";
    case "ps":
      if (scenario === "install" || scenario === "busy") {
        if (!calls.some(a => a[3] === "up" && a.at(-1) === argv.at(-1))) return "";
      }
      if (argv.at(-1) === "db") return "db-id";
      return scenario === "no-app" || scenario === "port-race" ? "" : "app-id";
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
