# Runbooks and fleet changes

## Start with a preview

1. As a full operator or administrator, open **Batch Jobs → Job Templates**. Create a personal template for a small set of managed devices or Smart Groups. Choose the canary, batch size, stop threshold, pauses, output checks, alerts and maintenance window there. Use a staged rollout and require Continue for the first trial.
2. Use only the configuration settings below. For example, define the text variable `node` for `/system identity set name={{node}}`. Keep credentials in credential profiles, never in templates, variable values, labels or notes. Templates, non-secret inputs, snapshots and job results persist in PostgreSQL.
3. Open **Automation → Runbooks & changes → New runbook**, choose the template and bind each input to an operator value or a locked inventory field. A binding to the managed device ID works with a numeric variable. A site binding needs an assigned site. Use **Topology** to check assignments. Inventory bindings cannot be overridden at launch.
4. Choose health, compliance, before-review backup, post-change capture and notification settings. Review, change and output validation are mandatory. An optional stop records an explicit end. Pre-check failure can stop, notify and stop, or hold until the requester retries checks. No branch can jump back to a write. Validate and save; edit creates a revision, duplicate starts a separate series. Earlier versions keep their original configuration; rebind a new revision if the source template changed or was retired.
5. Supply non-secret typed values and choose a local start (blank for now). Select **Preview change** and inspect every proposed setting and batch. Preview uses saved inventory only. `[not observed]` means missing, unsupported or unavailable evidence, not a blank value. No job, backup or approval is created until submission. Schedule a single future local time or submit now. A schedule starts checks, not an unattended configuration write.

## Check runbooks before changing a template

A runbook version stays tied to the template revision it was saved with. Every template save creates a new revision, so versions tied to the previous one can no longer be previewed. In **Batch Jobs → Job Templates**, check the effect first:

- **Edit** shows **Runbooks using this template** above **Save template**. **Retire** opens the same list before the separate confirmation. New and duplicated templates have no list because no runbook uses them yet.
- **Affected by this change** lists versions tied to the current revision. **Already outdated** versions use another revision and cannot be previewed now. **Revision not recorded** means the saved version has no readable revision; it cannot be previewed either. Counts cover all pages, with 10 versions per page and affected versions first. Each row says whether it is the latest version of its runbook.
- Select a runbook to open it in a new tab without losing your template edits. After saving the template, edit the runbook and choose **Bind current revision**. After retiring it, choose another template. Nothing is rebound automatically.
- Open change requests made from an affected version fail their next check after the template changes. The list does not count or change these requests, their approvals or any runbook.
- The check is advice, not a gate. If it cannot load, or another tab saved a newer revision, the panel says so and hides earlier results. Saving still rejects an outdated revision; retiring is still possible.

`GET /api/job-templates/impact?templateId=4&revision=2&page=1` needs a full browser session and covers only your own templates and runbooks, including when signed in as administrator. It returns titles, version numbers and template revisions, not commands, inputs or targets.

## Compare saved versions

In **Automation → Runbooks & changes → Library**, open **Compare versions** on a runbook with at least two revisions. The comparison starts with the last two saved versions. Choose any two in the same series, including the same version twice. **From** is the reference; **To** is the candidate. Switching them reverses additions and removals. A duplicate starts a different series.

- **Changes only** shows added, removed and modified fields. Clear it to see unchanged fields and missing evidence. Input positions refer to saved binding order. Step numbers show changes in sequence. Device and group references show counts and a representative position, not current group membership.
- The comparison uses saved copies, not current template settings. **Not included** is an absent option; **Not saved** means there is not enough evidence to compare. Older versions without a saved template copy can still show their recorded steps, bindings and rules. A missing, retired or revised source cannot supply its original revision for preview.
- The comparison omits scripts, input values, free-form titles and literal validation text. It compares whether an output check is enabled, not its text. A result with no visible differences does not prove the commands match. No devices, exports or execution results are read.
- **Escape** returns focus to **Compare versions** without clearing your filter. **Open preview for v…** opens the existing form for **To**. It does not submit anything. The usual template checks, preview, independent approval and requester release still apply.

