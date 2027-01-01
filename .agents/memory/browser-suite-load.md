---
name: Browser suite under load
description: How to run the runbook browser suite and read a failure that is only a whole-test timeout
---
Run the full runbook browser suite as a background task, with no type check, build or unit tests beside it.

**Why:** On 2026-12-30 the full run took about four minutes, close to the shell's five-minute limit. The long save-to-release test uses 17 to 19 of its 30 seconds even alone. With a type check running beside the suite, it ran out of time at all three screen sizes, then passed six out of six on its own.

**How to apply:** "Test timeout exceeded" at a different step per screen size suggests load. Read the saved page snapshot, then repeat that test alone before calling it load or a regression.

Start it so that the workspace stays awake until it ends, and give it a time limit.

**Why:** on 2026-12-31 a background run was lost when the workspace went to sleep. The next run took 14 minutes instead of 8 with three workers, and eight unrelated tests failed on slow page loads. All eight passed alone with one worker, in 4 to 13 seconds each.

**How to apply:** after a slow run, repeat only the failed tests with one worker. `--last-failed` reads the list from the results folder, so passing another output folder runs the whole suite again.

## Running it inside Replit

Only Chromium is installed here, at the path in `REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE`. The project config does not use that path, and its Firefox and WebKit projects cannot start.

**Why:** the installed browser version differs from the one the test package expects, so the unmodified config finds no browser.

**How to apply:** make a temporary config under the web app's ignored `.cache/` that imports the project config, sets `launchOptions.executablePath` and keeps only the `phone`, `tablet` and `desktop` projects. Say that Firefox and WebKit were not run.

## Splitting the suite, and slow machines

If the suite is run in parts, keep one split for the whole run and compare the `--list` output of the parts with the full list before saying everything ran.

**Why:** on 2026-12-31, repeating unfinished thirds as ninths left 23 tests unrun, although every part reported success.

**How to apply:** if unit or browser tests time out on unrelated pages, look at the steal value in `top`, because other machines can take the processor time. Then repeat them with two workers. The minute-by-minute scheduler calendar test is the first server test to exceed its 5-second limit.

If two workers are still not enough, repeat only the failed files with one worker and nothing beside them.

**Why:** on 2027-01-01, with 20 to 30 percent steal, a two-worker run of the web unit tests took 22 minutes and 40 tests failed on unrelated pages. With one worker, 87 of the 88 tests in those files passed in 6 minutes.

**How to apply:** read the exit line that the test command writes itself. A background task that ends with a log command reports success even when tests failed.

## A new required reply field breaks the browser suite's mocked replies

When a page starts to refuse replies without a new field, search the browser tests for the endpoint's URL path, not for the component or file name, and run the tests that match.

**Why:** on 2027-01-01 a required field was added to the Coverage reply. All unit tests and the type check passed, but both browser tests for that page failed, because their mocked replies are plain JSON that nothing type-checks and the suite runs separately.

**How to apply:** do this before finishing any change to a reply that the web app validates. A filter by test name at the three screen sizes takes under a minute.

## The first tests against a cold test server

If the tests that fail are the first ones in each run and their page snapshot is blank, the development server was still compiling. Load the sign-in page and a few large pages once before the tests, then repeat the failures at their normal limits.

**Why:** on 2027-01-01 the first page took 12 seconds cold and 1 second warm. Three tests also failed when repeated alone with one worker, only because `--last-failed` ran them first on a new server.

**How to apply:** add a `globalSetup` to the temporary config that opens the pages. Do not raise the limits in the tests.
