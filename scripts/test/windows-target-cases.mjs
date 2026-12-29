// Deliberately fictional endpoints; only the simulated CLI sees these.
const pipe = "npipe:////./pipe/docker_engine";
const desktop = "npipe:////./pipe/dockerDesktopLinuxEngine";
const socket = "unix:///var/run/docker.sock";
const remote = "ssh://do-not-emit@remote.invalid";
const bad = /Remote or unrecognized Docker target/;
const ambiguous = /Cannot verify the local Docker target/;
const settings = {
  "desktop-context": { selected: "desktop-linux", host: desktop, windows: true },
  "default-pipe": { host: pipe, windows: true, env: { DOCKER_HOST: pipe } },
  "named-local": { selected: "office", host: desktop, windows: true, env: { DOCKER_CONTEXT: "office" } },
  "local-socket": { host: socket, windows: false, env: { DOCKER_HOST: socket } },
  "remote-install": { action: "Install", selected: "desktop-linux", host: remote, failure: bad },
  "remote-update": { action: "Update", selected: "default", host: "tcp://127.0.0.1:2375", failure: bad },
  "remote-backup": { action: "Backup", selected: "do-not-emit", host: remote, failure: bad },
  "remote-restore": { action: "Restore", selected: "office", env: { DOCKER_CONTEXT: "office" }, host: remote, failure: bad },
  "remote-pipe": { windows: true, host: "npipe:////do-not-emit/pipe/docker_engine", failure: bad },
  "remote-host": { action: "Install", env: { DOCKER_HOST: remote }, failure: bad, noCli: true },
  "custom-socket": { host: "unix:///tmp/do-not-emit.sock", windows: false, failure: bad },
  "dual-overrides": { action: "Update", env: { DOCKER_CONTEXT: "desktop-linux", DOCKER_HOST: remote }, failure: /Conflicting Docker overrides/, noCli: true },
  "builder-override": { action: "Install", env: { BUILDKIT_HOST: remote }, failure: /Builder override/, noCli: true },
  "cert-override": { env: { DOCKER_CERT_PATH: "do-not-emit" }, failure: ambiguous, noCli: true },
  "env-override": { action: "Update", dotenv: `export DOCKER_HOST=${remote}\n`, failure: /settings in .env/, noCli: true },
  "context-ignored": { env: { DOCKER_CONTEXT: "do-not-emit" }, failure: ambiguous },
  "host-disagreement": { windows: true, host: pipe, env: { DOCKER_HOST: desktop }, failure: bad },
  "context-changed": { selected: "desktop-linux", report: `other|${desktop}`, windows: true, failure: ambiguous },
  "target-malformed": { report: `default|${socket}\nother|${remote}`, windows: false, failure: ambiguous },
  "target-empty": { report: "", failure: ambiguous },
  "target-warning": { action: "Install", failure: ambiguous, onlyShow: true },
  "target-error": { failure: ambiguous },
  "target-timeout": { failure: ambiguous, deadline: "Docker target" },
};

export const targetCases = Object.entries(settings).map(([id, details]) => [
  id, details.action ?? "Check", details.failure, details.deadline,
]);

export function targetSetup(id) {
  const details = settings[id] ?? {};
  const windows = details.windows ?? (process.platform === "win32");
  const selected = details.selected ?? "default";
  const expectedHost = details.host ?? (windows ? pipe : socket);
  return {
    ...details,
    windows,
    fixture: { selected, expectedHost, report: details.report ?? `${selected}|${expectedHost}` },
  };
}