`GET /api/orchestration/comparison?from=12&to=18` uses saved version record IDs, not revision numbers. Full browser sessions can compare only their own library, including when signed in as administrator. The comparison cannot merge or restore versions.

## Find a planned start

Open **Runbooks & changes → Calendar**. Each date counts all visible change requests starting on that date in the time zone shown, regardless of the current History page. A full operator sees their own requests; administrators see all requests. Counts include past, paused and cancelled requests. A number on the calendar is not a reservation or a count of active jobs.

- Select a date to see just that day. Select it again or choose **Show full month** to remove the day filter. The arrows beside the month change months. The arrows beside the page number browse up to 30 results at a time, earliest start first, then lowest change number for ties.
- Search by title or change number to narrow the counts and list across all pages. Clear the search to restore all visible starts. A search, date or month change returns the calendar list to page one without changing your History page.
- The time zone comes from your browser, not the template. For example, a request at 00:15 on April 1 in Athens belongs to April there, even if it is still March in UTC. Repeated hours count both starts; an overnight request counts only on its start date.
- Open a record to see its status and evidence. **Back to calendar** or the browser’s Back button returns to the same month, day, search and page, with keyboard focus on the record you opened if it is still listed there. The calendar loads its results again each time. Your place belongs to that visit and account: it is not part of the address, and a change to your access starts the calendar afresh.
- **View on calendar** from a preview opens the relevant day and page with that request highlighted. If you lose access, the calendar hides the results. A load error is not an empty day: use **Retry** before planning work.

## Find a change in History

Open **Runbooks & changes → History** to see change requests newest first, up to 30 per page. **Filter by title or change number** searches every change you can see, however old, not only the page on screen.

- Matching ignores letter case and treats every character as ordinary text, including `%` and `_`. Type `#42` or `42` for a change number; longer numbers containing 42 also match.
- A new or cleared search starts at page one. **Older** and **Newer** then stay within the results. Library and Calendar keep their own searches.
- A full operator searches their own requests; administrators search all of them. Another person’s change never appears as a result or as an extra page.
- **No matching changes** means the search finished and found nothing. If History could not be loaded, a message says so and offers **Retry**.

`GET /api/orchestration?page=1&q=branch%20names` returns `changes` and `more`, which says whether another page follows. `q` allows up to 100 characters, cannot be combined with `focus` and never filters `books`.

## Check for scheduling conflicts

The preview compares shared devices across **scheduled runbook requests**, including paused ones. It shows only the requester’s own records unless the requester is an administrator. The check does not include recurring Batch Jobs, completed changes or hidden records. A new preview resolves Smart Groups again; a scheduled request keeps its original target list. No warning is a guarantee of availability.

- Each interval runs from the chosen start up to, but not including, the first close of that template’s window. For example, a request starting at 02:00 does not overlap one ending at 02:00. Overnight windows belong to the weekday they open. Each template uses its own time zone; displayed times are local. If a clock change repeats an hour, check the displayed zone before submitting. A missing local time is rejected.
- A template without a window uses a one-hour estimate, not a device timeout. The check considers up to the 100 latest candidate starts; the preview flags an incomplete check. **View on calendar** opens the relevant local day and highlights the record in a new tab, even when it would normally be on an older page.
- Review the warning, then choose a different time and preview again, or submit as planned. If the calendar changed, preview again before submitting. Checks neither reserve devices nor replace approval or queue limits. Two simultaneous submissions can still compete for the same device.

## Supported configuration settings

One setting per line, no duplicate keys. Runbooks are deliberately narrower than standalone Batch Jobs. Configuration runbooks require MikroTik RouterOS. Other vendors remain available in the existing device and job tools. Use 1–100 managed devices per request, up to 12 inputs and 1,024 template characters. No free-form command steps or network discovery.

| Vendor | Template example | Input |
| --- | --- | --- |
| MikroTik | `/system identity set name={{node}}` | text or inventory name |
| MikroTik | `/system clock set time-zone-name={{zone}}` | text, e.g. `Europe/Athens` |
| MikroTik | `/system ntp client set enabled={{enabled}}` | boolean |
| MikroTik | `/ip dns set servers={{resolver}}` | individual IP address |

