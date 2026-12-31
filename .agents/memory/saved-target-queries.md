---
name: Saved target queries
description: How a removed device affects saved work, and how to search saved target lists without timing out
---

One removed device ID in a job makes its schedules skip the whole run, not just that device. The job editor drops removed IDs without saying so, while the template editor lists them.

**Why:** removed devices are kept in saved work on purpose, so any page that explains the effect must not suggest that the remaining devices still run. Confirmed against the real scheduler gate on 2026-12-31.

When searching saved target lists, first find the records that match, then count details for only the visible page. Turn off JIT for that transaction.

**Why:** with 2,000 schedules and 100,000 finished runs, expanding and de-duplicating every list took over four seconds and timed out. Matching first took about 0.1 seconds for current records and 1.3 for history.

**How to apply:** measure with a large disposable database before shipping a new search over saved targets, and keep history out of the query that finds current records.
