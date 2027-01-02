# SSH Commander

**Version 3.18.0** · [Release notes](CHANGELOG.md)

A powerful, full-stack web application for managing Mikrotik routers via SSH. Designed for network administrators who need to execute commands across multiple devices simultaneously, SSH Commander provides a modern, intuitive interface for organizing routers, building reusable scripts, and running batch SSH jobs at scale.

While built with Mikrotik RouterOS devices in mind, it works with any SSH-enabled device.

---

## Key Features

### First setup checklist

Open **Dashboard** as an administrator. The optional checklist opens for an empty fleet or when all current devices are less than seven days old and a group membership or a successful backup is missing. For established fleets, choose **Show setup checklist**. **Hide checklist** and **Show setup checklist** save only your own preference, even across browsers. Other administrators keep their own settings.

1. **Account & Security** — confirm two-factor authentication for your administrator account. Starting enrollment alone does not complete the step.
2. **Devices** — save at least one managed device.
3. **Groups** — add a current device to a group or match it with a Smart Group. An empty group does not count.
4. **Backups** — confirm at least one successful configuration backup remains in history for a current device. This milestone does not assess freshness, restore readiness or coverage of the entire fleet. Use [Backup coverage](#configuration-backup-coverage) for freshness.

Opening a link does not mark a step complete. A page opened from the checklist shows **Back to setup**, which returns to **Dashboard**, rechecks saved evidence and moves keyboard focus to the checklist, or to **Show setup checklist** if you have hidden it. The browser’s Back button does the same. You can also select **Refresh status** at any time. Membership can show **Status unknown** if rules cannot be verified or a bounded check of 100 Smart Groups and 500 devices finds no match in a larger inventory. **Retry setup** retries an unavailable read. The checklist never polls devices, runs a backup, collects passwords or starts any setup operation.

### First-use guide for operators

Operators can choose **What can I do here?** on **Dashboard** or **My fleet**. The guide lists the pages the account can open now, with a line about what each one is for. It uses the same permissions as the menu, so it never offers a page the menu leaves out. A limited account may have a permission on some of its devices and not on others; the wording says so.

When no devices are assigned, or all of them have been deleted, the guide opens by itself. It shows the username and what to tell an administrator: which devices or groups, and what the operator needs to do with them. An administrator assigns this in **Users → Access**. The page updates by itself after a change of access.

Administrators see the setup checklist instead. The guide loads nothing of its own, shows no device or group counts, starts nothing and keeps no record of its use.

### My next actions

The **Dashboard** and **My fleet** show requests that need your independent review, your approved requests to check for release, and your own held or paused changes. The nearest approval deadline appears first, in local time. Browse five items per page; the total includes all your authorized actions, regardless of the dashboard time range or History page.

Select a request to inspect it in **Approvals & compliance**, or a change to open its record. These links don't approve, release, retry or resume anything. The destination still checks permissions, evidence, expiry and maintenance windows. Scoped accounts see eligible approvals for their assigned devices, never full change records. If the summary fails to load, select **Retry**; an unavailable summary is not an empty list.

Your browser’s Back button returns to the same page of actions, with keyboard focus on the one you opened. If it is finished, focus moves to the nearest remaining action, or to the summary when none are left. The list is loaded again first, so closed and expired actions are gone. A change of account or access starts at page one.

### Maintenance window overlap warnings

In **Automation → Runbooks & changes**, select a local start before previewing. Review the shared devices and use **View on calendar** to inspect a scheduled request without leaving the draft. The check covers your visible scheduled runbooks, not recurring Batch Jobs. It is advisory; device reservations still come from the queue. See [how intervals are compared](docs/runbooks.md#check-for-scheduling-conflicts).

### Runbooks and fleet changes

- **Automation → Runbooks & changes**: select a saved Job Template, bind inventory inputs, choose the pre-check failure path and preview per-device differences. A second person must approve; the requester releases. Track starts in Calendar and outcomes in History.
- **[Compare versions](docs/runbooks.md#compare-saved-versions)**: in Library, choose **Compare versions** on a runbook with at least two revisions. Select **From** and **To**, then clear **Changes only** to include unchanged and unavailable settings. Compare saved input bindings, template references, step order, rollout settings, checks and failure rules. **Open preview** opens the **To** version’s form separately. Comparison never runs a command, requests approval or replaces a missing template with current settings.
- **[Check runbooks before changing a template](docs/runbooks.md#check-runbooks-before-changing-a-template)**: in **Batch Jobs → Job Templates**, **Edit** and **Retire** list the runbook versions that would stop previewing, separately from those already outdated. The list never changes runbooks, requests or approvals.
- **[Change calendar](docs/runbooks.md#find-a-planned-start)**: see every visible start by local date, not just the current History page. Search the whole month by title or change number. Select a day to browse its starts in chronological pages of 30; choose **Show full month** to clear the day. After opening a record, **Back to calendar** or the browser’s Back button returns to the same day, search and page.
- **[Change history](docs/runbooks.md#find-a-change-in-history)**: search every change you can see by title or change number, however far back it is. Results stay newest first, 30 per page.
- **Approval deadlines**: when the displayed deadline passes, the inbox disables decisions and dismisses the release dialog. It checks with the server before marking the request expired. Submit a fresh request after expiry.
- **Submitting a decision**: while the inbox waits for a reply, it disables competing actions and ignores repeat clicks or Enter presses. Approval still requires a separate release by the requester.
- **Rechecking a proposal**: Approve, Release and the final start button wait for a fresh inspection. You can still reject or withdraw. A successful check never starts the change on its own.
- **Decisions in progress**: a decision still being sent keeps its request locked when you close it, switch tabs or visit another page. Other requests stay usable. If the server refuses while you are elsewhere, the inbox tells you. Reloading the page or signing out clears this lock.
- **Unconfirmed decisions**: if the connection drops while you approve, reject, withdraw or release, the page says it can’t tell whether the decision was saved and locks that request. **Check status** only reads your inbox. You can decide again only if the request has not changed. A released change may already be running.
- **Unavailable approval links**: if a linked request is not in your inbox, a notice says so and **View open approvals** takes you to the requests you can see. Accounts without approval access get the same notice, with a link to a page they can use. The wording never shows whether the request exists.
- **Changed proposals**: if the snapshot no longer matches, the reviewer can reject the request or the requester can withdraw it. Submit a fresh proposal instead of approving or releasing the old one. See the [simulated checks](artifacts/mikro-manager/e2e/README.md#runbooks-and-topology).
- **Fleet → Topology**: document sites and links, filter affected devices, and open a device from the keyboard-accessible map or list. Browser **Back** returns to the same filters, view and device. Reachability shows as **stale** when the last saved check is more than 15 minutes old.
- **Change records**: inspect batches, compare snapshots, add notes, export a redacted report and plan separately approved recovery.
- See the [runbook guide](docs/runbooks.md) for supported MikroTik RouterOS settings, role boundaries, validation, an example and upgrade checks. No active discovery, automatic rollback or unrestricted runbook scripts.

### Restart-safe fleet operations

- **Administration → Operations** (`/admin/operations`) shows queue state per device, health and output archives. Use a signed-in administrator session, not an API token. The support JSON includes only status, timestamps, sizes and counts, not logs or device details. App storage is the server filesystem; database size is separate.
- **Shift handover**: choose the time zone, then enter local start and end times and select **Preview handover**. The default is the last eight hours. Use up to 48 elapsed hours, including the start minute and excluding the end minute, ending no later than now. Changing the zone interprets the same clock values in the new zone. For skipped or repeated boundaries, convert both times to UTC and select UTC.
  - **Current** shows queue blockers (one reason per waiting item, excluding clear items, plus interrupted work) and open changes by due time, regardless of the shift. **During shift** shows retained schedule slots by planned time with their latest known outcomes, and failed, partial or no-destination delivery events by creation time. Count each event once, not each recipient. Suppressed and inbox-only notices do not count.
  - Follow an underlined reference to the current authorized record or queue filter in a new tab. The preview stays fixed until you request another. Each section shows up to 20 detail rows with the matching total when available. **Incomplete data** flags omitted rows, unknown outcomes, legacy evidence, possible recording gaps or unavailable sections. Unavailable is not zero. Deleted schedules and their history are excluded; only the last 500 occurrences per schedule are retained.
  - **Print** and **Download text** separately recheck administrator access and use the preview’s creation time, range, counts, fixed labels, timestamps, warnings and numeric references. No device addresses, credentials, names, commands, messages, notes or clickable links are included. Keep the file internal. The report is not stored by the app, sent, or scheduled. Nothing is acknowledged or run. Limit: 12 previews per administrator per minute, within the Operations limit.
- **Queue → Queue bottlenecks** counts all queued, delayed and blocked items. Select a reason, such as **Device busy** or a group limit, to see matching work across all pages and what to check next. **Clear reason** or a state filter exits that selection. Counts include each waiting item once, in worker decision order: run and batch holds first, then fleet pause, interrupted or occupied device, global capacity, operation type and the first matching full group. Capacity includes active terminal reservations.
- **Oldest** measures time since queue entry, not time under the current restriction. The observed time is local; the page refreshes every six seconds. Stored states reflect the last worker decision, while reasons reflect the current snapshot. **No current blocker** does not promise dispatch or predict a start time. Reviewing or refreshing never starts work, acknowledges an interruption, changes limits or contacts devices.
- Check stale or missing evidence before acting. A refresh failure or a snapshot 20 seconds old is flagged. Active reservations with missing or expired heartbeats still occupy capacity until the worker resolves them. Above 25,000 combined waiting, active and interrupted items, use state filters instead of a partial explanation. Group evaluation is bounded to 25,000 devices, 1,000 groups, 200,000 links and two million membership checks or traversal steps. If membership is incomplete, unconfirmed reasons are marked unavailable. Queue reads allow four seconds per database statement.
- **Limits**: up to 32 global slots (default 12), with up to 16 additional group caps. Each device reserves one slot and counts toward every matching cap. Firmware and standalone backup workers also have ceilings of 3 and 8. Pausing stops new dispatches, not work already running. Cancel jobs or upgrades from their detail screens. Pending standalone backups can be cancelled in Operations.
- A **Deleted group** in Limits has no members. Its saved cap does not block work or hide other groups' limits. Remove the obsolete entry before saving new limits.
- **Recovery**: pending devices resume under current permissions and approval expiry. A batch pause, delay or Continue gate survives restart. Lost workers stop renewing their claims; after about a minute, a device without a definitive outcome appears as Interrupted. Check the prior worker has stopped and verify actual device state before selecting **Verify device**. This clears the block without running anything. Submit a separate reviewed change if needed. Live input and terminal streams cannot migrate between processes; use one app instance for these sessions.
- **Retention**: no new archive or deletion policy is active by default. Preview a batch, then type ARCHIVE or DELETE to run once and save the chosen daily setting. Archiving moves older superseded successful output and connection logs into PostgreSQL, not offsite. Browse archives to restore to the original task before expiry. Deletion uses days since archival, is permanent and never removes the job or task record. Restore does not exempt a result from the next pass. Existing audit, alert, policy and backup retention are separate.
- **Windows**: see [Docker Desktop on Windows](docs/windows.md) for installation from GitHub, updates, health, verified backups and isolated restore. New PowerShell installs bind to loopback. Older source installations keep their LAN binding unless APP_BIND is set.
- **Daily Windows database backups**: [preview and test a private local schedule](docs/windows.md#schedule-database-backups). This protects the app database, not just device configurations. Registration is opt-in, separate from Install and Update.

### Permissions, approvals and compliance

- **Users → Access** (administrator): choose a device or group, select operations, add the grant, then preview and save. Group membership, including nested and smart groups, resolves live. Grants combine; viewing the device is required for every operation. Export additionally requires permission to run jobs, and terminal additionally requires the account-level switch. Clear grants → Preview access → Revoke fleet access leaves only account access. Saving scoped access replaces the legacy operator role’s broad fleet permissions. New and demoted operators start scoped with no grants. Existing operators retain legacy behavior until explicitly scoped. Administrators retain recovery access and cannot delete or demote themselves.
- **My fleet** is the restricted operator view. Search assigned devices, view permitted telemetry and policy results, submit direct-device jobs, inspect owned runs and export permitted results. Whole-fleet features, mixed-scope jobs, shared searches, templates, scheduled job editing and raw job streams are unavailable in this view. Only use noninteractive commands; confirmation prompts are answered automatically. Access changes refresh navigation and the page switcher. API tokens remain bounded by their owner and read/write scope; do not combine a token and a browser session.
- **Approvals & compliance → Approval requirements** (administrator): optionally protect all script jobs and/or firmware upgrades for 1–168 hours. Configure a second eligible reviewer first. Script review disables raw terminals and extra free-form job input. Do not embed secrets in commands; sensitive lines cannot be approved. Reviewers must have review access for every device; firmware review requires another admin. The requester cannot approve. Approve or reject with a reason; the requester can withdraw or explicitly release an approved change. Expiry runs from submission, including dispatch. Scripts, settings, resolved targets, applicable schedule and templates must still match. Withdraw stale requests and submit fresh ones. Scheduled occurrences are queued when due; each needs its own release before the next occurrence changes the schedule. Empty groups skip a slot without disabling recurring schedules. A rejected, withdrawn or expired retry can be submitted again because it never ran. Approval never starts an automatic remediation. Decisions and settings changes require a signed-in session.
- **Approvals & compliance → Policies**: select an existing golden configuration and a maximum backup age, then preview and save. Each policy has its own literal required and ignored assignment fields (up to 20 each), not the drift page’s regex rules. Exceptions require a group member, reason and UTC expiry within a year. Saving as an admin approves these fields and exceptions. Compliant and noncompliant reflect comparison against the latest successful backup; missing, malformed, stale or oversized evidence is unknown. Exempt applies only until the exception expires. Checks run on save, manually and during maintenance. Findings include a redacted explanation and backup reference. History shows the latest 500 authorized checks, including retired policy revisions. Superseded or retired results are pruned after 90 days. No commands run during policy checks.

### Review configuration baseline revisions

Open **Maintenance → Configuration Drift**. Each group can have one active baseline. **Check Now** compares stored successful backups, not live routers. Results show the actual baseline revision and backup ID. **Revision unknown** means the result predates tracking: it is not proof that the device matches the current baseline. Unchecked devices do not count as in sync.

**Drift started**, under **Last Checked**, is the first check that found the device's current difference. Checking the same difference again keeps it. A changed or returning difference, or a new baseline revision, gets a new one. **Drift start not recorded** means that the difference was found before starts were saved. Devices that match the baseline show no start. The [dashboard list](#fleet-health-and-notifications) uses the same start.

**View Diff** shows the normalized line range, recognized RouterOS sections, command verbs and setting names. `−` is the baseline; `+` is the device. Values appear as `[hidden]`. For a single replacement in a section, **Changed** identifies the recognized properties that differ, even when both masked lines look alike. Unknown text stays hidden. New checks retain section context even when the header is far from the change. Older patches can say **Section not recorded**. The display stops at 100 ranges or about 300 lines; the totals still count the full difference. An unchanged drift incident keeps its existing acknowledgement or snooze on the first post-upgrade check.

1. As an administrator, choose **New Golden Config** or edit a baseline. Select the target group, enter a name and supply a short reason (3–160 characters). Never include credentials in names, exports, rules or reasons. A proposal must fit the 1 MiB request limit. Up to 100 ignore patterns of 512 characters each are allowed.
2. When editing, leave **Replace configuration** and **Replace ignore rules** unchecked to keep stored settings. To change one, supply its complete replacement. An empty replacement rule list removes all ignore rules. The editor does not fetch the old export or patterns.
3. Choose **Preview changes**. Review the group IDs, rule counts and changed sections. Equal line counts may still indicate different values. Unknown sections are grouped under **Other settings**. **Back to edit** discards the preview. **Save revision** checks the starting revision again; if another administrator saved first, close the editor, refresh and review their changes before resubmitting.
4. Run **Check Now** and recheck linked policies. Changing a baseline moves previous drift results to history. A policy needs fresh evidence against the new definition; earlier checks retain their original verdicts. There are no automatic device edits, exceptions or restores.
5. Use **View revisions** on a baseline or **Revision history** for all baselines, including retired ones. **Compare revisions** starts with the preceding revision; select another earlier number for a wider comparison. **View results** shows the last retained verdict per device for that revision, not every repeated check. Compare the recorded backup IDs to distinguish a baseline change from a different capture. Unversioned results are separate under **Revision unknown** on the initial entry. A backup reference does not extend backup retention.

**Retire baseline** stops checks and releases its group. Deleting the target group through the app also retires its baseline. Linked policies no longer have an active baseline; they are not silently pointed at a replacement. Revision history retains the group ID, recorded name, account ID, timestamps in UTC and reason. Comparison shows section names and line counts, never the original configuration or regexes. Missing or unreadable snapshots are reported as unavailable. Keep the database and original credential encryption key secure: saved revision contents and archived verdicts are encrypted, while the live working tables still contain operational configuration data. Existing backup, audit and policy retention rules remain separate.

### Review compliance exception deadlines

In **Approvals & compliance → Exceptions**, administrators can review deadlines across current, non-retired policy revisions. **Upcoming** shows the earliest deadline first and flags the next seven days (168 hours). **Expired** shows the most recently ended exceptions first. The expiry instant itself counts as expired. If a device has several entries in a policy, the first unexpired one in the saved definition takes precedence.

- Filter by **Policy**, **From date** or **Through date**. Both calendar dates are inclusive. Choose UTC or your browser’s local zone under **Dates in**. UTC is always shown for exact expiry; local display also includes the time zone. Date filters follow calendar boundaries even across clock changes.
- Each row shows the device, policy ID and revision, exact expiry and latest check for that revision. A missing, expired or superseded check needs review independently of the exception. An expired exception does not prove a device is noncompliant. **Review policy** opens only the specified current revision. If it changed or was retired, return to Exceptions instead. Prior results remain in **History** under the existing retention rules.
- Only current members of the baseline group qualify, including nested and Smart Group members. An exclusion count flags unavailable baselines, deleted devices or former members without displaying their identities. The view refreshes on return, at the next deadline and every 30 seconds while open. **Refresh** tries again if a complete list cannot be verified.
- The view is read-only, with 25 deadlines per page. It never extends exceptions, evaluates policies, sends notifications or changes enforcement. It supports up to 500 active policies with exceptions, 100 exceptions per policy, 20,000 devices and the existing inventory membership limits. A failed or over-limit read does not present partial results.

### Who has access to a device?

As an **administrator**, open **Devices → device name → Device access → Review access**. The read-only panel lists accounts with effective view permission, ten per page. Search by all or part of a username and select **Search** to filter across pages. **Clear** restores all accounts. **Refresh access** rechecks the selected device against current grants, group membership and approval rules. This review never contacts the device.

- The permission labels show what the account can do on this device now. Expand the source line to compare assigned operations before restrictions. Direct grants combine with grants inherited through groups, nested groups and Smart Groups. An administrator has role-based fleet access; a legacy operator has broad access without review rights. An operator with an explicitly empty grant list has no device access.
- Restrictions explain why, for example, a terminal grant is ineffective when the account switch is off or job approval is required. Approval policy blocks terminals even for administrators. Export requires permission to run scripts, and operators can export only their own runs. Multi-device work still requires permission on every target. Reviewers cannot approve their own requests.
- Choose **Access editor** for an operator to open the existing **Users → Access** dialog. Opening it makes no changes. Administrator access is role-based and has no grant editor. After any changes, return to the device and refresh.
- A failed or denied read shows no account list or totals. If more than 5,000 accounts match the username search before permission filtering, narrow the search. The review also stops rather than showing partial results if group membership cannot be verified (up to 1,000 group definitions, 200,000 combined device links and nesting links, and six seconds per database statement).

### Fleet health and notifications

- **Dashboard → Needs Attention** counts waiting device tasks, unreachable devices at the last recorded check, failed or partially successful jobs, changed device/baseline pairs, missing or older-than-24-hour successful backups, and unfinished upgrade tasks. Each count opens a paged list linked to source records, newest first. **Overdue backups** instead lists the device with the oldest last successful capture first, then by name, like [Coverage](#configuration-backup-coverage). Devices that were never backed up follow under their own heading, by name, with the date they were added. **Outages** lists the device with the oldest open outage first, then by name, and shows when the outage started next to the latest check. The start is the first failed check, so the device can have been offline a little longer. A device whose latest check is more than 15 minutes old is marked **Not checked in the last 15 minutes**, because it may be back online; its device page shows the same check as *Stale*. If the newest check of the whole fleet is that old, the dashboard and the Outages page say that **device checks are late or have stopped** and when the last one was, because a device that went offline after it is not counted. The age of a check is judged by the server's clock, so a wrong clock on your computer neither shows nor hides these messages. If this stays, look for `[Reachability]` errors in the API server's log. Devices without any recorded check get their own message, which a new fleet shows until its first check. Devices whose latest check failed but that have no recorded start follow under their own heading, by name, without a start time. **Configuration drift** lists the device whose current difference was found first at the top, then by name, and shows that start next to the latest check. Checking the same difference again keeps the start. A changed or returning difference, or a new baseline revision, gets a new one. Differences found before starts were saved follow under their own heading, by name, without a start time. The list, its count and the alert inbox include only devices that still exist and are in the baseline's group, also through child groups and Smart Groups. Results of other devices stay in [revision history](#review-configuration-baseline-revisions). A device that returns with the same difference keeps its start. Customize stores your widget and range choices per account. Trends use UTC calendar days including today; missing dates have no percentage. Availability is successful checks divided by total checks. Job success counts completely successful runs among completed and failed jobs. Firmware coverage means a recorded OS version, not current patch status. Upcoming maintenance lists the next scheduled runs in the selected forward period.
- **Alerts → Inbox** combines current issues and 30 days of alert history. Delivery duplicates are grouped by type, source and UTC day; job failures share the job identity. Read and acknowledgement states are personal. Acknowledging never answers an SSH prompt or suppresses delivery. Operators see only their own job events; legacy job alerts without an owner link remain admin-only. Current data refreshes every 30 seconds.
- **Snooze** an unacknowledged outage, failed job, drift result, overdue backup or eligible alert for **15 minutes, 1 hour, 4 hours or 24 hours**. The server sets the deadline and the inbox shows your local return time. Open **Snoozed** to see reminders in return order, filter by type or choose **Bring back**. If saving fails, the item stays visible; choose **Retry**.
- Snoozed items leave your active lists and unread count without being marked read or acknowledged. They return in their previous read state if still relevant and visible to you. Opening the source still marks it read. The inbox refreshes at the deadline and when a sleeping tab resumes. Waiting prompts, active upgrades, approval or change notices and compliance findings cannot be snoozed. Other accounts, dashboard issues and outbound delivery are unaffected.
- A snooze applies to one occurrence. A new delivery in the same group appears immediately in **All statuses** and keeps the group's read and acknowledgement state. Rechecking the same configuration difference does not end a snooze. A changed difference, or drift that returns after recovery, appears immediately.
- **Devices → device name → Device health** shows daily checks and up to 30 outage periods. The duration starts at the first observed failed check and ends at recovery or the last check. Completed outages are retained for 90 days. Admins can opt individual identified RouterOS devices into read-only monitoring every 5, 15, 30 or 60 minutes using existing SSH settings. No discovery or changes are performed. The collector claims up to 12 devices per pass with three concurrent reads, bounded output and timeouts, and backs off on failures up to six hours. The page offers the latest 24 samples from 30 days of history. Stale readings include samples older than two intervals or followed by a failed attempt. Sensor availability and interface counters depend on the device and permissions. Interface readings cover up to 64 interfaces. Tunnel status reflects the running flag, not end-to-end reachability. Missing values, incomplete pool ranges and incomplete expiry data are not treated as healthy.

### Recorded firmware inventory

Open **Fleet → Firmware inventory** or follow **Firmware inventory** from Upgrades. Select a **Device group** to compare stored versions for the same vendor and model. **Refresh inventory** rereads saved metadata only. This view does not contact devices, check vendor feeds, assess support, recommend releases or start upgrades.

- Counts cover the entire permitted selection, not just the current page. Devices in overlapping, nested or Smart Groups count once. Administrators and unrestricted operators can filter by any group or **Ungrouped**. Scoped operators see only devices with view permission and filters for groups explicitly granted view access. **All permitted devices** also includes direct grants.
- A **mixed model** has the same known vendor and model but more than one known recorded version. Blank or missing values display as *Unknown*; missing versions do not count as a second known version. Comparisons trim surrounding spaces and otherwise preserve recorded spelling and case.
- Select **Mixed versions only** to list just the mixed models, across all pages of the group. Their devices without a version stay in the list as *Unknown*, marked **Not counted as a version**. The heading counts the affected models and devices; the totals at the top still cover the whole selection. A model is mixed only if the devices you can view in that group have different versions, so it can be mixed for **All permitted devices** but not for one site.
- Use **Last observed** to find records that need checking. **Over 30 days ago** lists devices whose last observation is older than the **Age limit**; choose a limit from 7 to 365 days. **Date unavailable** lists devices without an observation date, which never count as old. Totals for both cover the whole selection. Ages run back from the **As of** time in 24-hour days, and an observation exactly at the limit is not over it.
- An old or missing date says nothing about whether the firmware is out of date. The filter reads saved dates only and never uses the date a device was added. To record a new observation, an administrator can run **Fingerprint** from **Fleet → Devices**.
- Combine **Last observed** with **Mixed versions only** to see just the old or undated devices of mixed models. All versions in the selection still decide which models are mixed, so a listed model can show a single version.
- Choose a device count to see its exact device list. The observation date is the last saved device identification time, shown locally, not an installation date. If it is absent the list says **Observation date unavailable**. Open a device by name, or choose **Back to breakdown** to recover the group, filters and page. Your browser's Back button returns from a device to the same list. If the matching device set changes, reopen the count from the refreshed breakdown.
- Both lists show up to 25 rows per page. The read stops instead of returning partial results above 50,000 inventory devices, 1,000 groups, 200,000 direct or nesting links combined, 2 million Smart Group–device pairs or 2 million membership traversal steps. Each query has a six-second limit; each account can make 45 inventory requests per minute.

### Start a firmware upgrade

As an administrator, open **Maintenance → Upgrades → Start Upgrade Run**, or choose **Plan upgrade** for devices you have selected. Check the targets, then choose **Confirm & Start Upgrades**. Devices may reboot. If upgrades need approval, the button says **Request approval**, and nothing starts until another administrator approves and you release it.

- **No upgrade was started** means the server refused the request, for example because a selected device was deleted or a group has no devices. The window stays open with your targets, so you can correct them and start again.
- **We can’t tell if this upgrade started** means no confirmation came back. The window closes, and the message stays above the runs until you dismiss it, start another upgrade, reload the page or sign out. The page never sends the request again by itself, and a reload does not open the window again.
- Before you start it again, choose **Refresh runs** and look for a run created at about the time in the message. If upgrades need approval, also look for a new request in **Approvals & compliance**. A second request creates a second run for the same devices.
- **Could not load upgrade runs** and **Could not refresh this list** do not mean that no run was started. Choose **Retry**.

### Configuration backup history

**Maintenance → Backups → History** lists every retained version and failed attempt, newest first, 50 per page, with the exact total. Use **Filters** to choose a device or kind. Browsing only reads saved records; it never contacts a device or starts a backup.

- **Search** looks through the whole history, not just the page on screen, and works together with the filters. Type part of a device name or address, or a complete record number such as `42` or `#42`; the number is shown under each device name. Letter case does not matter, and characters such as `%` and `_` are ordinary text.
- Each record keeps the name and address the device had when it was saved, so search finds removed devices, and finds a renamed device under its old name. To see every record of one current device, use the **Device** filter.
- A new or cleared search starts at the first page. **No backups match** means the search finished and found nothing.
- Opening a version keeps your place. Close it, or use browser Back, to return to the same search, filters and page. The address holds the search, filters, page and record number, so you can bookmark it.
- To compare, select any two successful versions, even on different pages or from different devices. The comparison always runs from the older version to the newer one. A failed attempt has no configuration to compare.
- If deletions or the retention limit remove the page you are on, the list moves to the last remaining page. New backups are added at the top, so later pages shift down.
- A message tells you when a version no longer exists, when you no longer have access, or when the history could not be loaded. None of these mean the history is empty.

#### Run a backup from History

Choose **Run Backup**, select devices or groups, then **Start Backup**. **Backup Started** means that the server accepted the request, not that the backups worked. They run in the background and can wait in the queue. History lists an attempt when it has finished.

- Before you start, the window names the chosen devices that already have a backup waiting or running, including devices from a chosen group. The labels mean the same as [in Coverage](#back-up-devices-from-coverage). It is only a warning: if you start, every chosen device is backed up, and these get another one.
- The window reads the queue when it opens and every 15 seconds while it stays open. This starts nothing and contacts no device.
- **We can’t tell if these devices already have a backup waiting or running** means that the queue could not be read. It does not mean that nothing is waiting. Choose **Check again**, or start anyway.
- **No backup was started** means the server refused the request, for example because a selected device was deleted or a group has no devices. The window stays open with your targets, so you can correct them and start again.
- **We can’t tell if these backups started** means no confirmation came back. The window closes, and the message stays above the list until you dismiss it, start another backup, reload the page or sign out. The page never sends the request again by itself, and a reload does not open the window again.
- Before you start them again, choose **Refresh** and look for a later attempt for each device. If its configuration has not changed, there is no new record. Instead, **Last confirmed** on an older record shows a later time. Then look in [Coverage](#configuration-backup-coverage) for **Backup waiting** or **Backup running**, or choose the same targets in **Run Backup** and read its warning. A second request backs up the same devices twice.

### Configuration backup coverage

Open **Maintenance → Backups → Coverage** as an administrator or an unrestricted operator. The same whole-fleet permission protects History and Coverage. Scoped operators cannot read either. **Refresh** reads saved metadata and queue records only. It does not contact devices, queue a capture, change retention or check the Windows database backup.

- **Current** means the last successful capture is at most 24 elapsed hours old, including exactly 24 hours. **Overdue** means older than 24 hours. **Never backed up** means no successful version survives in history, including devices with only failed attempts. These match the dashboard’s backup rule. This is not a test of whether the configuration can be restored.
- **Latest attempt failed** is separate. A device can be current and still have failed on the next attempt. Identical successful exports update the confirmation time on the retained version; that time counts for both freshness and latest attempt. Deleted or pruned attempts cannot appear.
- **Failed on 2+ days** finds devices whose backups failed on at least two different days, out of today and the six days before it. Choose it under **Status**. The page shows the dates and the time zone, which is your browser’s. Several failed tries on one day count as one day. Each affected device shows its failed attempts and days next to its last success and latest attempt.
- With **Overdue**, the device with the oldest last successful capture comes first, then by name. With **Failed on 2+ days**, devices with the most affected days come first, then those with the most failed attempts, then by name. Every other status is sorted by name. The order covers every matching device in the selected group, not just the current page, and is shown above the list. Each page uses the latest records, so devices can move to another page while you browse, for example when one of them is backed up. Return to page 1 to see the worst devices now.
- These counts cover only the failed attempts still saved. Deleted attempts are missing, and failed attempts older than seven days can be removed when a new version is saved. An unchanged success only updates the last success time, so the counts cannot show whether failures happened in a row. A device without a count has no saved failures for those days, which is not proof that every backup worked. The reason for a failure is only shown when you open the attempt.
- **Whole fleet** counts each current inventory device once, regardless of the selected group, status or page. Group counts include nested groups and live Smart Group membership. Overlapping groups are not additive. **Ungrouped** means no membership. History for deleted devices does not count.
- Choose a group name or use **Group** and **Status** to filter the device list (25 per page). **View history** opens every retained version and attempt for that device in [History](#configuration-backup-history). Click the capture or failed attempt timestamp to open that specific retained record. Use browser Back to return to the filtered list. Times are displayed locally.

#### Back up devices from Coverage

1. Select devices in the list, or **Select all** on the current page, and choose **Back up**.
2. Check the names in the question. It points out devices that already have a backup waiting or running. If you start, they get another one. **Start backups** contacts these devices and saves their configuration. **Cancel** starts nothing.
3. The page says when the backups were started. This does not mean that they worked: they run in the background and can wait in the queue. The list is read again by itself once after the request. Choose **Refresh** to update it later.

- **Backup waiting** and **Backup running** under a device name mean that the queue held a backup for it when the list was read, whoever or whatever started it: a person, the daily schedule or a runbook. If one is running and another is waiting, the device says **Backup running**. Nothing else about the queue is shown.
- A device without either label had no backup in the queue at that moment. That covers finished, failed, cancelled and interrupted backups, so it does not mean that the last one worked. After an interrupted backup, later ones for that device keep waiting until an administrator verifies it in **Operations**.
- A backup that a staged rollout or a firmware upgrade takes as one of its own steps is not shown.
- Changing the page, **Group**, **Status** or the account clears the selection. **Refresh** keeps it, except for devices that are no longer on the page.
- **No backup was started** means the server refused the request, for example because a selected device was deleted. One deleted device refuses the whole request. Choose **Refresh**, check the selection and start again.
- **We can’t tell if these backups started** means no confirmation came back. The page never sends the request again by itself. Choose **Refresh** and look for a backup that is waiting or running, or a later attempt, before you start them again, because a second request backs up the same devices twice.
- The same permission as **Run Backup** in History applies, and each accepted request is in the audit log. Reading, filtering and paging Coverage never start a backup.

Incomplete reads hide the totals. Reset the filters if a group was deleted, or refresh for a new snapshot. A read stops rather than truncating at 50,000 devices, 1,000 groups, 200,000 direct and nesting links, 2 million device–Smart Group pairs or 2 million membership traversal steps. Each query has a six-second limit. The coverage endpoint allows 45 requests per account per minute.

### Smart Groups and staged rollouts

1. In **Device Groups**, preview rules using **all** or **any**. Admins can save, edit and delete shared Smart Groups. These groups can be children of manual groups but cannot contain manual members or children. Text matching ignores case. Reachability uses the last recorded check, drift matches any out-of-sync comparison and backup age uses elapsed 24-hour periods since the latest successful capture (including unchanged captures). Missing data only matches `?` or Unknown. No rule initiates a network scan.
2. Open **Batch Jobs → Job Templates** or **Plan rollout** in New Job. Add snippets or code and type `{{variable}}` to declare a number, boolean, IP or single text token. Do not use secrets: resolved commands are part of job history. Use normal jobs for spreadsheet inputs. Preview the actual order and script before confirming. Edits and retirement leave past jobs and saved schedules intact. Disable a schedule separately in Scheduler.
3. Choose all at once, sequential or staged (canary first). Each dispatch handles up to 20 devices. Reaching the cumulative failure count stops the next dispatch. An unsuccessful required backup always stops dispatch. Validation checks failure signals and optional case-sensitive output text. Connection retries apply only to auto-confirm mode. Alerts follow configured alert rules. Pause and cancellation prevent further dispatches; already sent commands may finish. Resume does not approve a Continue gate. There is no rollback.
4. Schedule once or at an interval of at least five minutes. Start time uses your browser clock. Window boundaries use the chosen IANA time zone and local start weekday, inclusive start and exclusive end. Overnight windows close the next day. Both occurrences of repeated clock minutes are valid; nonexistent minutes never match. Scheduler checks actual dispatch time, not only the planned time. Changed or empty targets and closed windows block new starts. An interrupted rollout is not replayed. Check skipped tasks and verify device state before creating a new run.

### Personal sidebar shortcuts

1. Select **Pin pages** in the sidebar or phone menu. If you already have pins, select **Edit** beside **Pinned pages**.
2. Choose up to five available pages. Use the up and down arrows to reorder them or the crossed-out pin to unpin one. You can tap the controls or use **Tab** and **Enter** or **Space**.
3. Choose **Save pins**. Pages move to the top of the menu, below the fixed links, instead of appearing twice. The order follows your account across devices. If saving fails, your previous menu stays in place and you can retry or cancel.

**Restore defaults → Save pins** returns all pages to their usual places. **Cancel** discards only your edits. Dashboard, Alerts, Approvals & compliance and Account & Security stay in their usual locations when available. Fixed links do not count toward the limit. Only pages you can access are shown. The editor is absent when no pages are eligible. A pin never grants access, and pages disappear when your permissions no longer allow them.

### Open and closed menu sections

Select a section heading in the sidebar or phone menu to open or close it. The choice is saved to your account at once and applies in every browser you sign in to. A browser that is already open picks it up when you return to its window. It is separate from pinned pages, and another person signing in on the same browser sees their own layout.

The section holding the current page opens by itself, for example from a bookmark or page search. This does not change your saved choice, so the section closes again when you leave it. You can still close it while you are there.

**Reset menu sections**, at the end of the menu, returns to the usual layout: everything open except **Administration**. It appears only when your layout differs. If a choice cannot be saved, the menu says so, keeps it until you reload the page and tries again when you open another page.

### Finding a device or job

Use the **Fleet**, **Automation**, **Maintenance** and admin-only **Administration** sections, or choose **Search pages** at the top of the sidebar or phone menu. You can also press **Ctrl+K** (**Cmd+K** on macOS) outside an editor or open dialog. The switcher includes pinned pages and understands common alternatives, such as **routers** for Devices, **schedules** for Scheduler and **scripts** for Snippets. It lists only pages you can access. The waiting count follows **Batch Jobs** when pinned; otherwise it appears on **Automation** when that section is collapsed.

1. Open **Fleet → Devices**. Follow a device name to its bookmarkable `/routers/:id` overview. It shows the last recorded SSH-port check, firmware, backups, drift and recent activity, without connecting to the device. Missing results are unavailable, not failures. Operators see only their own jobs; admins see all jobs.
2. Start a job or backup review, open a terminal if granted, or plan an upgrade as an admin. For multiple devices, select their checkboxes on the Devices page. Review the selected names and addresses before starting. A missing device must be removed or reselected; it is not silently dropped.
3. Return to the list to continue from your recent filter, sort and selection. Clear the selection with the × control. Changing the search or applying another saved view clears it. Selections are not part of a shared bookmark.

### Leaving an unfinished batch job

If you change a job and choose another page, use the page switcher, go Back within SSH Commander or select **Sign Out**, the app asks whether to discard your changes. **Stay** or **Escape** keeps the editor open with your script, target selections, execution order, spreadsheet mapping and settings. **Discard** continues to the requested page without saving, scheduling or running a job. **Discard and sign out** also signs you out.

Opening a new, copied or scheduled job, arriving with devices already selected, searching for targets and opening a preview do not count as edits. A failed validation or save leaves your changes protected. A successful submission continues to the job, approval or scheduling page without a warning. **Plan rollout** passes eligible settings directly to the template editor in memory, not through browser history. It is unavailable while spreadsheet data is loaded.

For reloads, closed tabs and navigation away from the site, the browser controls the wording and may suppress the warning, especially on mobile. This is **not autosave**. The warning does not store a draft in your browser or recover work after a crash, session expiry or access change.

### Leaving an unfinished schedule

**New Schedule** and **Edit Schedule** give the same warning. This includes the form that opens after **Save & Schedule**: the job is already saved at that point, but it will not run until you create its schedule. **Stay** or **Escape** keeps the name, job, dates and recurrence, including choices for a schedule type you are not using at the moment. **Discard** leaves saved jobs and schedules as they are and never creates, updates or runs anything.

A preset job with its suggested name and a schedule you have just opened do not count as changes, and undoing a change removes the warning. A failed save keeps your changes protected. The limits for reloads and closed tabs above apply here too. The warning does not change when schedules run.

### Retrying part of a job

Open a finished job in **Automation → Batch Jobs**. **Retry failed** includes eligible failures, including connection failures. **Retry unreachable** is limited to confirmed direct connection failures before command execution. An old task without this information is not treated as unreachable. These are different from rerunning the whole job, which can include successful devices and current group members.

- Review the included and excluded devices. Inspect earlier output first: a failed command may already have made changes. Do not repeat a non-idempotent command until you know it is safe.
- The server rechecks eligibility when you confirm. It excludes successes, warnings, active operations, missing devices, changed addresses, duplicate outcomes, missing or unresolved commands and previously claimed tasks. Selective retry supports up to 5,000 original tasks.
- The new run uses the original resolved commands, timeout, retry settings and prompt mode with current device credentials. It never recalculates group membership or reassigns spreadsheet rows by the smaller list's position. Follow the job links to review the result. If a retry fails, retry the new failure from its own job.

### Multi-User Authentication
SSH Commander supports multiple users with role-based access control. Administrators can create and manage user accounts with two distinct roles:
- **Admin** — Full access to all features including user management
- **Operator** — View devices, run backups and jobs, access scripts and use terminals when granted. Inventory changes and firmware upgrades require an admin.

Sessions are managed securely with encrypted passwords and cookie-based authentication.

### Router Management
Maintain a centralized inventory of all your network devices:
- Add routers individually with name, IP address, SSH credentials, and optional description
- [Review device imports](#review-device-imports) from `.xlsx` or UTF-8 `.csv` files. Start from a [blank template](#start-from-a-blank-template), compare addresses and SSH ports, filter conflicts and select new rows.
- **Filter & sort bar** — search by name or IP, sort by name, IP address, or date added with ascending/descending toggle
- Review [device deletion impact](#review-device-deletion) for one device or a selection.

### Review device imports

1. As an administrator, choose **Fleet → Devices → Import → Choose spreadsheet**. Use a comma-separated UTF-8 CSV or the first sheet of an unencrypted `.xlsx` workbook. Convert `.xls` first. Use plain values rather than formulas or links. Put headers in row 1. For example:

   ```csv
   name,ipAddress,sshPort,sshUsername,description
   Branch,branch.example,22,admin,Main
   Branch alternate,branch.example,2222,admin,Alternate port
   ```

2. Check **Column mapping** and the original source rows. The browser reads the file locally and sends mapped fields **without passwords** for comparison. CSV numbers refer to the first physical line of a record; empty rows are ignored. Keep the same number of fields in each CSV record, including empty fields.
3. Filter **New**, **Invalid**, **Repeated**, **In inventory** or **Name conflict**. Only new rows are selectable, initially all selected. **Clear selection** and **Select all new** apply across pages and filters. Review the total, then choose **Import _N_ devices**. Only selected rows send passwords. The server rechecks conflicts at save time and shows the result for each submitted row.
4. **No existing device is updated or contacted.** Correct any issues in the original file and choose **Another file** to compare it again. Already imported endpoints will be skipped. If confirmation is interrupted, check Devices and the Audit Log, then compare again before retrying.

**Matching:** An endpoint is a normalized address plus SSH port. Hostnames ignore case and a final dot; standard IPv4 and IPv6 literals are supported, including bracketed IPv6. Different spellings of the same IPv6 address match. No DNS lookup or alias discovery occurs. The first eligible row wins; later copies are marked repeated. Invalid or name-conflicting rows do not reserve an endpoint. Device names are trimmed, case-sensitive and unique even across ports. Rename devices in the spreadsheet to resolve name conflicts.

**Columns and limits:** `name` (1–128 characters) and `ipAddress` (IP or ASCII hostname) are required. `hostname` maps to name; `host`, `ip` and `address` map to ipAddress. Optional `sshPort` is a decimal integer 1–65535 (blank defaults to 22), `sshUsername` defaults to `admin` (128 characters), `sshPassword` preserves spaces (1,024 characters) and `description` accepts 1,000 characters. Use single-line fields without control characters. Use text cells to preserve leading zeroes. Unknown columns are ignored; duplicate mapped headers are rejected. Keep files private, especially if they contain passwords.

Files are limited to **2 MiB**, **10,000 data rows** and **64 columns**. Workbooks allow up to 512 archive entries and 16 MiB of declared expanded data. Each JSON request is limited to **1 MiB**; split large files or select fewer rows for confirmation.

**API clients:** Post `{"routers":[{"sourceRow":2,"name":"Branch","ipAddress":"branch.example","sshPort":22}]}` to `/api/routers/import-preview`, then submit selected rows to `/api/routers/import` with optional `sshPassword`. Both admin endpoints share a 20-request-per-minute limit per account. Source numbers must be unique integers from 2 to 1,048,576; omitted values default to the zero-based request index plus two. Match results by `sourceRow` or `index`, not name. `skipped` counts conflicts, `failed` counts invalid rows and errors, and `created` counts new records saved. A preview does not reserve an endpoint.

#### Start from a blank template

Choose **XLSX template** or **CSV template** in the Import dialog. Both have every supported header in row 1 and no devices, passwords or sample rows, so an unfilled template cannot be imported. The browser makes the file. Downloading it sends nothing to the server and adds no devices. The dialog marks the required columns.

- **XLSX** suits spreadsheet apps. Every cell in the six columns of the **Devices** sheet uses the text format, which keeps values such as `007` as typed. Pasting can replace that format, so paste values only. Keep **Devices** as the first sheet. The **Guide** sheet lists the columns and limits and is never imported.
- **CSV** suits text editors and scripts. It cannot store cell formats, so a spreadsheet app may change values such as `007`, or save with semicolons in some regions. Use XLSX there.

### Review device deletion

In **Fleet → Devices**, administrators can choose the trash icon on one row or select up to **50 devices** and choose **Delete**. The first step only reads saved data. Review each name, address and ID. The preview shows counts and up to three examples per category where available.

| What happens | Records |
| --- | --- |
| **Deleted** | The inventory entry including inline credentials and pinned host key, direct group memberships, reachability days, health monitor settings and samples, outage periods, site assignment and links to other devices. |
| **Kept** | Groups and shared credential profiles, configuration backups, job tasks, upgrades, drift and compliance results, operation history, approvals and change records. Historical records may still contain names and addresses. Normal retention policies still apply. |
| **Review targets** | Jobs, schedules, templates, runbooks and other saved references are not rewritten. A direct device ID can stop resolving. Parent and Smart Groups can lose a member, so future group runs may reach fewer devices. Check the affected schedules before continuing, or [find them afterwards](#find-saved-targets-that-no-longer-resolve). |

**The selection is all-or-nothing.** Active work, open terminals, queued or interrupted work, pending approvals, open or scheduled fleet changes, or missing devices prevent removal. Finish or resolve work in **Operations**, close terminals, or cancel this dialog and change the selection. **Refresh impact** does not delete anything. Changes to device identity, monitor settings, memberships, related targets or work require a fresh review and confirmation.

Monitoring counts are a snapshot. Routine reachability checks, health samples and outage updates do not require a new review unless they change Smart Group membership. Deletion includes readings collected while the dialog is open.

Choose **Cancel** to leave everything unchanged, or **Delete _N_ devices** to permanently remove the reviewed entries. No commands are sent to devices. The result lists each device. If the connection drops during confirmation, check **Devices** and the **Audit Log** before retrying. Each committed removal records the actor, device ID and counts, not the device name, address, credentials or command output.

**API clients:** First post `{"routerIds":[12,15]}` to `/api/routers/delete-preview`. After review, post the same ordered IDs and the returned `revision` to `/api/routers/delete-confirm`. The single-device `DELETE` route now requires a JSON body containing the revision from a one-device preview. A missing revision is rejected. On `409`, nothing was removed: preview again and obtain fresh confirmation. These administrator endpoints share a 30-request-per-minute limit per account. The preview stops rather than reporting partial results on a database timeout or more than 1,000 Smart Group definitions.

#### Find saved targets that no longer resolve

After a deletion, choose **Check saved targets** in the result, or open **Scheduler → Check saved targets** at any time. Administrators see every account’s saved jobs and schedules, plus active job templates, 20 per page. The check reads current inventory each time the page opens, when you return to its tab and when you choose **Check again**. It never reassigns a device, pauses a schedule, runs a command or changes a record.

- **Removed devices** lists current records with a saved device ID that is no longer in inventory, schedules with the nearest start first. While a job lists a removed device, its schedules skip every run, including for its other devices. **Edit job** opens without the removed devices: choose any replacements and save. Adding a device again gives it a new ID, so select it in the job yourself.
- **Empty groups** lists the other current records that have a group with no devices or a deleted group. No device ID is missing from these. A record with both problems stays under **Removed devices** and mentions the group there.
- **History only** lists runs that already started and schedules that cannot start another run. Their IDs record what was selected and need no fix.

Links open only the editors you can use. A scheduled rollout keeps its reviewed targets, so schedule a new run from **Job Templates** instead. Another account’s template shows its number and owner, not its name, because only that owner can edit it. Retired templates, runbooks, access rules and alert rules are not covered. If anything cannot be checked, no list is shown.

`GET /api/saved-targets/unresolved?view=removed&page=1` needs an administrator’s browser session; API tokens are refused. `view` is `removed` (default), `groups` or `history`. It returns names, IDs and counts, not commands, inputs, spreadsheet rows or addresses.

### Review group deletion

In **Fleet → Groups**, administrators can choose the trash icon on one group or select up to **50 groups** and choose **Delete**. The first step only reads saved data. **Devices are never deleted with a group.** Child groups stay too, unless you selected them.

| What happens | Records |
| --- | --- |
| **Removed** | The group entry and any Smart Group rules, direct device memberships, and links to parent and child groups. The live baseline retires. |
| **Kept · group no longer resolves** | Jobs, schedules, job templates, runbook versions, access rules, alert rules and concurrency limits that name the group, plus compliance policies using its baseline. They keep the old group ID. Open approvals and changes may stop matching their reviewed targets. |
| **Kept · may cover different devices** | Parent groups that lose devices, and the records that use those parents. Smart Groups with a drift rule can also change, because a retired baseline no longer reports drift. |
| **Kept** | Devices, unselected child groups, baseline revisions, drift results and compliance results. Child groups placed under the deleted group move to the top level. |

After deletion, jobs and schedules skip the missing group and run on any targets they have left. A schedule with none records a skipped run. Templates and runbooks refuse to start until you choose new targets. Access and alerts that relied on the group stop; an alert rule never widens to the whole fleet.

With several groups selected, **Whole selection** counts each shared record once. A parent is listed only if it loses a device it cannot reach another way.

**The selection is all-or-nothing.** If a group, its members, or a related record changes after the preview, nothing is deleted. The result marks each group **Changed**, **Missing** or **Not deleted**. Choose **Refresh impact** and review again. Routine drift and compliance checks do not require a new review, unless they change Smart Group membership.

**API clients:** Post `{"groupIds":[4,9]}` to `/api/groups/delete-preview`. After review, post `{"groups":[{"id":4,"revision":"…"},{"id":9,"revision":"…"}]}` to `/api/groups/delete-confirm`. Each revision is valid only for the same administrator and the same set of groups. On `409`, nothing was removed. These endpoints share a 30-request-per-minute limit per account. The preview stops rather than reporting partial results on a database timeout, more than 1,000 Smart Groups, or more than 200,000 Smart Group matches.

### Hierarchical Device Groups
Organize devices into a flexible tree structure:
- Create nested groups and sub-groups to mirror your network topology (sites, regions, racks, VLANs, etc.)
- Add devices to groups with **multi-select** — pick one, several, or all available devices at once with checkboxes, search filtering, and "Select All / Deselect All"
- **Move groups** — relocate any group (with all its subgroups and devices) to a different parent or to root level; circular reference protection prevents invalid moves
- **Drag-and-drop** — drag groups by their handle in the left tree to reparent them, or drag sub-groups and devices from the detail pane onto any group in the tree
- **Resizable panels** — a draggable divider between the directory tree and the group detail panel; position is saved per user between sessions
- **Smart unlink** — removing a sub-group moves it one level up to its grandparent (or to root if the parent is top-level); tooltip on the unlink button shows the destination before you click
- **Circular reference protection** — both Move and Add Member endpoints use BFS descendant walks to prevent creating hierarchy loops
- A single device can belong to multiple groups
- Target entire groups (and their sub-groups) when creating batch jobs — all member devices are automatically resolved and deduplicated

### Code Snippet Library
Build and maintain a reusable library of RouterOS scripts:
- **Multi-tag system** — assign multiple tags to each snippet (e.g., "firewall", "provisioning", "vlan") with an autocomplete tag input that suggests existing tags as you type; press Enter or Tab to add tags, or click suggestions from the dropdown
- Use `{{TAG}}` syntax for variables that get substituted per-router at execution time (e.g., `{{HOSTNAME}}`, `{{VLAN_ID}}`, `{{GATEWAY}}`)
- **Modular script builder** — each snippet is composed from an ordered sequence of building blocks (references to other snippets and/or custom code blocks); add, remove, and drag-to-reorder blocks freely
- **Control character support** — insert terminal control characters (`<<CTRL+C>>`, `<<CTRL+Z>>`, `<<TAB>>`, `<<ESC>>`, etc.) anywhere in a script using the built-in "Ctrl Char" dropdown; they are sent as raw bytes to the SSH session at the exact position in the command stream
- Visual syntax highlighting for both variable tags (green) and control character tags (orange) in the snippet viewer
- **Final script preview** — a collapsible panel shows the fully assembled script from all blocks, with line count and block count summary

### Batch SSH Job Execution
The core of SSH Commander — run scripts across dozens or hundreds of routers in a single operation:
- **Concurrent execution** — up to 20 SSH sessions run in parallel for dramatically faster batch jobs on large device sets
- **"Needs Attention" mid-session** — when the auto-confirm shell encounters a prompt it doesn't recognise, the SSH session is parked instead of being closed on idle. The task flips to a `waiting_input` state, an amber panel appears on the job detail page with the captured prompt and per-device **Submit** / **Abort** controls, and the web UI plays a short attention beep. Operators can answer the prompt to let the run continue, or abort to mark the task failed. A 30-minute hard ceiling auto-aborts forgotten parked sessions. The sidebar shows a global parked-tasks badge so the cue is visible from any page.
- **Target selection** — pick individual routers and/or entire groups; drag to reorder the execution sequence
- **Modular script composition** — assemble the job's script from an arbitrary number of building blocks (snippet references and/or custom code); blocks can be inserted at any position, removed, and reordered via drag-and-drop with a visible dot-grid drag handle on each block
- **Final script preview** — a collapsible "Final Script Preview" panel lets you review the fully combined script before executing
- **Excel/CSV variable injection** — upload a spreadsheet where column headers become `{{TAG}}` names and each row maps to a router in job order, enabling fully customized per-device scripts from a single template
- **Device reachability check** — the job form shows real-time green/red SSH port reachability indicators for all target devices, auto-refreshing every 10 seconds so you know which devices are online before running
- **Detailed results** — per-router execution status (success/failed/waiting), full SSH output, connection negotiation logs, and the resolved script with all variables substituted

### Interactive SSH Mode
When the "Auto-confirm SSH prompts" toggle is turned off, jobs run in a fully interactive mode:
- All target devices connect **in parallel** via interactive shell sessions
- **Prompt detection** — automatically identifies yes/no confirmation prompts, password prompts, and general input prompts (colon-terminated lines, question marks, etc.)
- **Real-time streaming** — Server-Sent Events (SSE) push live output, status changes, and input requests to your browser instantly
- **Per-device input** — when a device hits a prompt, you can respond to one specific device, a selection of devices, or all waiting devices at once using checkboxes
- **Device grouping** — a "Group waiting" toggle sorts devices that need your input to the top of the results list for easy access
- Visual amber "Waiting for Input" panel with device checkboxes, prompt text display, and response input field

### Job Management
Full lifecycle control over your batch jobs:
- **Filter & sort bar** — search by name, filter by status (running/completed/failed/stopped/scheduled), sort by name, date, or status
- **Run Now** — re-execute any completed job with the same configuration
- **Copy** — duplicate a job configuration as a starting point for a new job
- **Edit** — update scheduled jobs in-place without recreating them
- **Stop** — halt a running job mid-execution (cleanly closes all SSH sessions)
- **Cancel** — cancel a scheduled job before it runs
- **Bulk delete** — select and remove multiple jobs at once

### Alert delivery history

Each event links to its device, job, upgrade, baseline or change by numeric ID when a valid source is recorded. Otherwise History shows the event number. Links still require access to the source, and an older source might no longer exist. The API returns an optional `source` object with `kind` and `id`, never the raw source key.

Open **Alerts → History**. Administrators can filter the full history by **Delivery result** and **Channel type**. Expand a count such as **1 of 3 sent** to see each channel’s type, numeric ID and outcome. Match IDs against **Channels** and **Alert Rules**. A type filter finds matching events and still shows every channel for each match. A deleted channel may have an **Unknown type** on subsequent events. Renaming, disabling or deleting a channel does not change earlier records.

| Result | Meaning |
| --- | --- |
| Sent | Every intended channel’s provider accepted the notification. This is not confirmation of arrival or reading. |
| Partially sent | At least one channel accepted the notification but others failed or were skipped, or an email provider accepted only some recipients. |
| Failed | A send was attempted, but none was confirmed. A timeout leaves acceptance unknown. |
| Suppressed | The rule’s cooldown was active. No send was attempted. |
| No enabled destination | The rule had no usable channels. Missing and disabled channels count as skipped, not sent. |
| Legacy aggregate | The earlier aggregate is shown without claiming per-channel results. Old “No enabled channels” entries are identified, not counted as confirmed sends. |
| Inbox only | A runbook notice, not an external notification. |

Each channel ID counts once per matched rule. **Refresh** and **Retry** reload history only; neither sends anything. Rule cooldowns remain per process and event source. History follows the existing 90-day retention policy. The personal Inbox keeps its own visibility, grouping and acknowledgement rules.

`GET /api/alert-events` returns visible events in newest-first pages (`limit` 1–100, default 50; `offset` starts at 0). Administrators can combine `status=partial` and `channelType=email`, for example. Only administrators receive the `delivery` breakdown and rule IDs. History omits free-text names, addresses, subjects, messages, configuration and provider responses. The channel and rule configuration endpoints require administrator access.

### Job Scheduler
Automate recurring network tasks with flexible scheduling:
- **Filter & sort bar** — search by name, filter by type (once/interval/daily/weekly/monthly) and status (active/paused), sort by name, type, or next run
- **One-time** — schedule a job to run at a specific date and time
- **Interval-based** — repeat every N minutes (e.g., every 30 minutes, every 2 hours)
- **Daily** — run at a specific time each day
- **Weekly** — run on selected days of the week at a specific time
- **Monthly** — run on a specific day of the month, or on the Nth weekday (e.g., 2nd Tuesday) at a specific time
- **Calendar view** — see [upcoming runs](#browse-upcoming-scheduled-jobs) by local date, including frequent intervals through the final day of the month. The Scheduler remembers your List or Calendar choice.
- **History** — [check a past scheduled job](#check-a-past-scheduled-job) from the List or Calendar, including paused and finished schedules in the List.
- **Saved targets** — administrators can [find jobs, schedules and templates](#find-saved-targets-that-no-longer-resolve) that point to removed devices before the next run.
- The scheduler engine checks for due jobs every 30 seconds
- Ordinary one-time schedules use the template job directly. Recurring, reviewed and rollout jobs get their own run records.
- Enable/disable schedules on the fly, track run counts, and view last/next execution times

#### Check a past scheduled job

Open **Scheduler → List → History** beside a schedule, or choose **History** under a projected start in Calendar. Schedule owners and administrators can see up to 500 records per schedule, newest planned time first, ten per page. Filter by inclusive **Planned from** and **Planned through** dates in your browser’s time zone, or by **Outcome**. **Clear filters** resets the selection. **Refresh** checks linked records without starting jobs or deciding approvals.

- **Planned** is the saved slot. **Scheduler check** is when the scheduler evaluated it. **First task start** is the earliest recorded device task start, not the time a job was created or queued. Times include the UTC offset. Follow **Job** or **Approval** for details where permitted.
- **Skipped** means a check blocked dispatch, for example because a group was empty, a window was closed or a previous job was unfinished. **Previous job** links to the blocker, not a new run. **Awaiting review** and **Awaiting release** are distinct from a queued or running job. **Check failed** means no dispatch was confirmed; a later check can update the same record.
- **Missed** means the scheduler advanced past that additional start during a late check. For example, checking a 10:00 five-minute schedule at 10:12 can process 10:00, pass over 10:05 and 10:10, and leave 10:15 next. No missed jobs are replayed.
- Missing records are **unavailable**, not evidence of a miss. History does not reconstruct earlier periods from current settings or infer missed starts before installation or during a pause. Deleting a schedule removes its history. Removing a linked run can make its details unavailable. History stores times, identifiers and decision codes, not commands, device output or review comments.

#### Browse upcoming scheduled jobs

Open **Scheduler → Calendar**. Use the month arrows or **Today**, then select a date to browse the planned times, schedule names and jobs. Use the arrow keys to move between dates, Home or End to reach the first or last day, and Enter or Space to select. The first, previous, next and last page controls show up to 30 starts at a time. Large counts are abbreviated on the grid; select the day for the exact total. **List** takes you back to managing schedules.

- **Find a schedule or job in this month** keeps only schedules whose own name or job name contains your text, ignoring upper and lower case. Symbols such as `%` are matched as typed. The day counts, monthly total and pages all follow the search, so days with a number have matches. The search stays when you choose another date or month, and is separate from the List filter. **Clear search** shows everything again.
- **Go to time** opens the page with the first run at or after a local time on the selected day, then highlights and focuses it. It follows your search. If nothing starts at or after that time, it says so and shows the last runs of the day. When clocks go back and a time happens twice, it starts from the first one; each run shows its own UTC offset. When clocks go forward past a time, it starts from the change. This only moves the list, never a schedule.
- The calendar counts **upcoming** starts, not run history. It refreshes every minute, so counts and pages can change while you browse. A five-minute interval covering a full 31-day month without a clock change has 8,928 starts. Paused schedules and schedules with no next run are excluded. Owners see their own schedules and jobs; administrators can see all.
- Dates and times use your browser’s time zone. Daily, weekly and monthly rules use the scheduler’s clock, shown separately when different. Intervals follow the saved next run. UTC offsets distinguish repeated hours. Month-end dates clamp to the last day of a shorter month; a missing fifth weekday does not run.
- **Inside window** and **Outside window** use each maintenance window’s own time zone. Both count as planned starts. Dispatch still checks access, windows and other conditions. This is separate from the [runbook change calendar](docs/runbooks.md#find-a-planned-start).
- If the full projection fails, the calendar reports that counts are unavailable. Choose **Retry** rather than assuming the month is empty.

### Per-Job Timeout & Automatic Retry
Make long-running batch jobs reliable on flaky links:
- **Per-job timeout** — every job has a configurable Timeout (1–3600s, default 30s) that hard-limits each device's SSH session, surfaced as a badge on the job detail page.
- **Retry on connection failure** — set Retries (0–10) and a back-off (seconds) per job. Only network and connection-level errors are retried; auth failures and post-success command errors are *never* retried, so destructive scripts cannot fire twice. Each task in the detail view shows a `Retried N×` badge when more than one attempt was used.

### Credential Profiles & Bastion Hosts
Stop pasting the same SSH credentials onto every device:
- Define a named SSH credential (username, password, optional enable/sudo password, optional jump host) once on the new `/credentials` page and attach it to any device with a dropdown. Inline username/password on the device row remain as overrides.
- **Profiles never leak secrets** — the API returns `hasPassword` / `hasEnablePassword` booleans instead of the actual values.
- **Bastion / jump host support** — a credential profile can reference another profile as a jump host. SSH (and the interactive session and per-device terminal) opens the jump connection first and `forwardOut`s to the target, so internal-only devices can be reached through a published gateway without VPN. End-to-end encrypted, two-hop.
- **Per-device enable / sudo password** — a separate `enablePassword` field (profile or inline override). When a device prompts for a `Password:` mid-session it is auto-supplied; loops are prevented by refusing to send the same value twice.
- A single shared `resolveEffectiveCreds(router)` helper centralises the resolution rules so fingerprint probes, ad-hoc batch jobs, scheduled jobs, and interactive jobs all honour profiles identically.

### Vendor / Model / OS Auto-Detection
Know what's actually on the other end of every IP:
- **Fingerprint** action per device and **Fingerprint All** bulk action probe each device with vendor-specific commands and persist `vendor`, `model`, `osVersion`, and `lastFingerprintAt`.
- **MikroTik** — RouterOS version and board name (e.g. `RB4011iGS+`, `CCR2004-1G-12S+2XS`, `hAP ax³`) fetched in a single SSH session. The probe appends the `+cte` username suffix so RouterOS sends clean output without ANSI/VT100 escape sequences.
- **Cisco** — model + IOS/NX-OS version parsed from `show version` (covers `WS-C2960-...`, `ISR4321/K9`, `C9300-24P`, etc.).
- **Linux** — distro/version from `os-release` / `uname`, plus DMI product name from `/sys/class/dmi/id/product_name` (whitebox-hardware placeholder strings like `To be filled by O.E.M.` are filtered out).
- The Devices page shows a three-line *Vendor / Model / OS* column. Search matches any of the three; the sort menu adds Vendor, Model, and OS options (un-fingerprinted devices sort to the end).
- Failed probes show the first 300 characters of what the device actually sent back, so unsupported banners can be diagnosed without server logs.

### Device Reachability & Uptime History
Continuous health visibility, no extra agents:
- A background reachability poller runs every 5 minutes and TCP-probes every device's SSH port, bulk-upserting one row per device per day in `device_reachability`.
- Devices page shows a **30-day uptime %** column with a tiny inline sparkline.
- Bulk endpoint `GET /api/routers/uptime` returns the full daily series for every device in a single round-trip (so an N-device page makes 1 request, not N).
- Per-device endpoint `GET /api/routers/:id/uptime?days=N` returns the daily history.

### Per-Device Terminal
A real persistent SSH shell, in your browser:
- Click the terminal icon on any device row to open `/routers/:id/terminal` — a server-side persistent SSH shell streamed over Server-Sent Events.
- Reuses the interactive-session machinery scoped to a single device, so it inherits jump-host routing, host-key pinning, and enable-password auto-respond.
- **Terminal access is gated by an explicit per-user grant.** Admins always have it; operators must have the new `canTerminal` flag enabled in the user editor before they can open a terminal — both the route and the UI button enforce this.
- Terminal input length is capped at 4 KiB per request to prevent a misbehaving client from flooding a server-side SSH session.

### Dry-Run / Preview Mode
See exactly what's about to run, on every device:
- The **Preview** button on the job creation page resolves all targeted devices and applies tag substitution **without executing anything**.
- A side-by-side modal shows the resolved script per device. Any unresolved `{{TAG}}` is highlighted in red so missing data is obvious before you fire.

### Job Result Export
Hand off results without screenshotting:
- **Export** menu on completed and failed jobs offers **CSV** (one row per device with status / duration / output), **TXT** (single concatenated report), and **ZIP** (one file per device output).

### Saved Views
Stop re-typing the same filters:
- Every list page can save its current search + sort + filter state under a name and recall it instantly.
- Views are scoped per user and stored in a `saved_views` table.

### Dark / Light Theme
- Sidebar toggle persists the chosen theme to localStorage and applies via `:root.light` CSS variables.
- Defaults to dark.

### Security Hardening
SSH Commander treats production deployments seriously:
- **Credentials encrypted at rest (AES-256-GCM)** — every device password and enable / sudo password (`routers.sshPassword`, `routers.enablePassword`, `credential_profiles.sshPassword`, `credential_profiles.enablePassword`) is stored as authenticated ciphertext with a 12-byte IV and 16-byte auth tag, prefixed `enc:v1:`. The master key is read from the `CREDENTIAL_ENCRYPTION_KEY` env var (32 bytes, hex or base64); the API server refuses to start in production without it. A database dump or backup leak no longer reveals the device fleet's credentials. A one-shot, idempotent migration runs at every container start to encrypt any legacy plaintext rows in place.
- **SSH host-key TOFU pinning (mandatory)** — the first successful SSH connection to each device records its host-key SHA256 fingerprint. Every subsequent connection (interactive terminal, batch jobs, scheduled jobs, fingerprint probes, reachability checks via the SSH path, jump-host targets) refuses to authenticate if the device presents a different key. The `hostKeyTrust` option is required at the type level *and* runtime-guarded — a forgotten call site can no longer silently disable verification. Admins can clear a pinned fingerprint from the device list (KeyRound icon) when a device legitimately rotates its key.
- **CSRF protection** via the `X-Requested-With: XMLHttpRequest` header pattern. Every state-changing `/api` request must carry this header; the frontend wrapper sets it automatically. Combined with the CORS allow-list, cross-site forgery of authenticated state-changing requests is blocked.
- **CORS allow-list** — production deployments require `ALLOWED_ORIGINS` (comma-separated). Unknown cross-origin browser requests are refused.
- **Mandatory `SESSION_SECRET`** in production (min 16 chars, must not be a known placeholder string) — the app refuses to start without one when `NODE_ENV=production`. In dev with no SESSION_SECRET, an ephemeral random secret is generated per process start (sessions don't survive a restart) instead of using a hardcoded literal.
- **Per-user schedule scoping** — operators only see/edit/delete their own schedules; admins see all. The list endpoint and every `:id` route enforce ownership.
- **Login rate limiting** — `/api/auth/login` is capped at 10 attempts per IP per 15-minute window.
- **Session regenerated on login** (defence against session-fixation).
- **PostgreSQL-backed sessions with rolling expiry** — sessions live in the database and survive API server restarts. The 7-day cookie window slides forward on every authenticated request, so an active operator is never logged out by timeout.
- **Secure cookies in production** with `TRUST_PROXY_HOPS` and `COOKIE_SECURE` env knobs for proxies that don't forward `X-Forwarded-Proto`.
- **bcrypt cost factor 12** for new and rotated user passwords.
- **No well-known default admin password** — fresh deployments read `INITIAL_ADMIN_PASSWORD` from the env, or generate a random password that is written to a mode-0600 file inside the container (the boot log prints the path; the password itself never appears in logs). Existing installs that still have the legacy `admin123` get a loud warning at every startup until the password is rotated.
- Body-size limits, terminal-input length caps, admin-only user-by-id reads, `isNaN` guards on every `DELETE /:id` route, and React-JSX (no `dangerouslySetInnerHTML`) in the script-preview pane.

### Control Character Injection
Scripts and snippets support inline control character tags using `<<NAME>>` syntax:
- Supported characters: `<<CTRL+A>>` through `<<CTRL+Z>>`, `<<TAB>>`, `<<ENTER>>`, `<<ESC>>`, `<<DEL>>`, `<<BACKSPACE>>`
- Both the snippet editor and job form include a convenient **Ctrl Char** dropdown button for one-click insertion
- Characters are sent as actual raw bytes to the SSH stream at the exact position where the tag appears in the script
- Useful for sending interrupt signals, navigating menus, or automating interactive CLI workflows

### UI Polish
- **Styled confirmation dialogs** — all destructive actions use a themed AlertDialog instead of native browser popups
- **Loading skeletons** — all list pages show animated skeleton placeholders while data loads
- **Empty state illustrations** — contextual icons and messages when no data exists
- **Route-level code splitting** — React.lazy + Suspense for smaller initial bundle and faster first load
- **Error boundary** — graceful fallback UI with retry button wrapping the entire app
- **Keyboard shortcuts** — Ctrl+Enter / Cmd+Enter to send responses in interactive SSH mode
- **Debounced search** — 200ms debounce on all search inputs to reduce re-renders

### Mobile Responsive
The entire interface is fully responsive and usable on tablets and phones:
- Collapsible sidebar with hamburger menu on mobile
- Tables with horizontal scrolling for narrow viewports
- Stacked layouts for forms and action buttons on small screens
- Touch-friendly controls throughout

---

## Export a filtered audit log

1. Sign in as an administrator and open **Administration → Audit Log**. Search matches literal text in usernames, action codes and resource names. Add an exact **Actor ID** from the User column, **Action** or **Resource type** to narrow the list. All active filters apply together.
2. Set **From (UTC)** and **Through (UTC)** or choose **Last 24h** or **Last 7 days**. Both selected minutes are included, from the start of the first to the end of the last. The table and CSV also use UTC. Only events still retained by the application can be included.
3. Select **Preview CSV** to count matches **across all pages**. The list uses the preview cutoff. New arrivals are excluded until you refresh the preview or edit a filter. Empty selections and those above **5,000 events** cannot be downloaded. Narrow a large search or split the period into non-overlapping minutes; the server never sends just the first 5,000.
4. Select **Download CSV**. The server checks administrator access and the reviewed set again. If an event disappeared or the selection changed, preview again. A successful export records `audit.export` with the exporting administrator, period, cutoff, preview time and count before sending the file. This records generation, not whether the browser saved it. Select **Reset** to return to all retained events.

**Protect the file.** UTF-8 CSV includes event ID, UTC timestamp, actor ID and recorded username, action code, resource type and numeric resource ID. Newest events come first, then highest event ID for ties. Unexpected codes, very long names and nonnumeric resource IDs are omitted or marked; unassigned actors show `system` or `unknown`. Spreadsheet formula prefixes are neutralized. The file excludes IP addresses, resource names, credentials, connection logs, command output and raw details. The on-screen Details view is **not** part of the export. Keep the downloaded file private: it still identifies users and activity.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | React 19, Vite, TailwindCSS, shadcn/ui, React Query (TanStack) |
| **Backend** | Node.js 24, Express 5, express-session |
| **Database** | PostgreSQL 16, Drizzle ORM |
| **SSH** | ssh2 with Mikrotik-compatible algorithm negotiation, mandatory host-key TOFU pinning |
| **Crypto** | AES-256-GCM (Node `crypto`) for at-rest credential encryption |
| **API** | OpenAPI 3.1 specification, Orval codegen (type-safe React Query hooks + Zod schemas) |
| **Validation** | Zod v4, drizzle-zod |
| **Auth** | bcrypt password hashing, cookie-based sessions |
| **Build** | esbuild (API server bundle), Vite (frontend) |
| **Monorepo** | pnpm workspaces, TypeScript composite project references |
| **Deployment** | Docker multi-stage build, docker-compose with PostgreSQL |

---

## Project Structure

```
ssh-commander/
├── artifacts/
│   ├── api-server/                      # Express 5 API server
│   │   └── src/
│   │       ├── app.ts                   # Express app setup, sessions, CORS, CSRF, SESSION_SECRET guards
│   │       ├── index.ts                 # HTTP server bootstrap + graceful shutdown
│   │       ├── lib/
│   │       │   ├── auth.ts              # Session authentication & middleware
│   │       │   ├── ssh.ts               # SSH execution engine + mandatory host-key trust + control chars
│   │       │   ├── interactive-session.ts # Parallel interactive SSH session manager
│   │       │   ├── effective-creds.ts   # Resolve router creds (profile fallback + decrypt-on-read)
│   │       │   ├── resolve-routers.ts   # Shared BFS group resolution + Excel helpers + concurrency limiter
│   │       │   ├── pagination.ts        # Shared pagination helper
│   │       │   └── scheduler.ts         # Recurring job scheduler engine
│   │       └── routes/                  # REST API route handlers
│   │           ├── auth.ts              # Login/logout/session
│   │           ├── users.ts             # User management (admin) + per-user canTerminal grant
│   │           ├── routers.ts           # Device CRUD + mass import + reachability + encrypt-on-write
│   │           ├── router-terminal.ts   # Per-device persistent SSH shell (SSE)
│   │           ├── groups.ts            # Hierarchical group management
│   │           ├── snippets.ts          # Script snippet library
│   │           ├── credentials.ts       # Credential profile CRUD + encrypt-on-write
│   │           ├── jobs.ts              # Batch jobs + SSE live + interactive input + parked-task input
│   │           ├── schedules.ts         # Job scheduling (per-user scoping + admin override)
│   │           └── saved_views.ts       # Per-user saved filters/sorts
│   ├── mikro-manager/                   # React + Vite frontend application
│   │   └── src/
│   │       ├── contexts/                # Auth context provider
│   │       ├── components/              # Reusable UI components, layout, viewers
│   │       ├── lib/
│   │       │   └── version.ts           # Inline changelog + APP_VERSION constant
│   │       └── pages/                   # All application pages
│   │           ├── dashboard.tsx
│   │           ├── routers.tsx          # Device list + mass import
│   │           ├── router-terminal.tsx  # Per-device interactive terminal
│   │           ├── groups.tsx           # Group tree + multi-select members
│   │           ├── snippets.tsx         # Snippet library + composer
│   │           ├── credentials.tsx      # Credential profile management
│   │           ├── jobs/                # Job list, creation (XSS-safe preview), detail views
│   │           ├── scheduler.tsx        # Schedule management + month-grid calendar view
│   │           ├── users.tsx            # User admin
│   │           └── login.tsx            # Authentication
│   └── mockup-sandbox/                  # Internal: design-iteration sandbox (not deployed)
├── lib/
│   ├── api-spec/                        # OpenAPI 3.1 specification + Orval config
│   ├── api-client-react/                # Auto-generated React Query hooks
│   ├── api-zod/                         # Auto-generated Zod validation schemas
│   └── db/                              # Drizzle ORM schema definitions
│       └── src/
│           ├── index.ts                 # Pool + db instance + re-exports
│           ├── crypto.ts                # AES-256-GCM encryptSecret / decryptSecret (1.14.0+)
│           └── schema/
│               ├── users.ts
│               ├── routers.ts                  # ssh_password / enable_password are AES-256-GCM at rest
│               ├── credential_profiles.ts      # ssh_password / enable_password are AES-256-GCM at rest
│               ├── groups.ts
│               ├── snippets.ts
│               ├── jobs.ts
│               ├── schedules.ts
│               ├── device_reachability.ts
│               └── saved_views.ts
├── scripts/
│   └── src/
│       ├── seed.ts                      # Default admin seed (INITIAL_ADMIN_PASSWORD or random)
│       └── encrypt-credentials.ts       # Idempotent migration: legacy plaintext → AES-256-GCM
├── CHANGELOG.md                         # Per-release notes
├── Dockerfile                           # Multi-stage production build (non-root, healthcheck)
├── docker-compose.yml                   # App + PostgreSQL orchestration
└── docker-entrypoint.sh                 # Defensive ALTERs → drizzle push → encrypt-credentials → seed → start
```

---

## Getting Started

### Prerequisites
- Node.js 24+
- pnpm 9+
- PostgreSQL 16+

### Development Setup

```bash
# Install dependencies
pnpm install

# Set up the database
export DATABASE_URL="postgresql://user:password@localhost:5432/sshcommander"
pnpm --filter @workspace/db run push
pnpm --filter @workspace/scripts run seed

# (Optional) Set a credential-encryption key for dev. If unset, a deterministic
# dev-only key is derived from your DATABASE_URL with a loud warning. The
# server REFUSES to start in production without it.
export CREDENTIAL_ENCRYPTION_KEY=$(openssl rand -hex 32)

# (Optional) Set a session secret for dev. If unset, an ephemeral random
# secret is generated per process start (sessions reset on every restart).
export SESSION_SECRET=$(openssl rand -hex 32)

# Start the API server
pnpm --filter @workspace/api-server run dev

# Start the frontend (in a separate terminal)
pnpm --filter @workspace/mikro-manager run dev
```

### Docker Installation (Recommended for Production)

**Before first login:** `docker-compose.prod.yml` defaults to HTTPS session cookies. For a trusted plain-HTTP install only, set `COOKIE_SECURE=false` in `.env` before starting or the browser will reject the cookie and login will loop. Prefer HTTPS for any shared installation. Source builds (`docker-compose.yml`) use `SOURCE_COOKIE_SECURE` instead, defaulting to `false` for local HTTP.

**Already running SSH Commander on Windows?** [Update your existing installation](#update-docker-desktop-on-windows) instead of repeating the setup steps below. For a new Windows source build, follow [Docker Desktop on Windows](docs/windows.md).

**Check the Docker target first.** All Windows helper commands stop before contacting the engine or changing files if the target is remote, ambiguous or unrecognized. [Choose the local Desktop context](docs/windows.md#choose-the-local-docker-target) yourself; the helper never switches contexts for you.

**Windows startup checks (v3.2.0):** `Install`, `Update` and `Check` show the current stage and elapsed time, for example `[Database health +10s] Still waiting...`. Run `.\scripts\windows.ps1 Check` for a read-only check of Docker Desktop, Compose, PostgreSQL, the app port, HTTP health and the running image version. If app startup times out, leave migrations running and retry `Check`. See [stage limits and troubleshooting](docs/windows.md#if-a-stage-fails). Do not delete the volume or share `.env` or raw logs.

Docker is the simplest way to run SSH Commander. There are two options: using Docker Compose (recommended) or running containers manually.

---

#### Option A: Docker Compose (Recommended)

This is the easiest method — one file, one command.

**Using the pre-built image from Docker Hub:**

1. Create a project folder on your server:

```bash
mkdir ssh-commander && cd ssh-commander
```

2. Create a `docker-compose.yml` file with the following contents:

```yaml
services:
  db:
    image: postgres:16-alpine
    restart: unless-stopped
    environment:
      POSTGRES_DB: mikromanager
      POSTGRES_USER: mikromanager
      POSTGRES_PASSWORD: ${DB_PASSWORD:?set DB_PASSWORD in .env}
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U mikromanager"]
      interval: 5s
      timeout: 3s
      retries: 5

  app:
    image: kourtzis/ssh-commander:latest
    restart: unless-stopped
    depends_on:
      db:
        condition: service_healthy
    ports:
      - "${APP_PORT:-3000}:3000"
    environment:
      DATABASE_URL: postgresql://mikromanager:${DB_PASSWORD}@db:5432/mikromanager
      # Required in production (>= 16 chars, must not be a known placeholder).
      SESSION_SECRET: ${SESSION_SECRET:?set SESSION_SECRET in .env}
      # Required in production. 32 bytes hex/base64. LOSING THIS KEY
      # PERMANENTLY BRICKS EVERY STORED DEVICE PASSWORD — back it up.
      CREDENTIAL_ENCRYPTION_KEY: ${CREDENTIAL_ENCRYPTION_KEY:?set CREDENTIAL_ENCRYPTION_KEY in .env}
      # Optional: set on the very first start to choose the admin password.
      # If unset, a random one is generated and written to a mode-0600
      # file inside the container (the boot log prints the exact path).
      INITIAL_ADMIN_PASSWORD: ${INITIAL_ADMIN_PASSWORD:-}
      PORT: 3000
      NODE_ENV: production
      PUBLIC_DIR: /app/public

volumes:
  pgdata:
```

3. Generate strong values for the three required secrets and put them in a `.env` file next to your `docker-compose.yml`:

```bash
cat > .env <<EOF
DB_PASSWORD=$(openssl rand -hex 16)
SESSION_SECRET=$(openssl rand -hex 32)
CREDENTIAL_ENCRYPTION_KEY=$(openssl rand -hex 32)
# Optional — set this on the very first start to choose your admin password.
# Leave commented out to have a random one generated and written to a
# mode-0600 file inside the container (path printed in the boot log).
# INITIAL_ADMIN_PASSWORD=pick-something-strong
EOF
chmod 600 .env
```

> **CRITICAL: back up your `.env` (or just `CREDENTIAL_ENCRYPTION_KEY`) before starting.** Losing the key permanently turns every stored device password into unrecoverable ciphertext — you'd have to re-enter them all by hand. Save the value in your password manager / secrets vault before running anything.

4. Start the stack:

```bash
docker compose up -d
```

5. Open `http://your-server-ip:3000` in your browser. If you didn't set `INITIAL_ADMIN_PASSWORD`, the generated admin password was written to a mode-0600 file inside the container. Find the path with `docker compose logs app | grep -A 4 "Created admin user"`, read it with `docker compose exec app cat /app/scripts/initial-admin-password.txt`, and delete the file after changing the password (`docker compose exec app rm /app/scripts/initial-admin-password.txt`).

**Generating secret values without `openssl`:**

If `openssl` isn't available, any of these produce the same kind of 64-char hex string:

| Tool | Command |
|------|---------|
| Linux (no extras) | `head -c 32 /dev/urandom \| xxd -p -c 64` |
| Python (any) | `python3 -c "import secrets; print(secrets.token_hex(32))"` |
| Node.js | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| PowerShell (Windows) | `-join ((1..32) \| ForEach-Object { '{0:x2}' -f (Get-Random -Max 256) })` |
| Throwaway container | `docker run --rm alpine sh -c "apk add -q openssl && openssl rand -hex 32"` |

**Building from source instead of Docker Hub:**

If you prefer to build the image yourself from the source code:

```bash
git clone <your-repo-url> ssh-commander
cd ssh-commander
docker compose up -d --build
```

Before starting, edit `docker-compose.yml` to set secure values for `POSTGRES_PASSWORD` and `SESSION_SECRET`.

This will:
1. Build the application image (multi-stage: compiles TypeScript, bundles the API server, builds the React frontend)
2. Start PostgreSQL 16 with a persistent data volume
3. Wait for the database to be healthy
4. Automatically run database migrations (Drizzle `push`)
5. Seed the default admin user (skipped if users already exist)
6. Start the application on port 3000

---

#### Option B: Manual Docker Setup (Without Docker Compose)

If you prefer to run each container individually:

1. Create a Docker network so the containers can communicate:

```bash
docker network create ssh-commander-net
```

2. Start the PostgreSQL database:

```bash
docker run -d \
  --name ssh-commander-db \
  --network ssh-commander-net \
  --restart unless-stopped \
  -e POSTGRES_DB=mikromanager \
  -e POSTGRES_USER=mikromanager \
  -e POSTGRES_PASSWORD=your-strong-db-password \
  -v ssh-commander-pgdata:/var/lib/postgresql/data \
  postgres:16-alpine
```

3. Wait a few seconds, then verify the database is ready:

```bash
docker exec ssh-commander-db pg_isready -U mikromanager
```

You should see `accepting connections`.

4. Generate the two required secrets up front and save them somewhere safe (the `CREDENTIAL_ENCRYPTION_KEY` especially — losing it makes every stored device password unrecoverable):

```bash
SESSION_SECRET=$(openssl rand -hex 32)
CREDENTIAL_ENCRYPTION_KEY=$(openssl rand -hex 32)
echo "SESSION_SECRET=$SESSION_SECRET"
echo "CREDENTIAL_ENCRYPTION_KEY=$CREDENTIAL_ENCRYPTION_KEY  # BACK THIS UP"
```

5. Start the application:

```bash
docker run -d \
  --name ssh-commander-app \
  --network ssh-commander-net \
  --restart unless-stopped \
  -p 3000:3000 \
  -e DATABASE_URL=postgresql://mikromanager:your-strong-db-password@ssh-commander-db:5432/mikromanager \
  -e SESSION_SECRET=$SESSION_SECRET \
  -e CREDENTIAL_ENCRYPTION_KEY=$CREDENTIAL_ENCRYPTION_KEY \
  -e PORT=3000 \
  -e NODE_ENV=production \
  -e PUBLIC_DIR=/app/public \
  kourtzis/ssh-commander:latest
```

> **Optional**: add `-e INITIAL_ADMIN_PASSWORD=pick-something-strong` on the first run to set your admin password. Otherwise a random one is generated and written to a mode-0600 file inside the container — the boot log prints the exact path (`docker logs ssh-commander-app | grep -A 4 "Created admin user"`), and you read it with `docker exec ssh-commander-app cat <printed path>`. Delete the file after changing the password.

6. Open `http://your-server-ip:3000` in your browser.

**Useful manual commands:**
- View app logs: `docker logs -f ssh-commander-app`
- Stop both: `docker stop ssh-commander-app ssh-commander-db`
- Remove both: `docker rm ssh-commander-app ssh-commander-db`
- Wipe database: `docker volume rm ssh-commander-pgdata`

---

#### After Installation

Open your browser and navigate to the application.

### Initial Admin Credentials

As of 1.14.0, SSH Commander **no longer ships with a well-known default password**. On the very first start (when no users exist in the database), the seed script creates a single admin account using one of:

1. **`INITIAL_ADMIN_PASSWORD`** — if you set this env var, it's used verbatim (must be ≥ 8 chars).
2. **Auto-generated** — otherwise, a random password is generated and written to a **mode-0600 file inside the container**. The password itself never appears in the logs (they routinely end up in log aggregators and support pastes); the boot log prints the file's path instead:

   ```
   ─────────────────────────────────────────────────────────────
   Created admin user 'admin' with a randomly generated password.
   The password was written to: /app/scripts/initial-admin-password.txt (file mode 0600).
   Read it, log in, change it (Profile → Change Password), then
   delete the file. Set INITIAL_ADMIN_PASSWORD to skip this flow.
   ─────────────────────────────────────────────────────────────
   ```

   Retrieve it with `docker compose exec app cat /app/scripts/initial-admin-password.txt` (plain docker: `docker exec ssh-commander-app cat …`), then delete the file once you've changed the password: `docker compose exec app rm /app/scripts/initial-admin-password.txt`.

| Username | Password | Role |
|----------|----------|------|
| `admin` | `INITIAL_ADMIN_PASSWORD` env, or auto-generated and written to a 0600 file (path in boot log) | Administrator |

> **Upgrading from ≤ 1.13?** Your existing admin user is preserved as-is. If you're still using the legacy `admin123`, the seed script will warn loudly at every container start until you change it via Profile → Change Password.

---

## Required Environment Variables

These are read by the API server container at startup. Production deployments **refuse to start** unless the first three are set correctly.

| Variable | Required in prod | Purpose |
|----------|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `SESSION_SECRET` | yes | Session-cookie signing key. Min 16 chars; rejected if it matches a known placeholder. In dev, an ephemeral random one is generated per process if unset. |
| `CREDENTIAL_ENCRYPTION_KEY` | yes | 32 bytes (64 hex chars or 44-char base64). AES-256-GCM master key for at-rest credential encryption. **Back this up before first start — losing it permanently bricks every stored device password.** In dev, a deterministic key derived from `DATABASE_URL` is used with a loud warning. |
| `INITIAL_ADMIN_PASSWORD` | no | Password for the seeded admin user on the very first start. If unset, a random password is generated and written to a mode-0600 file inside the container (path printed in the boot log). Ignored if any users already exist. |
| `NODE_ENV` | yes (`production`) | Selects production-mode hardening (HTTPS-only cookies, mandatory secrets, etc.). |
| `PORT` | no (`3000`) | HTTP listen port inside the container. |
| `PUBLIC_DIR` | no (`/app/public`) | Path the API server serves the built frontend from. |
| `ALLOWED_ORIGINS` | recommended | Comma-separated CORS allow-list. Required if the frontend is served from a different origin than the API. |
| `TRUST_PROXY_HOPS` | no (`1`) | Number of reverse-proxy hops to trust for `X-Forwarded-*` headers. |
| `COOKIE_SECURE` | no | `true` / `false` override for the session-cookie `Secure` flag. Defaults to `true` in production. Set to `false` for plain-HTTP intranet deployments. |
| `LOG_LEVEL` | no | Server log verbosity: `trace`, `debug`, `info`, `warn`, `error`, `fatal`, or `silent`. Defaults to `info` in production, `debug` in development. Logs are structured JSON on stdout; pipe through `pino-pretty` for human-readable dev output. |
| `ALLOW_DESTRUCTIVE_MIGRATIONS` | no (`0`) | Set to `1` to opt back into `drizzle-kit push --force` (legacy behaviour). Default uses plain `db:push` which fails loudly on data-destroying drift. |

---

## Schedule Windows database backups

In the original GitHub **source checkout** on Windows, use your signed-in Docker Desktop account. Choose a daily local time when the PC is awake, Docker is running and PostgreSQL is healthy. Run these steps separately, stopping on any error:

```powershell
.\scripts\windows.ps1 BackupSchedule -Mode Preview -At 02:00
.\scripts\windows.ps1 BackupSchedule -Mode Test
.\scripts\windows.ps1 BackupSchedule -Mode Status
```

Preview shows the private destination under `%LOCALAPPDATA%` outside the checkout. Test writes a real, unencrypted dump there and verifies archive readability and the copied checksum. Keep the matching `.env` separately in a vault; the database alone cannot decrypt stored device credentials. Check a [separate restore without activation](docs/windows.md#restore-safely). **Only to opt in**, run `.\scripts\windows.ps1 BackupSchedule -Mode Enable -At 02:00`. Check Status for the last scheduled result and latest completed file. Run `.\scripts\windows.ps1 BackupSchedule -Mode Disable` to stop future runs without deleting files.

No passwords are saved for the task. No automatic starts, retries, uploads or pruning. Never use a `.partial` file. Keep the manual pre-update backup. See [permissions, timing and failure codes](docs/windows.md#schedule-database-backups).

## Upgrading

### Update Docker Desktop on Windows

**Keep the original Compose project, PostgreSQL volume and `.env` file.** The `pgdata` volume holds your devices, accounts, jobs, schedules, scripts and backups. The matching `CREDENTIAL_ENCRYPTION_KEY` in `.env` is needed to decrypt saved device credentials. A database dump alone does not include that key.

#### 1. Confirm the existing installation

1. Start Docker Desktop in Linux containers mode. [Confirm the local Docker target](docs/windows.md#choose-the-local-docker-target). The manual Docker commands below do not run the Windows helper's target checks.
2. Stop new submissions, let active jobs and firmware upgrades finish, and close SSH terminals. Choose a time when no scheduled work is due.
3. Open PowerShell in the **original installation folder**. Do not clone into a new folder or change `COMPOSE_PROJECT_NAME`. If you originally passed `-p`, set `$env:COMPOSE_PROJECT_NAME` to that exact project name in this session so the helper and manual commands use the same project.
4. Save a secure copy of the original `.env` **separately** from the database backup. Do not replace it with `.env.example`, regenerate keys or enable destructive migrations.

Use `docker compose ls` to find the original project and Compose file. Choose the update method by the `app` service, **not just the filename**:

| Existing installation | PowerShell setting | Update method |
| --- | --- | --- |
| GitHub checkout with `build:` for `app` | `$composeFile = 'docker-compose.yml'` | [Build from GitHub](#3a-update-a-github-source-build) |
| Docker Hub image using the repository's production file | `$composeFile = 'docker-compose.prod.yml'` | [Pull from Docker Hub](#3b-update-a-docker-hub-image) |
| Docker Hub image using the Compose example copied from this README | `$composeFile = 'docker-compose.yml'` | [Pull from Docker Hub](#3b-update-a-docker-hub-image) |

Run the setting from the appropriate row, then check the services in the same PowerShell session:

```powershell
docker compose -f $composeFile ps -a
```

**Stop if you don't see the expected `app` and `db` containers, or if `db` isn't running and healthy.** Check the original project name, folder and volume in Docker Desktop. These steps are for Compose installations, not standalone `docker run` containers.

#### 2. Back up before updating

**GitHub source build with the Windows helper:** run:

```powershell
.\scripts\windows.ps1 Backup
```

**Docker Hub or older GitHub checkout without the helper:** run this PowerShell block instead. It creates a uniquely named PostgreSQL archive, checks its contents list and copies the binary file to Windows without using PowerShell output redirection.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $name = "ssh-$(Get-Date -Format yyyyMMdd-HHmmss)-$([guid]::NewGuid().ToString('N')).dump"
    $dir = New-Item -ItemType Directory -Force -Path .\private-backups
    $dest = Join-Path $dir.FullName $name
    docker compose -f $composeFile exec -T db pg_dump -Fc --no-owner -U mikromanager -d mikromanager -f "/tmp/$name"
    if ($LASTEXITCODE -ne 0) { throw 'Database backup failed. Do not update.' }
    docker compose -f $composeFile exec -T db pg_restore --list "/tmp/$name" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Archive check failed. Do not update.' }
    docker compose -f $composeFile cp "db:/tmp/$name" $dest
    if ($LASTEXITCODE -ne 0 -or (Get-Item -LiteralPath $dest).Length -eq 0) {
        throw 'Backup copy failed or is empty. Do not update.'
    }
    docker compose -f $composeFile exec -T db rm -f "/tmp/$name"
    Write-Host "Backup saved: $dest"
}
```

**Do not continue if the backup failed.** Confirm the new `.dump` file in `private-backups` is nonempty and store an encrypted copy off the PC. The dump itself is not encrypted. Listing the archive is not a full restore test. See [how to verify a restore in a separate database](docs/windows.md#restore-safely) for source installations.

Run **only one** of the following update methods. Run commands one at a time and stop on any error.

#### 3A. Update a GitHub source build

After backing up, get the new source and check readiness **before starting the build**:

```powershell
git pull --ff-only
Get-Content VERSION
.\scripts\windows.ps1 Preflight
$LASTEXITCODE
```

Confirm `VERSION` is the release you intend to install. [Preflight](docs/windows.md#check-update-readiness) checks the original local project, service health, recent dump evidence, estimated backup space on the PC and in Docker, and active work. It does not create a backup, start containers, change the database or run Update. A different running version is expected after pulling new source.

- **READY (0):** Review any warnings. Confirm your backup, matching keys and maintenance window before proceeding. A recent dump timestamp does **not** verify its contents.
- **BLOCKED (1) or UNKNOWN (2):** Stop. Resolve the reported blocker or missing evidence and rerun Preflight.

Only after reviewing a ready result, run each command separately:

```powershell
.\scripts\windows.ps1 Update
.\scripts\windows.ps1 Check
```

`Update` builds the image first, checks for active work, takes another database backup and starts the new app. `Check` verifies PostgreSQL, the app port, HTTP health and the exact running image version without changing anything. If HTTP startup times out, leave migrations running and retry **Check**, not Install. See [startup limits and troubleshooting](docs/windows.md#if-a-stage-fails).

#### 3B. Update a Docker Hub image

Use the original Compose file selected above. If your image tag is pinned, choose a **published** target tag first (`SSH_IMAGE_TAG` in the repository's production file, or the tag on the `image:` line in the copied example). Pulling a pinned tag does not advance to a different release.

```powershell
docker compose -f $composeFile pull app
docker compose -f $composeFile up -d --no-deps app
docker compose -f $composeFile ps
```

This updates only `app`, leaving the running PostgreSQL container and volume in place. Wait for the app to become healthy. Do not use the source-build `Update` command for a Docker Hub installation.

#### 4. Verify your data

Open your usual URL (default `http://localhost:3000`), refresh the page, sign in with your existing account and check the version, a known device and your schedules before resuming work.

> **If the app looks empty, stop.** A different Compose project can attach a new, empty volume while the original data still exists. Check the project, `db` volume mount and matching `.env` before making changes. Do not reinstall, activate a restore, delete volumes in Docker Desktop or run `docker compose down -v`.

### Release-specific upgrade notes

**3.17.1 to 3.18.0:** Update the API and web app together, then reload open tabs. Until the API is updated, **Run Backup** says that it can't tell which devices already have a backup waiting, warnings about late checks go by your computer's clock, and **Topology** still shows checks as current for up to an hour. No database changes. Images tagged `3.17.1` that were published on 2 January 2027 can already contain some or all of these changes. When upgrading from an earlier version, follow the notes below too.

**3.17.0 to 3.17.1:** Update the API and web app together, then reload open tabs. For a source install, run `pnpm install` before building. API clients must send whole numbers in fields that the API describes as integers. No database changes. When upgrading from an earlier version, follow the notes below too.

**3.16.0 to 3.17.0:** Update the API and web app together, then reload open tabs. Docker startup adds one nullable column to `drift_results` for the [start of each configuration difference](#fleet-health-and-notifications). For a source install, run `pnpm --filter @workspace/db run push` before restarting. Differences found earlier keep no recorded start; no start is filled in for them. When upgrading from an earlier version, follow the notes below too.

**3.15.1 to 3.16.0:** Update the API and web app together, then reload open tabs. Until both are updated, new searches, filters and checks can fail or ignore what you choose, and parts of **Coverage** can report themselves as unavailable. No database changes. When upgrading from an earlier version, follow the notes below too.

**3.15.0 to 3.15.1:** Reload open tabs to get the warning about unsaved schedule changes and the corrected Edit Schedule form. No API or database changes. When upgrading from an earlier version, follow the notes below too.

**3.14.1 to 3.15.0:** Update the API and web app together, then reload open tabs. Until the API is updated, menu sections still open and close but are not saved. Sections closed in an open tab before the update are not carried over. No database changes. When upgrading from an earlier version, follow the notes below too.

**3.13.0 to 3.14.1:** Reload open tabs to see the first-use guide for operators and the **Back to setup** link. No API or database changes. When upgrading from an earlier version, follow the notes below too.

**3.12.0 to 3.13.0:** Update the API and web app together, then reload open tabs to browse all of your backup history and find repeated backup failures. Until both are updated, **Coverage** reports itself as unavailable. No database changes. When upgrading from an earlier version, follow the notes below too.

**3.10.0 to 3.11.0:** Update the API and web app together, then reload open tabs to search the Scheduler calendar and go to a time on a busy day. An earlier API rejects the new `q` and `time` parameters. No database changes. When upgrading from an earlier version, follow the notes below too.

**3.9.0 to 3.9.7:** Reload open tabs to see the sidebar search button, its extra search words, the restored Topology filters, the notice for unavailable approval links and the status check for unconfirmed decisions. No API or database changes. When upgrading from an earlier version, follow the 3.8.0 notes too.

**3.8.0:** Update the API and web app together, then reload open **Device Groups** tabs. No database changes. Update API clients that delete groups: `DELETE /api/groups/:id` now requires the `revision` from a one-group [deletion preview](#review-group-deletion) and returns per-group `results` with its message. A request without a revision is rejected and deletes nothing. When upgrading from an earlier version, follow the 3.7.0 notes too.

**3.7.1:** Refresh open tabs to load the new developer credit. No database, API or configuration changes from 3.7.0. When upgrading from an earlier version, follow the 3.7.0 notes too.

**3.7.0:** Update the API and web app together and reload open tabs for [filtered CSV export](#export-a-filtered-audit-log) and [compliance exception deadlines](#review-compliance-exception-deadlines). No audit or policy migration, retention change or manual recheck is required for these views. Keep the Windows scripts together. [Scheduled database backups](docs/windows.md#schedule-database-backups) require an explicit Enable step; pulling or installing this release never registers a task.

For [baseline history](#review-configuration-baseline-revisions), back up the database and retain the original encryption key before updating. Stop old writers. Docker startup adds the revision columns and history tables; for a source install apply `pnpm --filter @workspace/db run push` before restarting. Existing definitions start at revision 1; older edits are unknown and old verdicts keep a null revision. Run a fresh drift check to obtain revision-linked evidence. Upgrade baseline clients together: list and result responses no longer include raw exports, rules or patch text. Writes require an administrator session and reason; edits and retirements also require `expectedRevision`.

**3.6.0:** Update the API and web app together, then reload Operations, Scheduler and Runbooks tabs. Docker adds a schedule recording timestamp and an empty occurrence history table at startup. For source installs, apply the workspace database schema before starting the updated scheduler. No historical backfill or catch-up is required. [Queue bottlenecks](#restart-safe-fleet-operations) need no changes to worker settings.

**3.5.0:** Back up the database and finish any open jobs. Update the web app and API together, then refresh open tabs. Docker startup adds two nullable columns to `inbox_marks` and one to `drift_results` for [personal snoozes](#fleet-health-and-notifications), preserving existing read and acknowledgement marks. For a local source install, run `pnpm --filter @workspace/db run push` before restarting. The optional [first setup checklist](#first-setup-checklist) and [personal sidebar shortcuts](#personal-sidebar-shortcuts) use the existing settings store. The [unsaved job warning](#leaving-an-unfinished-batch-job) runs in the browser. No fleet reconfiguration is needed.

**3.4.0:** Update the web app and API together and refresh open tabs. [Device import](#review-device-imports) clients should handle per-row statuses and skipped counts instead of relying on an echoed name. No inventory migration or cleanup is required.

**3.3.0:** Use the source checkout’s `Preflight` command before `Update`, and `Check` afterward. Keep all Windows helper scripts together when updating. Update any device deletion clients to use the [required impact preview](#review-device-deletion). Update the API and web app together, then refresh open tabs. Scheduler calendar clients now receive a summary object instead of a flat array; no schedule migration is needed.

Back up the database before updating. Docker startup adds alert result values and a nullable channel snapshot without rewriting existing history. For a local source installation, run `pnpm --filter @workspace/db run push` before restarting. Update [alert history clients](#alert-delivery-history) to use `status` and the optional `delivery` record instead of free-text fields.

**3.2.1:** Update the Windows helper and its startup script together. Confirm the local Docker Desktop context before running `Update`. No schema or data migration is required for this fix.

**3.2.0:** Update the API and web app together and refresh open tabs to load the complete calendar and personal dashboard actions. No database or schedule changes are required.

**3.1.3:** Refresh open tabs for live approval deadlines. No database changes.

**3.1.2:** Refresh open approval tabs to load the duplicate-submission fix. No database changes.

**3.1.1:** No schema or configuration changes from 3.1.0. Refresh open approval tabs after updating.

**3.1.0:** No database changes from 3.0.0. Drain active runs before upgrading. Review any earlier Cisco hostname runbooks and withdraw pending requests; these templates cannot run as configuration changes. Refresh open tabs before scheduling.

**3.0.0:** Back up PostgreSQL and the original `.env` separately. Drain active work first. Additive migrations preserve existing jobs, schedules and backups. Local installs must push the database schema before restarting; Docker runs migrations on startup. Check the [runbook guide](docs/runbooks.md) before enabling or recovering changes.

**2.5.0:** Back up PostgreSQL and your matching `.env` separately. Finish older active runs before upgrading; only new queue-backed work can resume safely. Docker adds the queue and archive tables on startup; for local builds run `pnpm --filter @workspace/db run push` before restarting. Do not run a mixed fleet of old and new workers. Legacy orphan cleanup now requires explicit opt-in. Existing source builds keep LAN access and HTTP cookies; set `APP_BIND=127.0.0.1` for local-only access or `SOURCE_COOKIE_SECURE=true` behind HTTPS. Production Compose still uses `COOKIE_SECURE`.

**2.4.0:** Back up PostgreSQL first. Docker startup creates the new permission, review and policy tables without replacing existing accounts or jobs. Local installs should run `pnpm --filter @workspace/db run push` before restarting. Both approval switches start off. No credential changes are required.

**2.3.0:** Back up PostgreSQL first. Docker startup applies additive monitoring, notification and preference tables and alert source keys. Local installations should run `pnpm --filter @workspace/db run push` before restarting. Monitoring is off by default; outage history begins with observed checks after upgrade.

**2.2.0:** Back up PostgreSQL and finish active runs before upgrading. Docker startup applies additive changes for Smart Groups, templates, rollout snapshots and skipped tasks. For a local installation run `pnpm --filter @workspace/db run push` before restarting. Existing schedules are not converted.

**2.1.0:** Back up the database first. Docker startup adds the last reachability check, connection outcome and retry tracking fields automatically. For a local installation, run `pnpm --filter @workspace/db run push` before starting the new API server. The next scheduled reachability check populates the new fields. Existing tasks keep their original history.

> **Upgrading from ≤ 1.13 to 1.14.0?** You **must** set `CREDENTIAL_ENCRYPTION_KEY` (32-byte hex/base64 — see [Required Environment Variables](#required-environment-variables)) before starting the new container. The server refuses to boot in production without it. On first start with the key set, every existing plaintext device password is automatically encrypted in place by the entrypoint script.

### Docker Upgrade Steps

These Bash commands are for a **Git source checkout**. On Windows, use the [PowerShell update guide](#update-docker-desktop-on-windows) above. First stop new submissions and make a [database backup](#backup-and-restore). Preserve the matching `.env` separately.

```bash
# 1. Navigate to your SSH Commander directory
cd ssh-commander

# 2. Pull the latest code
git pull --ff-only

# 3. Rebuild the application image
docker compose build --no-cache

# 4. Restart with the new version
docker compose up -d
```

On startup, the entrypoint script automatically:
- Runs an idempotent **defensive ALTER pass** for every column added in past releases (handles upgrades from very old versions where `drizzle-kit push` alone wouldn't catch the drift)
- Runs `drizzle-kit push` to catch any remaining schema drift (gated to non-destructive mode by default; set `ALLOW_DESTRUCTIVE_MIGRATIONS=1` to opt back into `--force`)
- Encrypts any legacy plaintext device passwords in place using `CREDENTIAL_ENCRYPTION_KEY` (idempotent — already-encrypted rows are skipped)
- Seeds the admin user only if no users exist (your existing accounts are untouched)

### What persists during a Docker update

- **Database volume** — Rebuilding the application does not remove `pgdata`. Keep the original volume and project name.
- **Database schema** — Startup applies migrations with destructive changes disabled by default. Back up the database before changing versions.
- **Admin seed is idempotent** — The seed script checks if users exist before creating the default admin, so it never overwrites your accounts.

### Backup and Restore

For Windows, use the [PowerShell backup steps](#2-back-up-before-updating). For a source installation using Bash, make a restricted backup before upgrading:

```bash
umask 077
mkdir -p private-backups
docker compose exec -T db pg_dump -Fc --no-owner -U mikromanager -d mikromanager > "private-backups/backup_$(date +%Y%m%d_%H%M%S).dump"
```

Check that the dump completed successfully. Test a restore in a separate database, not over the live installation. [Restore safeguards and recovery](docs/windows.md#restore-safely) explain the difference between verification and activation.

### Upgrading without Docker

If running directly on a server without Docker:

```bash
# 1. Pull the latest code
git pull

# 2. Install any new dependencies
pnpm install

# 3. Apply database schema changes
pnpm --filter @workspace/db run push

# 4. Restart the API server and frontend
# (use your process manager — systemd, pm2, etc.)
```

---

## SSH Compatibility

SSH Commander uses specifically tuned algorithm negotiation for broad device compatibility:

| Algorithm Type | Supported |
|---------------|-----------|
| **Key Exchange** | diffie-hellman-group14-sha256, diffie-hellman-group14-sha1, diffie-hellman-group1-sha1, ecdh-sha2-nistp256, ecdh-sha2-nistp521 |
| **Ciphers** | aes128-ctr, aes192-ctr, aes256-ctr, aes128-cbc, 3des-cbc |
| **Host Keys** | ssh-rsa, ecdsa-sha2-nistp256, ssh-dss |
| **HMAC** | hmac-sha2-256, hmac-sha1, hmac-md5 |

---

## API Documentation

`POST /api/golden-configs/preview` validates a new definition or a revision (`baselineId`, `expectedRevision`) without writing. `POST /api/golden-configs` creates a baseline. `PUT` and `DELETE /api/golden-configs/{id}` require the starting revision and a short reason in the JSON body; a conflict returns 409. Administrator-only reads under `/api/golden-configs/` include `history` (optional `baselineId`, 20 entries per page), `comparison` (`baselineId`, `from`, `to`) and `evidence` (`baselineId`, `revision`, 25 devices per page; 0 means unknown). Pages start at 1. Check results, `/api/golden-configs/{id}/results` and `evidence` give the first check that found a difference in `driftStartedAt`. It is `null` when the device matches the baseline or when no start was recorded.

`GET /api/governance/exceptions?state=upcoming&zone=Europe%2FAthens&page=1` requires an administrator browser session. Optional filters include `state` (`upcoming` or `expired`), `policyId`, inclusive `from` and `to` calendar dates (`YYYY-MM-DD`) and IANA `zone` (default UTC). Returns both matching counts, active policy choices, exclusions, server time, the next refresh boundary and up to 25 authorized deadlines. No justifications, raw evidence or configuration contents are returned.

`GET /api/audit` accepts `q` (up to 200 characters), `userId`, `action`, `resourceType`, `from`, `to`, `cutoff`, `limit` and `offset`. Times are inclusive ISO timestamps with seconds and an explicit zone (up to six fractional digits). Invalid filters are rejected rather than ignored. `GET /api/audit/actions` and `GET /api/audit/resources` provide the dropdown options.

Use an administrator **browser session** and the normal CSRF header for both JSON POSTs. `POST /api/audit/export/preview` requires `from` and `to` and accepts the same four optional filters without paging. It returns `total`, `limit`, `cutoff`, `asOf` and `revision` (null if empty or oversized). Use `cutoff` for the reviewed list. Send `{filters, cutoff, asOf, revision}` to `POST /api/audit/export`, where `filters` is the original preview request. The response is a non-cacheable CSV attachment. A changed selection returns 409; oversized exports return 413. Requests are limited per administrator per server minute: 120 audit requests overall, 12 previews and 5 download attempts. After 429, wait a minute.

`GET /api/sidebar-pins` returns the current browser session’s `viewerId` and permitted page IDs in order. `PUT /api/sidebar-pins` replaces the list, for example `{"viewerId":1,"pins":["devices","jobs"]}`. The ID must match the session. Use `[]` for `pins` to restore defaults. Both routes require a browser session, not an API token. The server accepts up to five distinct permitted page IDs, not URLs or fixed links.

`GET /api/sidebar-sections` returns the current browser session’s `viewerId` and saved menu choices, for example `{"viewerId":1,"sections":{"fleet":false}}`. A missing section uses its default. `PATCH /api/sidebar-sections` takes the same shape and changes only the sections it names: `fleet`, `automation`, `maintenance` or, for administrators, `administration`. Use `null` to return one to its default. The ID must match the session. Both routes require a browser session, not an API token. Accounts with assigned devices only have a short menu without sections, so they have nothing to save.

`GET /api/fleet/setup` returns the signed-in administrator’s checklist visibility and four evidence flags. Group membership may be `null` (unknown). `PUT /api/fleet/setup` accepts only `viewerId` (must match the session) and `visible` (boolean). Neither route accepts API tokens or operator accounts.

`GET /api/governance/device-access?deviceId=1&page=1` requires an administrator browser session. Optional `q` is a literal, case-insensitive username search of at most 100 characters. Results are limited to ten matching accounts per page. API tokens are not accepted. The read returns no email, authentication material, unrelated grants or device credentials.

`GET /api/governance/actions?page=1` requires a browser session. It returns up to five personal actions, authorized totals, the next approval expiry when available, and current policy counts. It does not make decisions or run the expiry sweep.

For `POST /api/orchestration/preview`, omit `due` for now or send an ISO timestamp with an offset. The response includes visible `overlaps`, `plannedEnd`, `overlapMore` and `overlapToken` for a valid start. Return the same due time, fingerprint and overlap token on `/api/orchestration/submit`. If the server responds with 409 for a changed calendar, preview again.

`GET /api/orchestration/calendar?zone=Europe%2FAthens&month=2030-03` returns daily counts for the whole month and one page of authorized starts. Add `day`, `page` (both start at 1) or `q` (literal title or change-number search, up to 100 characters). Supply `zone` and `focus=<change ID>` alone to locate the linked day and page. History still uses `GET /api/orchestration?page=1`.

The session-only `/api/orchestration` routes cover runbook versions, previews, submissions, change records and reports, and scoped topology. Approvals use the existing governance API. See `lib/api-spec/openapi.yaml` for request and response schemas.

Operations (admin sessions only): `GET /api/operations?state=interrupted&page=1`, `GET /api/operations/support`, `POST /api/operations` (limits, preview, apply, acknowledge, cancel or restore). For waiting work use `GET /api/operations?reason=global&page=1` or another exact `observation.reasons[].key` with no state or `state=all`. The reason applies before paging, in ascending queue ID order, 25 rows per page. Results reflect current conditions, not a frozen list.

Governance: `GET /api/governance`, `GET /api/governance/history`, `GET /api/governance/reviews/:id`, `POST /api/governance/decision`, `PUT /api/governance/settings`, `POST /api/governance/access` and `POST /api/governance/policies`. A protected submission returns a `reviewId`; HTTP 202 indicates a held job or upgrade, not execution.

Fleet health: `GET /api/fleet/summary`, `GET /api/fleet/issues?kind=failures&days=7`, `PUT /api/fleet/preferences`, `GET /api/fleet/inbox`, `PUT /api/fleet/receipts` and `GET/PUT /api/fleet/devices/:id` (administrator-only changes). Lists return at most 25 items per page, newest first; pass `offset` to advance. `kind=backups` in `/api/fleet/issues` lists the oldest last successful capture first, then by name. Devices that were never backed up follow, by name, with `neverBackedUp` set to `true` and the date they were added in `at`. `kind=outages` lists the oldest open outage first, then by name, with its start in `outageStartedAt` and the latest check in `at`. Devices without a recorded start follow, by name, with `outageStartedAt` set to `null`. `kind=drift` lists the difference that was found first at the top, then by name, with that check in `driftStartedAt` and the latest check in `at`. Differences found before starts were saved follow, by name, with `driftStartedAt` set to `null`. Only current members of the baseline's group are included. The summary and `kind=outages` return `lastCheckAt`, the newest saved check of any device, and `serverTime`, the time of the reply. Compare these two to tell how old the check is, because the clock of the computer that asks can be wrong. A single device's health and overview return both as well.

Personal reminders: `GET /api/fleet/inbox?filter=snoozed` lists current snoozes. In a matching browser session, `PUT /api/fleet/snooze` takes `viewerId` from the page, the eligible row's `key` and `occurrence`, and `minutes` (`15`, `60`, `240`, `1440` or `0` to bring back). It returns `snoozedUntil` or `null`. The account always comes from the session.

Automation: `POST /api/smart-groups/preview`, `POST /api/smart-groups`, `GET/POST /api/job-templates`, `GET /api/job-templates/impact`, `DELETE /api/job-templates/:id`, `POST /api/job-templates/:id/preview`, `POST /api/job-templates/:id/start` and `POST /api/jobs/:id/rollout`. Launch requires the preview fingerprint, input values, revision and a unique request ID. Controls require the displayed batch number.

The API follows the OpenAPI 3.1 specification located at `lib/api-spec/openapi.yaml`. Client code is auto-generated using [Orval](https://orval.dev/), producing:
- **Type-safe React Query hooks** for the frontend
- **Zod validation schemas** derived from the OpenAPI spec

To regenerate the API client after spec changes:

```bash
pnpm --filter @workspace/api-spec run codegen
```

### Key API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/auth/login` | User authentication (rate-limited: 10/IP/15min) |
| `GET` | `/api/routers` | List all routers |
| `POST` | `/api/routers/delete-preview` | Review removal for 1–50 unique device IDs (admin) |
| `POST` | `/api/routers/delete-confirm` | Confirm the exact reviewed selection and revision (admin) |
| `DELETE` | `/api/routers/:id` | Confirm a single removal with its reviewed revision (admin) |
| `GET` | `/api/routers/:id/overview` | Read device status and authorized recent history |
| `GET` | `/api/firmware-inventory` | Recorded combinations for permitted devices. Optional `group` (`all`, group ID or `ungrouped`), `mixed=true` for only models with more than one known version, `observed` (`older` or `undated`), `days` as the age limit (1–3650, default 30), one-based `page`, and `bucket` key returned with a count to list its devices. Returns the snapshot time as `asOf`. A changed selection returns 409, also when a filtered model is no longer mixed or a device no longer matches `observed`. |
| `POST` | `/api/routers/import-preview` | Compare mapped device rows without passwords or writes (admin) |
| `POST` | `/api/routers/import` | Recheck selected rows and insert only new endpoints (admin) |
| `POST` | `/api/routers/:id/fingerprint` | Probe device for vendor / model / OS |
| `POST` | `/api/routers/fingerprint-all` | Bulk vendor/model/OS probe |
| `DELETE` | `/api/routers/:id/host-key` | Clear pinned SSH host-key fingerprint (re-pin on next connect) |
| `GET` | `/api/routers/uptime` | Bulk current uptime % + sparkline series for every device |
| `GET` | `/api/backups?limit=50&offset=0` | Retained backup records without their content, newest first and then by ID. Optional `routerId`, `kind` (`manual`, `scheduled`, `pre_upgrade`) and `q`, literal text of up to 100 characters to find in the saved device name or address, or one complete record number (`42` or `#42`). `total` counts every match, so an empty `items` with a larger `total` means the offset is past the end. `limit` is at most 500 and defaults to 50 |
| `GET` | `/api/backups/coverage` | Whole-fleet configuration backup totals and 25 matching devices per page. Optional `group` (`all`, `ungrouped` or group ID), `status` (`all`, `current`, `overdue`, `never`, `failed`, `repeated`), `page` (starts at 1) and IANA `zone` (defaults to UTC). `failedAttempts` and `failedDays` count saved failures between `days.first` and `days.last` in that zone. `openBackup` says if the queue holds a backup for the device (`waiting` or `running`) or not (`none`). Sorted by name, except for `overdue` (oldest `lastSuccessAt`, then name) and `repeated` (most `failedDays`, then most `failedAttempts`, then name) |
| `GET` | `/api/backups/open` | Every current device with a backup in the queue, by name: `openBackup` (`waiting` or `running`) and `groupIds`, which includes nested and Smart Groups. Same whole-fleet permission as Coverage. Returns 503 if the list cannot be read completely |
| `GET` | `/api/routers/:id/uptime?days=N` | Per-device daily uptime history |
| `GET` | `/api/routers/:id/terminal` | Per-device terminal SSE stream (gated by `canTerminal`) |
| `POST` | `/api/routers/:id/terminal/input` | Send input to per-device terminal (4 KiB cap) |
| `GET/POST` | `/api/groups` | Group management |
| `POST` | `/api/groups/delete-preview` | Review deletion of 1–50 unique group IDs (admin) |
| `POST` | `/api/groups/delete-confirm` | Confirm the reviewed groups, each with its revision (admin) |
| `DELETE` | `/api/groups/:id` | Confirm a single group deletion with its reviewed revision (admin) |
| `PUT` | `/api/groups/:id/move` | Move group to new parent (with circular ref protection) |
| `POST` | `/api/groups/:id/members` | Add members to group (with circular ref protection) |
| `DELETE` | `/api/groups/:id/members` | Remove member (sub-groups move one level up) |
| `GET/POST` | `/api/snippets` | Script snippet library |
| `GET/POST/PUT/DELETE` | `/api/credentials` | Credential profile CRUD (admin) |
| `POST` | `/api/jobs` | Create and run a batch job |
| `POST` | `/api/jobs/dry-run` | Resolve devices + tag substitution without executing |
| `GET` | `/api/jobs/:id/retry-preview` | Review original tasks, exclusion reasons, unreachable flags and revision without dispatch |
| `POST` | `/api/jobs/:id/retry` | Confirm with `mode` (`failed` or `unreachable`) and preview `revision`; 409 means review again |
| `GET` | `/api/jobs/:id/live` | SSE stream for interactive jobs |
| `POST` | `/api/jobs/:id/respond` | Send input to waiting devices |
| `GET` | `/api/jobs/:id/export?format=csv\|txt\|zip` | Export job results |
| `GET/POST` | `/api/schedules` | Job schedule management |
| `GET` | `/api/saved-targets/unresolved` | Saved jobs, schedules and active templates that no longer match inventory (administrator browser session). Optional `view` (`removed`, `groups`, `history`) and one-based `page`; 20 records per page |
| `GET` | `/api/schedules/:id/history` | Owner or administrator. Optional inclusive `from` and `to` (`YYYY-MM-DD`), IANA `zone` (default UTC), `status` and one-based `page`. Returns up to 10 records, filtered totals and the oldest retained planned time. |
| `GET` | `/api/schedules/calendar?year=2030&month=3&zone=Europe%2FAthens&day=31&page=1` | `counts` starts at day 1; `total` covers the month. Omit `day` and `page` for counts only. Supply `day` for `dayTotal`, `page`, `pages`, `pageSize` and up to 30 `entries` ordered by UTC instant and schedule ID. Page numbers start at 1 and clamp to the last page. The IANA display `zone` defaults to the scheduler zone. Add `q` (up to 100 characters) to keep only schedules whose own name or job name contains that text, matched literally and ignoring case; every count, page and entry follows it. Supply `time` (local 24-hour `HH:MM`) with `day`, instead of `page`, to get the page with the first start at or after it. `jump.index` is its position in `entries`, omitted if none remains; `jump.clock` is `once`, `twice` or `skipped`; `jump.from` is the UTC instant searched from. |
| `GET/POST/PUT/DELETE` | `/api/saved-views` | Saved filter / sort / view state per user |

---

## Database Schema

The application uses PostgreSQL with [Drizzle ORM](https://orm.drizzle.team/). Key tables:

- **users** — Multi-user accounts with bcrypt-hashed (cost 12) passwords, admin/operator roles, and per-user `canTerminal` grant
- **routers** — Device inventory with SSH connection details (IP, port, encrypted-at-rest `sshPassword` and `enablePassword`), pinned host-key fingerprint, optional `credentialProfileId`, and detected `vendor` / `model` / `osVersion` / `lastFingerprintAt`
- **credential_profiles** — Reusable named SSH credentials with encrypted-at-rest `sshPassword` and `enablePassword`, optional self-referencing `jumpHostId` for bastion routing
- **router_groups** — Hierarchical group definitions with self-referencing parent
- **group_routers / group_subgroups** — Many-to-many join tables for group membership
- **snippets** — Reusable script library with categories
- **batch_jobs** — Job definitions with status tracking, target lists, execution totals, `timeoutSeconds`, `retryCount`, `retryBackoffSeconds`
- **job_tasks** — Per-router execution results with output, errors, connection logs, `attemptCount` and a nullable `unreachable` flag
- **job_retry_targets** — One claim per original task, linking the original and retry jobs
- **schedules** — Job scheduling with one-time, interval, daily, weekly, and monthly recurrence types
- **device_reachability** — Per-device per-day TCP reachability rollups (`totalChecks` / `successCount`) feeding the 30-day uptime % column, plus `lastCheckedAt` and `lastReachable`
- **saved_views** — Per-user saved filter / sort / view state per page (devices, jobs, scheduler)
- **session** — PostgreSQL-backed `express-session` store (managed by `connect-pg-simple`); survives API restarts

---

## Development Commands

Run `pnpm run typecheck`, `pnpm --filter @workspace/api-server test` and `pnpm --filter @workspace/mikro-manager test`. The UI tests use a simulated DOM and isolated HTTP fixtures. Browser navigation tests are available separately with `pnpm --filter @workspace/mikro-manager test:navigation`.

The API integration test is opt-in. Use a **disposable** database named `fleet_test` on a local PostgreSQL Unix socket under `/tmp/`. With `DATABASE_URL` pointing only there, push the schema, then run `RUN_ISOLATED_FLEET_TESTS=yes pnpm --filter @workspace/api-server test`. The fixture creates sample records; device execution and alert transports are simulated.

```bash
# Install dependencies
pnpm install

# Push database schema changes
pnpm --filter @workspace/db run push

# Seed the database with admin user (uses INITIAL_ADMIN_PASSWORD env, or generates one)
pnpm --filter @workspace/scripts run seed

# Re-encrypt any legacy plaintext credential rows (idempotent; runs at every container start)
pnpm --filter @workspace/scripts run encrypt-credentials

# Regenerate API client from OpenAPI spec
pnpm --filter @workspace/api-spec run codegen

# Start API server (development)
pnpm --filter @workspace/api-server run dev

# Start frontend (development)
pnpm --filter @workspace/mikro-manager run dev
```

---

## License

This project is proprietary software. All rights reserved.