The local rule set validates format, not firmware support. Verify compatibility on a lab device first. Comparisons extract only recognized setting lines from an export up to 256 KiB. Unrecognized, default-omitted, normalized or oversized exports can make verification fail even when the command succeeded. Investigate a mismatch rather than resending automatically.

## Review and execution

RouterOS exports can group settings, quote values, or wrap a line with a backslash. Comparisons extract the named property within its section. New backups of devices in a finished batch do not invalidate the remaining devices. Read-only verification can finish after the write window closes. Pause returns claimed but unstarted work to the queue; an attempt already admitted to device I/O can finish.

- Reachability means a recent **saved** check, not a live test. Compliance is advisory unless required. Choose a realistic age and confirm monitoring or evidence collection is enabled. If a check holds, correct the observation or window before retrying. Pre-review backup is read-only but does contact devices after submission. Templates requiring a per-batch backup also require a pre-review baseline.
- A second authorized person opens **Approvals & compliance**, inspects the version and per-device differences, then approves or rejects. The requester releases while the approval and maintenance window are valid. Runbooks always require approval, even if general job review is off. A scoped reviewer needs review and view on every target. Scoped accounts can use their permitted device map and approval inbox; full template and backup access is required to author changes.
- A changed template, rendered setting, target set, endpoint, required permission or reviewed evidence can invalidate a request. Withdraw it and preview a new change. Expiry or lost rights block subsequent dispatches. Pause, resume, continue or cancel from the change record. Administrators may pause or cancel another operator’s running change, but never resume, continue, retry or release it for them. Cancellation closes pending input prompts. Only the requester may withdraw a review. Pausing prevents new work, not commands already sent. In-flight outcomes can take a scheduler sweep to appear. Interrupted tasks need device verification in **Administration → Operations**; acknowledgment never retries a command.
- The job retains per-device results. If enabled, a second export verifies the saved settings against the proposal. The notification step posts to the authorized Alerts inbox; existing job notification rules still apply. A named snapshot records evidence and backup references, not a database dump. Compare snapshots, add non-sensitive notes and download a JSON report. The report omits free text, device names and addresses, commands, values, credentials and raw output. Treat IDs and times as internal operational data.
- **Fleet → Topology** uses managed inventory and links explicitly documented by administrators. Search, filter by site or health, and open devices by keyboard from the map or list. Browser **Back** from a device restores your filters, view and place. Opening Topology again, or following **Locate these devices**, starts a separate view. The page labels missing links as undocumented. Reachability comes from the last saved check and shows as **stale** when that check is more than 15 minutes old, like on the dashboard. The age that a runbook sets for its own reachability check is separate. Device health is restricted separately. Large selections fall back to the list.

## Recovery and compatibility

After a released change closes, use **Plan recovery**. Check the last known-good evidence, select or create a corrective template for all or a subset of the original devices, and enter the intended settings. Review the new differences, request independent approval and release separately. Never assume a failed job changed nothing. The application does not replay a backup or silently roll back a device.

Before upgrading, drain running work and back up PostgreSQL plus the matching `.env` separately. Preserve the encryption key. Keep the same Docker project and volume. See [Windows maintenance](windows.md) for isolated restore verification. Local installs use `pnpm --filter @workspace/db run push` against the intended database before restarting services; Docker performs additive schema setup on startup. Existing schedules and bookmarks keep their URLs. New tables start empty. Restore into an isolated database, stop outgoing work, reconcile real device state and old approvals before re-enabling any schedules. A database restore is not a device rollback.

Verified here with simulated transports, saved health, two independent accounts, stale-worker recovery and disposable PostgreSQL, including a fresh schema and a direct v2.0.1 fixture upgrade. No live device or notification delivery, Windows PowerShell, Docker Desktop, or live production upgrade was tested here.

The [signed-in browser suite](../artifacts/mikro-manager/e2e/README.md#runbooks-and-topology) uses simulated requester and reviewer sessions. The **Navigation browser checks** workflow runs it in CI on Chromium, Firefox and WebKit. The hosted desktop and phone walkthrough used Chromium only, not Firefox or WebKit.
