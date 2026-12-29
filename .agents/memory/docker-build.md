---
name: Docker build pitfalls (pnpm monorepo)
description: Docker build traps, Windows simulations and ambiguous CLI target selection
---

The Dockerfile builds `kourtzis/ssh-commander` from a pnpm monorepo on
`node:20-slim`. Watch for these build and test issues:

**1. Pin pnpm; never `corepack prepare pnpm@latest`.**
`@latest` resolves to pnpm 11.x, which requires Node >=22.13 (it imports the
`node:sqlite` builtin) and crashes on node:20 with
"No such built-in module: node:sqlite". Pin to the version that generated
`pnpm-lock.yaml` (currently 10.26.1). Bump this pin in lockstep if the local
pnpm that regenerates the lockfile ever changes.

**2. Never `RUN chown -R node:node /app` after a pnpm install.**
**Why:** pnpm's `node_modules/.pnpm` virtual store has tens of thousands of
hardlinked files; recursing them adds minutes and looks like the build hangs on
the chown layer.
**How to apply:** chown the empty workdir once, `USER node` early, then make all
files node-owned at creation via `COPY --chown=node:node` and a node-run
`pnpm install`. Because pnpm then runs as non-root, corepack must find its cache:
set `ENV COREPACK_HOME=/opt/corepack` + `chmod -R a+rX` in the base stage so the
node user can run pnpm at build AND runtime (the entrypoint runs
`pnpm exec drizzle-kit push` / `pnpm run seed` as node).

**3. Isolate simulated Windows CLI dependencies in Linux tests.**
**Why:** Nix-packaged PowerShell can prepend a different OpenSSL runtime to
`LD_LIBRARY_PATH`. A Node subprocess can then fail before its first line,
making a healthy simulated engine look unavailable even though each runtime
works on its own.
**How to apply:** Keep the fixture process independent of PowerShell's private
libraries. Confirm the fixture received an invocation before treating a timeout
as Docker trouble. Don't change the real Docker client environment for this.

**4. A successful Docker context lookup may be a fallback.**
**Why:** With malformed client configuration, Docker CLI 27 returned exit code
zero and the normal default context for both `context show` and formatted
`context inspect`. Only stderr indicated that the saved selection was lost.
**How to apply:** Treat context warnings as unverified selection, not as proof
that the operator chose the default. Do not relay the warning text: it can
contain private client paths or endpoint details.

**5. Keep restore activation rehearsals simulated.**
**Why:** The user specified “Never run the switch against a real installation.”
Permission to verify an isolated restore does not include permission to change
which database the app uses.
**How to apply:** Use only the simulated Docker runner to test a confirmed
switch, including success, rollback and ambiguous failures.

**6. Archive listings are not payload validation.**
**Why:** In a disposable PostgreSQL check, a custom archive missing its last
1 KiB still passed `pg_restore --list` but failed a full read to a null sink.
**How to apply:** For unattended backup checks, exercise the payload as well
as the contents list. Verify the final copy separately. Neither is a substitute
for the operator's isolated restore rehearsal.

**7. Windows daily clock times must be offset-free.**
**Why:** The Windows trigger constructor can include an offset in StartBoundary.
That selects time-zone synchronization instead of a stable local hour. A
stub returning only a bare timestamp can hide registration round-trip errors.
**How to apply:** For local schedules, explicitly use invariant local seconds
without a suffix on both creation and changes. Test reading the registered
trigger, not only the constructed object.
