---
name: Browser suite under load
description: How to run the runbook browser suite and read a failure that is only a whole-test timeout
---
Run the full runbook browser suite as a background task, with no type check, build or unit tests beside it.

**Why:** On 2026-12-30 the full run took about four minutes, close to the shell's five-minute limit. The long save-to-release test uses 17 to 19 of its 30 seconds even alone. With a type check running beside the suite, it ran out of time at all three screen sizes, then passed six out of six on its own.

**How to apply:** "Test timeout exceeded" at a different step per screen size suggests load. Read the saved page snapshot, then repeat that test alone before calling it load or a regression.

## Running it inside Replit

Only Chromium is installed here, at the path in `REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE`. The project config does not use that path, and its Firefox and WebKit projects cannot start.

**Why:** the installed browser version differs from the one the test package expects, so the unmodified config finds no browser.

**How to apply:** make a temporary config under the web app's ignored `.cache/` that imports the project config, sets `launchOptions.executablePath` and keeps only the `phone`, `tablet` and `desktop` projects. Say that Firefox and WebKit were not run.
