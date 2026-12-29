// Only loaded by the fake Docker CLI in an isolated test checkout. Accept a
// small, explicit command set. In particular, there is no Compose up or restore.
const fs = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const id = "abcd".repeat(16);
const sample = Buffer.from("PGDMP\u0000do-not-emit\u0000");
module.exports = function daily(scenario, args, fail, hang) {
  const cmd = args.join(" ");
  if (cmd === "info --format {{.OSType}}") return "linux";
  if (cmd === "compose version --short") return "2.36.0";
  if (cmd === "compose -f docker-compose.yml config -q") return;
  if (cmd === "compose -f docker-compose.yml ps -a -q db") return id;
  if (args[0] === "inspect" && args.at(-1) === id) {
    if (cmd.includes("project.working_dir"))
      return scenario === "daily-foreign" ? "do-not-emit" : process.cwd();
    if (cmd.includes("project.config_files")) return join(process.cwd(), "docker-compose.yml");
    if (cmd.includes(".Mounts")) return scenario === "daily-volume" ? "bind" : "volume";
    if (cmd.includes(".State.Health"))
      return scenario === "daily-offline"
        ? "exited:healthy"
        : scenario === "daily-unhealthy"
          ? "running:unhealthy"
          : "running:healthy";
  }
  if (args[0] === "cp" && args[1].startsWith(`${id}:/tmp/ssh-db-`) && args[2].endsWith(".dump.partial")) {
    fs.writeFileSync(args[2], scenario === "daily-corrupt" ? "truncated" : sample, { flag: "wx" });
    if (scenario === "daily-write") fail();
    return;
  }
  if (args[0] !== "exec" || !args.includes(id)) fail();
  if (args.includes("psql") && args.at(-1) === "select pg_database_size(current_database())")
    return "67108864";
  if (args.includes("df")) {
    const free = scenario === "daily-full" ? 1024 : 1048576;
    return `Filesystem 1024-blocks Used Available Capacity Mounted on\noverlay 2097152 1048576 ${free} 50% /`;
  }
  if (
    ["mkdir", "rm", "rmdir"].includes(args[2]) &&
    /^\/tmp\/ssh-db-[a-f0-9]{32}(\/data.dump)?$/.test(args.at(-1))
  )
    return;
  if (args.includes("pg_dump") && args.includes("-Fc") && args.includes("timeout")) {
    if (scenario === "daily-hang") return hang();
    if (scenario === "daily-dump") fail();
    if (scenario === "daily-overlap") {
      fs.writeFileSync("in-dump", "");
      const until = Date.now() + 12000;
      while (!fs.existsSync("release-dump") && Date.now() < until)
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      if (!fs.existsSync("release-dump")) fail();
    }
    return;
  }
  if (args.includes("pg_restore") && (args.includes("--list") || args.includes("--file=/dev/null"))) {
    if (scenario === "daily-list" && args.includes("--list")) fail();
    if (scenario === "daily-read" && args.includes("--file=/dev/null")) fail();
    return "archive entry do-not-emit";
  }
  if (args[2] === "sha256sum") return createHash("sha256").update(sample).digest("hex") + "  " + args.at(-1);
  fail();
};
