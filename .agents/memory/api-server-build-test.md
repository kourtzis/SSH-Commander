---
name: api-server build & test constraints
description: Non-obvious gotchas when adding deps/tests to artifacts/api-server (esbuild bundling + DB-coupled imports)
---

## @workspace/db throws at import time if DATABASE_URL is unset
Importing anything from `@workspace/db` opens a pg Pool at module load and
throws when DATABASE_URL is missing. Vitest runs without a DB, so any pure
logic you want to unit-test must NOT transitively import the db at runtime.

**How to apply:** extract pure logic into its own module that imports only
the *type* from the db (`import type { schedulesTable } from "@workspace/db"`
— erased at compile time, zero runtime coupling). Example: schedule date math
lives in `src/lib/schedule-math.ts`, re-imported by `scheduler.ts`. Tests
import the pure module directly.

## pino must be external in build.ts and configured with NO transport
The production build (`build.ts`) bundles with esbuild. pino transports
(e.g. pino-pretty) run in a worker thread via thread-stream and resolve the
target module by path at runtime, which does not survive bundling.

**How to apply:** keep `pino` and `pino-pretty` in `nativeExternals` in
`build.ts`, and configure the logger (`src/lib/logger.ts`) as plain pino
writing JSON to stdout — no `transport` option. For pretty dev logs, pipe
the dev process through the pino-pretty CLI instead of configuring a
transport. Level comes from `LOG_LEVEL` (default info in prod, debug in dev).

**Why:** a bundled transport throws "unable to determine transport target"
at runtime; plain stdout JSON is also the correct behaviour for a container
(the orchestrator captures stdout).

## Raw timestamps and generated validators

**Why:** This workspace’s Drizzle PostgreSQL driver leaves raw `execute` timestamps as strings even with a `Date` type argument. Orval’s server response schemas expect real dates, so a type-correct response can still fail validation.

**How to apply:** Convert and validate raw timestamp strings before using date comparisons or validating a response. Test with a non-UTC database zone.

## Link assertions in jsdom

**Why:** The installed jsdom selector engine can miss an anchor whose literal `href` contains `&`, even when the DOM attribute is correct.

**How to apply:** In integration tests for links with multiple query parameters, select the anchors and compare `getAttribute("href")` directly instead of interpolating the URL into a CSS selector.

## Keep disposable database tests self-contained

**Why:** Long-lived disposable database servers can keep the workspace waiting for a process to exit after tests finish.

**How to apply:** Start an isolated test-only PostgreSQL instance and stop it in the same bounded shell run, including failure paths (an EXIT trap). Confirm it exited before closing a milestone. Never stop the application's database to clear an Agent status.

Most database suites accept only a socket folder named after the suite, such as `/tmp/snooze.` and random letters. One server can serve several suites: give `postgres -k` a comma-separated list of those folders, and push the schema once, then copy it with `createdb -T`.

**Why:** a suite with another folder name stops at its safety check, before it tests anything. That looks like a failure of the change.

Before starting a throwaway app server beside it, confirm its port is free and that a known test account can sign in.

**Why:** Ports outside the configured workflow ports can already forward to the project's development API. A disposable server then fails to bind quietly, and the script talks to the real development data.

**How to apply:** Probe each port first and stop if anything answers. A healthy `/api/healthz` alone does not prove it is the disposable server.

Stop temporary services by their own captured process IDs, never by searching for a command name.

**Why:** A workspace shell can include the entire test script in its own command line. Matching the server entry point can also terminate the calling shell before it reports the result or cleans up the temporary database.

**How to apply:** Keep the server and its cleanup in the same bounded process. Prefer the existing in-process HTTP fixtures, which close just the listener they created.

When using a fresh cluster with default `initdb` options, specify the OS user's role explicitly for disposable socket clients (for example `createdb -U "$(id -un)" -h "$testSocket" …`).

**Why:** In this workspace the PostgreSQL client's default role can differ from the cluster owner. Even a correctly isolated connection can fail with a missing role before the schema is created.

**How to apply:** Match the disposable client and test URL to the fresh cluster's owner. Do not change application roles or credentials.

## Separate independent scenarios in the change integration fixture

**Why:** The real per-operator HTTP limit applies across scenarios. A combined scenario can fail with a plain-text response where the fixture expects JSON. On a cold workspace, transforming imports alone can also consume the original test deadline even when PostgreSQL starts promptly.

**How to apply:** Give independent request-heavy scenarios their own disposable operator. Keep real rate limits and short interaction assertions intact. Distinguish cold module loading from a stalled database before diagnosing a timeout.

## Test exact age limits against the database clock

**Why:** `now()` moves between HTTP requests, so a test that writes "exactly 30 days ago" and then calls the API is always slightly past the limit. Millisecond dates in JavaScript also hide a one-microsecond difference, and a PostgreSQL interval in days changes length when the session zone changes clocks.

**How to apply:** `now()` is constant inside one transaction. Open a test transaction, write the dates relative to `now()`, and make the code under test reuse it by mocking `db.transaction` to call back with that transaction. Express day limits in hours, set a zone with clock changes, and try limits long enough to cross one.

## Database tests that start the queue worker
Load the routes module a job needs before the first sweep, as the server does at startup.

**Why:** the modules import each other in a loop, and Vitest can hand the second of two simultaneous callers a half-loaded module. On 2027-01-01 this made the queue suite fail about once in ten full runs with one call too few. The worker logs only "lost a definitive outcome" and drops the error. The server is not affected, because it loads every route before the worker starts.

**How to apply:** when a job in a test ends as interrupted for no clear reason, log the dropped error in a scratch copy first. Write it to a file, because the test runner hides console output from passing tests.
