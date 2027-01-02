# Changelog

All notable changes to SSH Commander are documented in this file.

Versioning follows [Semantic Versioning](https://semver.org/):
- **MAJOR** (X.0.0) — major feature additions or breaking changes
- **MINOR** (x.Y.0) — substantial fixes and minor new features
- **PATCH** (x.y.Z) — minor fixes and optimizations
- **Pre-release** — tagged as `-b1`, `-b2`, etc. (e.g., `1.1.0-b1`)

When a higher number increments, lower numbers reset to zero (e.g., `1.0.5` → `1.1.0`).

---

## [3.18.0] - 2027-01-02

### Check warnings no longer depend on your computer's clock

- The dashboard, its **Outages** page and the device page now [judge the age of a check](README.md#fleet-health-and-notifications) by the server's time. Before, a computer whose clock ran more than about 15 minutes ahead said that device checks had stopped although they ran normally. On one that ran behind, the warning came late or never.
- The limit is still 15 minutes, and the warning still appears while a page stays open. Times on the page are shown as before.
- `GET /api/fleet/summary`, `GET /api/fleet/issues?kind=outages`, `GET /api/fleet/devices/:id` and `GET /api/routers/:id/overview` now return `serverTime`, the time of the reply. Until the API is updated, the web app uses your computer's clock as before. No database changes.

### Starting a firmware upgrade says when it is not known whether it started

- When no confirmation comes back, the start window in **Maintenance → Upgrades** now closes and the page says [**We can’t tell if this upgrade started**](README.md#start-a-firmware-upgrade), with the time and the targets. Before, the window stayed open with a plain error, so pressing the button again could start a second run for the same devices.
- The message asks you to check **Runs** before you start it again, and **Approvals & compliance** if upgrades need approval. It stays until you dismiss it or start another upgrade. Nothing is sent again by itself.
- A refused request now says **No upgrade was started** and why. The window stays open with your targets, and marks any that were deleted.
- A double click sends one request, also while the window is closing.
- After a request from a device's **Plan upgrade** button, a reload or browser Back no longer opens the window again with the same devices selected.
- If the list of runs cannot be loaded, the page says so. Before, it could say that there were no upgrade runs.
- The rule for a refused or unknown request is the one that Run Backup and Coverage use. No API or database changes.

### Topology marks a device as stale after 15 minutes without a check

- **Fleet → Topology** now shows a device as [**stale**](README.md#runbooks-and-fleet-changes) when its last saved check is more than 15 minutes old, the same limit as the dashboard, **Outages** and the device page. Before, the map kept showing devices as reachable or unreachable for up to an hour after checks stopped.
- The introduction on the page names the limit.
- Runbooks keep the age that they set for their own reachability check. Accounts that may not see a device's health still see **restricted**.
- `GET /api/orchestration/topology` has the same fields. Update the API and web app together, because an older API still uses one hour. No database changes.

### Run Backup points out devices that already have a backup waiting or running

- Before you start, **Run Backup** in **Backups → History** now [names the chosen devices that already have a backup](README.md#run-a-backup-from-history) waiting or running, in the same words as Coverage. Devices that come from a chosen group are included, also through nested and Smart Groups. Before, you had to open Coverage to find out.
- It is only a warning. You can still start, and no device is skipped.
- If the queue cannot be read, the window says that it can’t tell, and offers **Check again**. It never suggests that nothing is waiting.
- The window reads the queue when it opens and every 15 seconds while it stays open. Reading starts nothing and contacts no device.
- New `GET /api/backups/open` lists the devices with a backup waiting or running and the groups each one is in. It needs the same whole-fleet permission as Coverage. Update the API and web app together. Until the API is updated, the window says that it can’t tell. No database changes.

### Run Backup says when it is not known whether the backups started

- When no confirmation comes back, **Run Backup** in **Backups → History** now closes and the page says [**We can’t tell if these backups started**](README.md#run-a-backup-from-history), with the time and the targets. Before, the window stayed open with a plain error, so pressing the button again could back up the same devices twice.
- The message asks you to check History and Coverage before you start them again, and stays until you dismiss it or start another backup. If you open **Run Backup** again first, the window repeats it. Nothing is sent again by itself.
- A refused request now says **No backup was started** and why. The window stays open with your targets, and marks any that were deleted.
- A double click sends one request, also while the window is closing.
- After a request from a device's **Back up** button, a reload or browser Back no longer opens the window again with the same device selected.
- The rule for a refused or unknown request and the wording are shared with Coverage, which works as before. No API or database changes.

## [3.17.1] - 2027-01-01

### Security updates for the packages the app uses

- The packages behind all 117 security alerts that GitHub listed for 3.17.0 are updated, including the 16 marked critical. `pnpm audit` reports no known problems.
- The most serious one for a running server was in the package that reads request bodies. One request, without signing in, could raise an error that stops a server. SSH Commander catches such errors and kept running in a test of that case, so this was a second line of defence, not a fix for a known crash.
- Email alerts use a new major version of the mail package. Your channel settings and the delivery results shown in **Alerts** stay the same.
- **API clients:** fields that the API describes as whole numbers now refuse decimals with a 400 error. Before, some requests accepted them and failed later.
- No database changes.

## [3.17.0] - 2027-01-01

### Docker images can be published again

- The newest image on Docker Hub was 3.2.1, and no version from 3.3.0 to 3.16.0 was published there. The simulated Windows script tests run before publishing, and their time limits were too short for a slow PowerShell start on the build machine, so the build stopped. The limits are now longer.
- If you install from Docker Hub, this update brings every change since 3.2.1. Back up the database first and read the [upgrade notes](README.md#release-specific-upgrade-notes) for the versions in between.
- The Windows scripts themselves have not changed.

### Coverage shows which devices already have a backup waiting or running

- Each device in **Backups → Coverage** now says [**Backup waiting** or **Backup running**](README.md#back-up-devices-from-coverage) while the queue holds a backup for it. Before, Coverage showed only finished attempts, so after a start or a lost reply you could start the same backup twice.
- The question before a start points out the selected devices that already have one. You can still start another.
- After a start, or when no confirmation came back, the page reads Coverage again by itself, so the list and the next question show the new state. Reading Coverage still starts nothing and contacts no device.
- Finished, failed, cancelled and interrupted backups are not shown as waiting or running. Backups that a staged rollout or a firmware upgrade takes as one of its own steps are not included.
- `GET /api/backups/coverage` returns `openBackup` (`none`, `waiting` or `running`) for each device and nothing else about the queue. The same whole-fleet permission applies. Update the API and web app together. Until both are updated, **Coverage** can report itself as unavailable. No database changes.

### The dashboard says when device checks have stopped

- **Dashboard → Needs Attention** and its **Outages** page now say **Device checks are late or have stopped**, with the time of the last one, when the newest check of any device is more than 15 minutes old. Before, a device that went offline after the checks stopped never appeared, so the dashboard could show 0 Outages as if everything were fine.
- If devices exist but no check was ever recorded, both pages say that it is not known which devices are offline. A new fleet shows this until its first check, normally within 5 minutes.
- Nothing is shown while checks run normally or when there are no devices. This is the same limit that marks a single device as *Not checked in the last 15 minutes*. Counts, order, permissions and the alert inbox are unchanged.
- Update the API and web app together. Until the API is updated, neither message appears. No database changes.

### Configuration Drift shows when each difference was first found

- Each device that differs in **Maintenance → Configuration Drift** now shows **Drift started** with its time under **Last Checked**. Before, the page showed only the latest check, so the start that the dashboard lists was lost when you opened a row.
- It is the same saved start as in **Dashboard → Needs Attention → Configuration drift**. Checking the same difference again does not move it.
- A difference found before starts were saved says **Drift start not recorded**. The time of the check is never used instead. Devices that match the baseline show no start.
- Update the API and web app together. Until the API is updated, the page shows no starts. No database changes beyond the column described below.

### Removed devices no longer stay in Configuration drift

- **Dashboard → Needs Attention → Configuration drift**, its count and the alert inbox now include only devices that still exist and are still in the baseline's group, also through child groups and Smart Groups. Before, a device that was deleted or that left the group kept its last difference there. No check could clear it, so it slowly rose to the top of the list.
- The dashboard and the inbox now use the same group members as the counts on the **Configuration Drift** page.
- No results are deleted. Baseline history still shows them, and the device deletion preview still lists them as kept. A device that returns to the group with the same difference keeps its recorded start, and your acknowledgement or snooze still applies.
- No database changes.

### The dashboard lists the longest configuration drift first

- **Dashboard → Needs Attention → Configuration drift** now lists the device whose current difference was found first at the top, then by name. Before, the list followed the time of the latest check, so a device that had differed from its baseline for weeks could be on any page.
- The start is the first check that found the current difference, and each row shows it next to the latest check. Checking the same difference again does not move it. A changed difference, a difference that comes back and a new baseline revision each get a new start, just as they are new to the alert inbox.
- Differences found before this update follow under their own **No recorded drift start** heading, sorted by name. No start is guessed for them. They get one only when the difference changes or comes back, or when the baseline changes.
- The order covers every page, and the page says which order is used. Counts, permissions, the other Needs Attention lists, snoozes, acknowledgements and the order of the alert inbox are unchanged. Update the API and web app together. Until the API is updated, the list keeps its old order and has no headings or start times.
- Docker adds one optional column to `drift_results` at startup, without changing existing results. For a source install, run `pnpm --filter @workspace/db run push` before restarting.

### Outages say when a device has not been checked recently

- A device in **Dashboard → Needs Attention → Outages** whose latest check is more than 15 minutes old now says **Not checked in the last 15 minutes. The device may be back online.** Before, the list showed only the time of the check, so a device that had recovered while checks were late or stopped looked as if it was still offline.
- This is the same limit that marks a check as *Stale* on the device page. The order, counts, permissions, snoozes and the alert inbox are unchanged. No API or database changes.

### The dashboard lists the longest outages first

- **Dashboard → Needs Attention → Outages** now lists the device with the oldest open outage first, then by name. Before, the list followed the time of the latest check, which is nearly the same for every device, so a device that had been offline for a week could be on any page.
- Each row shows when the outage started, next to the latest check. Devices whose latest check failed but that have no recorded start follow under their own **No recorded outage start** heading, sorted by name. No start time is guessed for them.
- The order covers every page, and the page says which order is used. Counts, permissions, the other Needs Attention lists, snoozes and the alert inbox are unchanged. Update the API and web app together. Until the API is updated, the list keeps its old order and has no headings or start times. No database changes.

### The dashboard lists the longest-overdue backups first

- **Dashboard → Needs Attention → Overdue backups** now lists the device with the oldest last successful capture first, then by name, in the same order as **Backups → Coverage**. Before, the newest came first, so the device that had waited longest was on the last page.
- Devices that were never backed up now follow under their own **Never backed up** heading, sorted by name. The date shown for them is when the device was added, not a backup.
- The order covers every page, and the page says which order is used. Counts, permissions and the alert inbox are unchanged. Update the API and web app together. Until the API is updated, the list keeps its old order and has no headings. No database changes.

## [3.16.0] - 2026-12-31

### Devices that have gone longest without a backup come first

- **Overdue** in **Backups → Coverage** now [lists the device with the oldest last successful capture first](README.md#configuration-backup-coverage), then by name. Before, a device last backed up three months ago could be listed after devices that were one hour late.
- The order covers all matching devices in the selected group, not just the current page, and the page says which order is used. Update the API and web app together. Until both are updated, **Overdue** can report itself as unavailable. No database changes.

### Back up devices straight from Coverage

- Select devices in **Backups → Coverage** and choose [**Back up**](README.md#back-up-devices-from-coverage). A question names the devices and says they will be contacted. Nothing starts until you confirm it.
- The page then says that the backups were started, not that they worked. Choose **Refresh** to see new results. If one of the devices was deleted in the meantime, none are started.
- If no confirmation comes back, the page says so and never sends the request again by itself. Changing the page, a filter or the account clears the selection.
- Reading, filtering and paging Coverage still never start a backup. Reload open tabs to see the change. No API or database changes.

### Devices with the most backup failures come first

- **Failed on 2+ days** in **Backups → Coverage** now [lists the worst devices first](README.md#configuration-backup-coverage): most affected days, then most failed attempts, then name. Before, a device that failed every day could be on the last page.
- The order covers all matching devices in the selected group, not just the current page, and the page says which order is used. Update the API and web app together. Until both are updated, **Failed on 2+ days** can report itself as unavailable. No database changes.

### Table headings readable in the light theme

- The column headings on **Backups → History**, **Devices** and **Users**, and in the spreadsheet preview on the job form, now sit on a pale band in the light theme. Before, they were grey text on a dark grey band. The dark theme is unchanged.

### Search all of your backup history

- The search box in **Backups → History** now [finds backups](README.md#configuration-backup-history) by device name, address or record number, across every page and for removed devices too. Before, it ignored what you typed and kept showing the full list.
- It works together with the device and kind filters, and stays while you change pages or open a version. A search with no matches says so and offers **Clear search**.
- Each row now shows its record number. Update the API and web app together. No database changes.

### Find old or undated firmware observations

- **Fleet → Firmware inventory** has a [**Last observed**](README.md#recorded-firmware-inventory) filter for devices last observed longer ago than an **Age limit** you choose, or with no observation date. An old date means the record needs checking, not that the firmware is out of date.
- The totals show how many devices in the selected group are over the limit and how many have no date, counted separately, with the time of the snapshot.
- The filter and limit stay the same when you open a count or a device and go back, and they work together with **Mixed versions only**.
- The page reads saved dates of devices you can view. It never contacts a device or uses the date a device was added. Update the API and web app together. No database changes.

### Filter firmware inventory to mixed versions

- **Fleet → Firmware inventory** has a [**Mixed versions only**](README.md#recorded-firmware-inventory) filter. It searches the whole group, not just the current page, for models with more than one known recorded version.
- Devices of those models without a recorded version stay in the list as *Unknown*, marked **Not counted as a version**. The heading gives the number of affected models and devices, and how many have no version.
- The group, filter and page stay the same when you open a count or a device and go back. If a model stops being mixed while you view its devices, a message asks you to return for a fresh count.
- The filter uses saved data and devices you can view. Update the API and web app together. No database changes.

### Blank templates for device imports

- **Devices → Import** now offers a [blank XLSX or CSV template](README.md#start-from-a-blank-template) with every supported header, and marks which columns are required. The templates contain no devices, passwords or sample rows.
- The XLSX input columns use the text format, so leading zeros and symbols stay as typed. Its second sheet lists the columns and the file and row limits.
- The browser makes the files. Downloading one sends nothing and adds no devices. Reload open tabs to see it. No API or database changes.

### Find saved targets that point to removed devices

- Administrators can choose **Check saved targets** in Scheduler, or after deleting devices, to [list saved jobs, schedules and active templates](README.md#find-saved-targets-that-no-longer-resolve) with a device ID that is no longer in inventory. Schedules with the nearest start come first, because they skip every run until the ID is removed from their job.
- Records with only an empty or deleted group, and past runs that need no fix, have their own views. Links open the editors you can use, including a specific job template.
- The check reads current inventory each time and changes nothing. It leaves out commands, inputs, addresses and the names of other accounts’ templates. Update the API and web app together. No database changes.

### Search all of your change history

- The filter in **Runbooks & changes → History** now [searches every change you can see](docs/runbooks.md#find-a-change-in-history) by title or change number. It used to check only the 30 on screen, so an older change could look missing.
- Results stay newest first, 30 per page. A new or cleared search starts at page one. Library and Calendar searches are unaffected.
- If History cannot be loaded, a message says so and offers **Retry** instead of looking like an empty result. Update the API and web app together. No database changes.

### Sign-in fields stay labelled

- **Username**, **Password** and **Verification or recovery code** now have labels above the fields that stay visible while you type. Screen readers announce the same names.
- The username and password fields tell browsers and password managers which saved details to fill in. One-time code suggestions work as before.

### Runbooks affected by a template change

- **Edit** and **Retire** in Job Templates now [list the runbook versions](docs/runbooks.md#check-runbooks-before-changing-a-template) tied to the current template revision, separately from versions that are already outdated. **Retire** opens this list first; the confirmation is a separate step.
- The list is limited to your own runbooks and is read-only. It leaves runbooks, change requests and approvals unchanged and omits commands and inputs. No database changes.

---

## [3.15.1] - 2026-12-31

### A warning before unsaved schedule changes are lost

- **New Schedule** and **Edit Schedule** ask before you leave with unsaved changes, as New Job already does. This covers menu links, page search, Back, reload and **Sign Out**, and the form that opens after **Save & Schedule**.
- **Stay** keeps the job, dates, recurrence and keyboard focus. **Discard** creates, updates and runs nothing. A failed save keeps the warning, and a successful one leaves without asking.
- A suggested name and a loaded schedule do not count as changes. Undoing a change removes the warning.

### Fixed

- Editing a schedule again soon after saving it could show the earlier settings, and saving then put them back. The form now waits for the saved schedule before it opens.
- Clearing the suggested name of a new schedule no longer fills it in again.

---

## [3.15.0] - 2026-12-31

### Menu sections that follow your account

- Opening or closing **Fleet**, **Automation**, **Maintenance** or **Administration** in the menu is saved to your account, separately from pinned pages. It applies in every browser you sign in to. Another person on the same browser sees their own layout.
- The section holding the current page opens by itself, for example from a bookmark, and your saved choice stays as it was. A closed **Automation** section still shows how many devices are waiting for input.
- **Reset menu sections** appears at the end of the menu when your layout differs from the usual one.
- If a choice cannot be saved, the menu says so, keeps it until you reload and tries again when you open another page. If saved choices cannot be read, the usual layout is used.

---

## [3.14.1] - 2026-12-31

### Return to the setup checklist

- **Account & Security**, **Devices**, **Groups** and **Backups** show **Back to setup** when an administrator opened them from the setup checklist. Visits from the menu or a bookmark look the same as before.
- Returning, with the link or the browser's Back button, checks the evidence again and moves keyboard focus to the checklist. If the checklist is hidden, focus goes to **Show setup checklist** and it stays hidden.
- The link stays while you change tabs, filters or pages of results. It always leads to Dashboard, and nothing is added to the address.

---

## [3.14.0] - 2026-12-31

### A first-use guide for operators

- Operators have a new **What can I do here?** button on **Dashboard** and **My fleet**. It lists the pages their account can open, says what each one is for and explains how to ask an administrator for more. Administrators keep their own setup checklist.
- The guide opens by itself when no devices are assigned, or all of them have been deleted, with the username and the details to give an administrator. It replaces the short "No devices assigned" line.
- The list always follows current access. It loads nothing of its own, never shows device or group counts, and nothing about its use is recorded. Browser Back finds it as you left it; the next person to sign in on the same browser does not.

---

## [3.13.0] - 2026-12-31

### Spot repeated backup failures

- **Backups → Coverage** has a new **Failed on 2+ days** count and filter. It finds devices whose backups failed on at least two different days, out of today and the six days before it, in your browser's time zone.
- Each affected device shows how many attempts failed and on how many days, next to its last success and latest attempt.
- The page says what these counts cannot show: they use only the failed attempts still saved, and cannot tell whether failures happened in a row. Failure reasons are not included.
- `GET /api/backups/coverage` accepts `status=repeated` and an optional `zone`, and returns the new counts. Update the API and web app together.

---

## [3.12.0] - 2026-12-31

### Browse all of your backup history

- **Backups → History** now lists every retained version and attempt, 50 per page, with the exact total. Previously only the newest 100 matching records could be reached.
- The device and kind filters stay while you change pages. Closing a version, or using browser Back, returns to the same results. The address keeps your filters and page.
- Records saved at the same moment keep a fixed order, so none repeat or go missing between pages.
- If deletions or the retention limit remove the page you are on, the list moves to the last remaining page. Missing versions, lost access and failed loading each have their own message.

### Safer comparison and deletion

- Select two versions from different pages to compare them. The comparison now always runs from the older version to the newer one. Before, selecting the older one first reversed the additions and removals.
- Failed attempts can no longer be selected, because they contain no configuration.
- The delete question names the device, time and record. A deleted version also leaves the comparison.

---

## [3.11.0] - 2026-12-30

### Go to a time in the Scheduler calendar

- **Go to time** on a selected day opens the page with the first run at or after that local time, then highlights and focuses it. It follows the calendar search.
- If no run is left at or after that time, a message says so and the last runs of the day are shown.
- When clocks change, a message says if the time happens twice or is skipped, and where the search started. Each run keeps its own UTC offset. Schedules still run exactly as before.
- `GET /api/schedules/calendar` accepts `time` (`HH:MM`) with `day`, instead of `page`, and then returns `jump`. Update the API and web app together.

---

## [3.10.0] - 2026-12-30

### Find a job in the Scheduler calendar

- Search the Scheduler calendar by part of a schedule or job name. Day counts, the monthly total, the day's list and its pages all show matches only.
- The search stays when you choose another day or month and always starts at the first page. **Clear search** returns to every upcoming run. A search without matches says so.
- Only schedules you can already see are searched. The List filter and the runbook change calendar are unchanged.
- `GET /api/schedules/calendar` accepts an optional `q` of up to 100 characters. It matches literally and ignores case. Update the API and web app together.

---

## [3.9.7] - 2026-12-30

### Keep your place in My next actions

- After opening an action from **Dashboard** or **My fleet**, the browser's Back button returns to the same page of actions with keyboard focus on the one you opened. Previously the list started again at page one.
- If that action is finished, focus moves to the nearest remaining action, or to the summary when none are left.
- The list is loaded again on every return, before any action is shown. Your place is ignored after a change of account or access.

---

## [3.9.6] - 2026-12-30

### Return to your place in the change calendar

- After opening a record from the change calendar, the browser's Back button or **Back to calendar** restores the month, day, search and page. Keyboard focus returns to the record you opened if it is still on that page.
- Results are loaded again on every return. If they changed, the calendar keeps your day and search and shows what is there now.
- Your place belongs to that visit and account. It is not part of the address, and it is ignored after a change of account or access.
- **View on calendar** links and direct visits to a record work as before.

---

## [3.9.5] - 2026-12-30

### Decisions in progress stay locked

- A decision still being sent keeps its request locked when you close and reopen it, change the filter, switch tabs or visit another page. Previously its buttons could become available again. Other requests stay usable.
- After the server confirms, the request stays locked until the inbox shows the result.
- If the server refuses a decision after you closed the request, the inbox now shows that it was not saved. Previously the message was lost.
- The lock is kept in memory only. Reloading the page or signing out clears it.

---

## [3.9.4] - 2026-12-30

### Unconfirmed approval decisions

- If a decision is sent but no confirmation comes back, the inbox now says the outcome is unknown and locks that request. Previously it showed a generic error and left the same action available.
- **Check status** reads the inbox without sending the decision again, then shows the request's current state. If nothing was recorded, you can decide again.
- The lock stays when you close the request or visit another page in the same tab.
- A decision the server refused is reported as not saved.

---

## [3.9.3] - 2026-12-30

### Unavailable approval links

- Following a link to an approval request that is not in your inbox now shows a notice with **View open approvals**, instead of unrelated requests or "No matching requests."
- Accounts without approval access see the same notice with a link to a page they can use. Previously they landed on Findings, or on an empty page.
- The notice is the same whether the request never existed or your access does not include it. The page never asks the server about a request your inbox does not list.
- A request you can see still opens as before. A closed one shows its outcome.

---

## [3.9.2] - 2026-12-30

### Topology keeps your place

- Opening a device from **Topology** and returning with browser Back restores the search, site, health, affected-only setting and Map or List view. Focus returns to that device if it is still visible.
- Each visit keeps its own filters for the signed-in account. Opening Topology from another page starts clean, and a proposal's **Locate these devices** link still starts with its own devices.
- A site or health filter stays listed when no device matches it any more. Previously the menu showed "All sites" or "Any health" while the filter still hid devices.

---

## [3.9.1] - 2026-12-30

### Page search understands more words

- **Search pages** now finds pages by common alternative names, such as "routers" for Devices, "schedules" for Scheduler, "scripts" for Snippets and "history" for Audit Log. Each page appears once, under its usual name.
- Page names still rank first, and the search still lists only pages your account can open.

---

## [3.9.0] - 2026-12-30

### Page search in the sidebar

- **Search pages** at the top of the sidebar opens the page switcher that was previously available only through Ctrl+K or Cmd+K. The button shows the shortcut for your computer.
- On phones, the button is in the menu. The menu closes before the search opens.
- Closing the search without choosing a page returns focus to the search button, or to the menu button on phones. The keyboard shortcut still returns to where you pressed it.

---

## [3.8.0] - 2026-12-30

### Group deletion impact

- Deleting one group or up to 50 now starts with an [impact review](README.md#review-group-deletion) for administrators. It counts what is removed, what keeps a group ID that no longer resolves, what may cover different devices through a parent group, and what is kept. Bulk totals count shared records once.
- Confirmation rejects the whole selection if a group, its members or a related record changed, and reports the outcome for each group. Previously, a bulk deletion could finish for only some of the selected groups.
- What deletion does is unchanged: devices and unselected child groups stay, and baselines retire into their history. The audit entry now commits with the deletion.
- **API change:** `DELETE /api/groups/:id` requires a reviewed `revision`. Added `POST /api/groups/delete-preview` and `POST /api/groups/delete-confirm`. No database changes.

---

## [3.7.1] - 2026-12-29

### Developer credit

- The credit now reads **Developed by** beside the full ITSF International logo on the sign-in and verification screens and in the sidebar. The sidebar previously showed the small symbol with the company name as text. The logo follows the light or dark theme and still links to itsf.tech.
- No database, API or configuration changes from 3.7.0.

### Earlier changes missing from these notes

- **3.2.0:** Added the ITSF International credit to the sign-in and verification screens and the sidebar.
- **3.1.3:** Approval inspection now distinguishes an expired sign-in, missing access, a changed proposal and a temporary failure. **Retry inspection** repeats the check without submitting a decision. If the requester loses access, the proposal is reported as changed.
- **3.1.0:** Keyboard focus moves to each new runbook step and returns to the original control after a confirmation closes. Long device and site names wrap or scroll in Topology and change previews.

---

## [3.7.0] - 2026-12-29

### Configuration baseline revision history

- Administrators can [preview and save a baseline revision](README.md#review-configuration-baseline-revisions) with a reason, compare two revisions without configuration values and review changes to groups or ignore rules. Competing edits and retirements reject stale revisions.
- New drift findings identify their baseline revision. Existing results remain **Revision unknown**. The last result per device and revision remains available after editing, retirement or removal of the target group through the app. Policy checks retain their own history.
- **View Diff** identifies RouterOS sections, commands and changed setting names with values masked. New results preserve section context without changing drift detection. Upgrading keeps acknowledgements and snoozes for unchanged incidents.
- Docker adds revision and section context columns and two history tables. Update API clients together: baseline writes require an administrator session and a reason, edits and retirements require `expectedRevision`, and responses no longer expose exports, regexes or raw patch text. Preserve the credential encryption key.

### Compliance exception deadlines

- Administrators can [review exceptions](README.md#review-compliance-exception-deadlines) by policy and inclusive UTC or local dates. Upcoming flags the next seven days; Expired starts with the most recent deadline. The list refreshes at expiry and on return to the tab.
- Current members and policy revisions are verified separately from check freshness. Review links reject changed or retired revisions. Expired exemptions no longer appear current in open Findings; History retains recorded results. No automatic renewal or enforcement changes.

### Filtered audit log export

- Added [Audit Log CSV export](README.md#export-a-filtered-audit-log) for signed-in administrators. Narrow retained activity by UTC minute window, search, actor ID, action and resource type. Preview counts across all pages. More than 5,000 matches require narrower filters.
- Pinned the list and export to the preview cutoff, with deterministic ordering and a membership recheck. The UTF-8 CSV neutralizes spreadsheet formula prefixes and excludes IPs, resource names, raw details, credentials and command output. A successful export requires a fresh permission check and a committed `audit.export` record.

### Scheduled Windows database backups

- Added [BackupSchedule](docs/windows.md#schedule-database-backups) for existing Windows source installations. Preview a private folder and local daily time, test a real backup, enable it explicitly, check Status and disable without removing files. Install and Update never register tasks.
- Use the signed-in account without a saved password. Check the local Docker target, project, running healthy database and free space. Block overlapping runs, verify the archive and copied checksum, and keep incomplete files distinct. Back up the matching `.env` separately and rehearse an isolated restore.

## [3.6.0] - 2026-12-29

### Redacted shift handover

- Administrators can preview up to 48 hours in a selected time zone under **Operations → Shift handover**. Current blockers and open changes are separate from scheduled occurrences and delivery failures during the shift.
- Follow internal references to the matching records. Incomplete or unavailable evidence and truncated sections are labeled. Print or download the timestamped text separately, without device addresses, credentials, commands, messages or notes.

### Runbook version comparison

- **Runbooks & changes → Library → Compare versions** shows added, removed and modified input bindings, template references, ordered steps, rollout settings, checks and failure rules. Clear **Changes only** to inspect the other saved fields.
- Missing source revisions and unavailable history are explicit. The comparison excludes commands, literal validation text and input values. Opening the selected preview form is separate and keeps the normal approval and release requirements.

### Scheduled job history

- Open **History** from Scheduler’s List or Calendar to compare planned times, scheduler checks and actual first task starts. Filter all pages by date or outcome and follow permitted job and approval links.
- Distinguish a late check that passed over a start from a blocked dispatch, a pending review or a failed job. Owners and administrators see up to 500 records per schedule. Unknown periods are unavailable, not missed.
- Docker adds schedule history storage on upgrade. Duplicate checks use the same schedule and planned time. No commands or output are copied, and reading history never starts work or changes approvals.

### Queue bottlenecks

- **Administration → Operations → Queue** groups waiting work by the first applicable rule. See affected counts, oldest queue age, occupied slots and the relevant device or group. Select a reason for a paged list and a suggested check.
- The view refreshes every six seconds and flags missing, stale or incomplete observations. It does not claim work, change limits, acknowledge interruptions, contact devices or predict start times. The support download still contains no device or group details.

## [3.5.0] - 2026-12-29

### Personal alert snoozes

- In **Alerts → Inbox**, snooze an eligible notification for 15 minutes, 1 hour, 4 hours or 24 hours. **Snoozed** lists local return times and lets you **Bring back** an item early. A failed save keeps the item visible for retry.
- Reminders affect only your active list and unread count, not acknowledgement or delivery. Only still-relevant items return. New occurrences, urgent prompts, approval notices, active upgrades and compliance findings stay visible.
- Repeat deliveries keep the group's read and acknowledgement state. An unchanged drift check preserves your snooze; a changed or recurring difference appears immediately.
- Docker adds optional columns to `inbox_marks` and `drift_results` without replacing existing marks. Source installs should update the database schema before restarting.

### Unsaved batch job warning

- Choose **Stay** to keep editing or **Discard** to continue without saving or starting a job. The warning covers in-app navigation, Back and sign-out, including the restricted operator form. Reloads and tab closes use the browser's warning where supported.
- Copied jobs and preselected devices start clean. Previews and failed saves keep edits protected; successful submissions continue without prompting. **Plan rollout** transfers settings in memory instead of saving script text in browser history. No autosave or crash recovery.

### Personal sidebar shortcuts

- Select **Pin pages** on desktop or mobile to move up to five permitted pages to the top of your menu. Use **Edit** to reorder or unpin pages, then **Save pins**. **Restore defaults → Save pins** clears your shortcuts.
- Pins follow your account and respect current permissions. Fixed links, unread alerts, waiting-job counts and the keyboard page switcher remain available. A failed save leaves the previous menu intact.

### First setup checklist

- The administrator Dashboard links to two-factor authentication, the first device, group membership and a successful configuration backup. Returning to Dashboard rechecks saved evidence. Unknown status is distinct from unfinished work.
- Hide or reopen the checklist for your account. Established fleets start with a small control instead of an expanded checklist. The checklist does not contact devices or start operations.

---

## [3.4.0] - 2026-12-29

### Device access review

- Administrators can open **Devices → device name → Review access** to search and page through accounts with effective access. The report explains administrator and legacy rights, direct grants, inherited group grants and account or approval restrictions.
- **Refresh access** rechecks current membership and revocations. **Access editor** opens the operator’s existing dialog without saving changes. The report requires an administrator browser session and never connects to devices.

### Recorded firmware inventory

- **Fleet → Firmware inventory** replaces the small OS list in Upgrades. Compare recorded vendor, model and version, including missing values. Mixed models have multiple known versions within the selected group.
- Select a count to browse exactly the matching devices and their observation dates. Return to the same group and page. Both lists show 25 rows per page. Counts are deduplicated across nested and Smart Groups and limited to permitted devices.
- This is a read-only inventory, not an update or support check. A changed set requires a fresh count; incomplete reads do not show partial results.

### Configuration backup coverage

- **Maintenance → Backups → Coverage** shows current, overdue and never-backed-up devices by group, including nested groups, Smart Groups and ungrouped devices. The fleet total counts each device once.
- The dashboard and Coverage use the same inclusive 24-hour rule. Unchanged captures refresh it. Latest attempt failures remain visible separately without replacing the last successful version.
- Filter by group and status, page through 25 devices at a time and follow history or record links without running backups. Incomplete reads hide totals. The existing whole-fleet permission applies.

### Device spreadsheet imports

- In **Fleet → Devices → Import**, administrators can filter by new, invalid, repeated, in inventory or conflicting name. Review original row numbers and select only the new devices to create. A different SSH port represents a distinct endpoint and still requires a unique name.
- Use UTF-8 CSV or the first sheet of XLSX (2 MiB, 10,000 data rows, 64 columns; 1 MiB per request). Convert legacy `.xls` files first. Invalid ports are no longer silently replaced by 22.
- The new read-only comparison excludes passwords. Confirmation rechecks inventory before inserting, skips conflicts even on concurrent submissions, and never overwrites a device. Reopen the corrected file after a partial import. Results use source rows and safe reasons instead of device names or database messages.

## [3.3.0] - 2026-12-29

### Alert delivery history

- History links events to their source by numeric ID and uses the event number when no valid source was recorded.
- [Alerts → History](README.md#alert-delivery-history) distinguishes sent, partially sent, failed, suppressed and no enabled destination. Administrators can filter by result and channel type and expand counts to check individual channels.
- Delivery records retain channel IDs, types and safe outcomes even when settings change. Earlier aggregate-only events remain identifiable. Internal runbook notices are labeled Inbox only. A provider’s acceptance does not prove receipt.
- History no longer returns message content, recipient details, names or raw provider errors. Rule and channel settings require an administrator. Personal inbox ownership and cooldowns are unchanged.
- Database changes are additive. Update the API, web app and custom history clients together. These changes do not retry delivery.

### Recurring Scheduler calendar

- [Scheduler → Calendar](README.md#browse-upcoming-scheduled-jobs) now counts all upcoming runs, including starts beyond the old 1,024-run interval limit. Select a local date to browse chronological pages of 30. Failed reads offer Retry instead of showing an empty calendar.
- Month boundaries follow the viewer’s time zone. Wall-clock schedules follow dispatch rules, including months without a fifth weekday. Time offsets and maintenance-window status are visible without changing dispatch.
- `GET /api/schedules/calendar` now returns authorized monthly counts and optional day details, not an array of every start. Update clients together. Administrators see all schedules; operators see only schedules and jobs they own.

### Device deletion impact

- Administrators can [review device deletion](README.md#review-device-deletion) for up to 50 devices. The preview distinguishes removed monitoring, group and topology data from retained history and saved targets that may stop resolving.
- Deletion now checks the entire selection again and records a redacted audit summary in the same transaction. Missing devices, reservations, active work or changed evidence prevent partial deletion. No device commands or automatic reassignment.
- Monitoring counts are a snapshot. Routine readings do not invalidate a review, but changes to monitor settings or Smart Group membership do.
- API clients must preview first. The single-device DELETE route requires the reviewed revision, as does the new bulk confirmation endpoint.

### Windows update readiness

- Run the read-only [Preflight check](docs/windows.md#check-update-readiness) from the original source checkout before Update. It checks the local Docker target, project, service health, recent dump evidence, estimated host and container space, and active work.
- Preflight reports ready, blocked or unknown with an exit code and next steps. An expected version difference is a warning before an upgrade; Check still requires the exact version afterward. A recent file is not proof of a usable backup.

---

## [3.2.1] - 2026-12-29

### Guard Windows maintenance against a remote Docker target

- Install, Update, Backup, Restore and Check verify the selected Docker endpoint before contacting the engine or changing files. Remote connections, conflicting overrides and ambiguous settings stop the command without showing private connection details.
- Commands use the verified local endpoint for the entire run, without changing the saved context. See [choosing a local Docker target](docs/windows.md#choose-the-local-docker-target).

### Windows restore recovery

- Restore activation verifies the active database before restarting. If rollback fails or the database identity is uncertain, the app stays stopped and the script reports the names to check. See [recovery guidance](docs/windows.md#if-activation-fails).

---

## [3.2.0] - 2026-12-29

### Windows Docker Desktop startup

- Install, Update and Check show elapsed time by stage, for example `[Database health +10s] Still waiting...`. Bounded waits distinguish an unavailable engine or Compose plugin, database recovery, a port conflict, app startup and an image version mismatch.
- `Check` is read-only. If app health times out, leave migrations running and retry `Check`. Diagnostics omit private settings, raw command output and HTTP bodies. See the [Windows troubleshooting guide](docs/windows.md#if-a-stage-fails).

### My next actions

- Dashboard and My fleet replace the open-approval count with personal reviews, approved requests to check for release, and the owner's held or paused changes. Policy findings and fleet health remain separate.
- Browse five actions at a time, nearest deadline first. Expired requests disappear from the list, and access restrictions apply to both results and totals.
- Links open the relevant approval or change record. All decisions and execution controls stay on their original pages.

### Complete change calendar

- Calendar counts every visible request starting on each local date, even when History has more than 30 records. Counts and results use the viewer’s time zone across month boundaries and clock changes.
- Search by title or change number, select a day and browse starts in chronological pages of 30 without losing your History page. Failed reads show a retry action instead of an empty calendar.
- **View on calendar** opens the local day and page containing the linked request and highlights it. Only authorized changes contribute to counts and results.

## [3.1.3] - 2026-12-29

### Approval deadlines in the inbox

- At the displayed deadline, the inbox disables decisions, closes any open release confirmation and checks the request with the server. It sends no decision.
- The inbox distinguishes a local deadline from a server-confirmed expiry. If a tab was in the background, the inbox checks deadlines again when you return.

---

## [3.1.2] - 2026-12-29

### Prevent duplicate approval and release requests

- Rapid clicks and repeated Enter presses now send a single decision while the inbox waits for a reply. A pending message appears and the other decision buttons stay disabled.
- Simulated slow-response checks verify the number of requests and the final change record for both roles. Approval alone never starts a change.

---

## [3.1.1] - 2026-12-29

### Approval and release during a proposal recheck

- Approval and release now wait for a fresh inspection when a proposal is reopened. Cached details stay hidden while the check runs. Rejection and withdrawal remain available.
- If a recheck starts while the release confirmation is open, the start button waits. A valid result enables it again without starting anything. A mismatch closes the dialog.

---

## [3.1.0] - 2026-12-29

### Maintenance window overlap warnings

- Preview a proposed start against scheduled runbooks you can see. Check shared devices and local times, then open a matching record or its calendar day in a new tab. Templates without a window use a one-hour estimate.
- Selecting a different start requires a new preview. Submission rechecks the calendar, Smart Group membership and permissions. A warning does not reserve a device or prevent an acknowledged request.
- Administrators can pause and cancel another operator’s running change. Cancelling closes waiting prompts and releases their queue slots. Resume and Continue remain requester actions.
- Configuration runbooks now accept only supported MikroTik RouterOS settings. Removed the Cisco hostname step because it could not run in the available device mode. Standalone jobs and inventory are unchanged.
- Added simulated checks for a proposal that changes after inspection. A reviewer can reject but not approve it; the requester can withdraw but not release it.
- No database changes from 3.0.0. Drain active runs before upgrading. Review any earlier Cisco hostname runbooks and withdraw pending requests; these templates cannot run as configuration changes. Refresh open tabs before scheduling.

---

## [3.0.0] - 2026-12-29

### Runbooks and fleet changes

- Create and version runbooks from supported configuration templates. Bind typed inputs to inventory, check health and compliance, and preview device differences and staged batches before starting or scheduling.
- Every runbook requires independent approval and requester release. Track gates, backups, verification, pauses, cancellation and inbox notifications in one change record.
- Search managed devices by site in Topology. Use the map or keyboard-accessible list to inspect documented links and affected devices. No links are inferred.
- Compare named snapshots, add notes, export a redacted report and preview a separately approved recovery. No automatic rollback.
- A failed or interrupted backup now stops the rollout even when a concurrent backup finishes later. Shutdown stops queue admissions immediately. Production cookie examples use secure cookies; the source build keeps its separate HTTP setting.
- Back up PostgreSQL and the original `.env` separately. Drain active work first. Additive migrations preserve existing jobs, schedules and backups. Local installs must push the database schema before restarting; Docker runs migrations on startup. Check the [runbook guide](docs/runbooks.md) before enabling or recovering changes.

---

## [2.5.0] - 2026-12-29

### Restart-safe fleet operations

- Jobs, schedules, firmware and backups now use a PostgreSQL queue. Completed devices stay complete across restarts. Interrupted changes and lost prompts require verification, not automatic replay.
- Administration → Operations shows live health, paged work history and a sanitized support download. Pause new work, set global and overlapping group limits, and resolve interrupted devices. Standalone terminals share the same device reservations.
- Preview and confirm optional output archival, restoration and deletion. Review, retry, rollout and failure evidence is excluded. No output is archived or deleted by default.
- Added PowerShell setup, updates, backups and isolated restore checks for Docker Desktop. PostgreSQL stays private. Docker automation checks versioned builds before publishing.
- Fixed encoded admin disconnects, removed devices repeatedly triggering compliance scans or appearing in alerts, and protected schedules silently retrying invalid submissions. Recurring schedules skip overlaps, scheduled prompts time out after 30 minutes, and terminal reconnects release the prior session.
- Back up PostgreSQL and your matching `.env` separately. Finish older active runs before upgrading; only new queue-backed work can resume safely. Docker adds the queue and archive tables on startup; for local builds run `pnpm --filter @workspace/db run push` before restarting. Do not run a mixed fleet of old and new workers. Legacy orphan cleanup now requires explicit opt-in. Existing source builds keep LAN access and HTTP cookies; set `APP_BIND=127.0.0.1` for local-only access or `SOURCE_COOKIE_SECURE=true` behind HTTPS. Production Compose still uses `COOKIE_SECURE`.

---

## [2.4.0] - 2026-12-29

### Permissions, approvals and compliance

- Assign device and group permissions from Users → Access. Preview effective rights before saving or revoking access. New operators start without fleet grants; existing accounts keep their current role access until deliberately scoped.
- Require a different authorized reviewer for scripts or firmware. Review exact targets, commands, risk, expiry and maintenance windows. A separate release step checks access, schedules and targets again. Decisions and releases link to the audit log. Empty groups skip an occurrence without disabling recurrence; retries that never dispatched remain eligible after review closes.
- Create, preview, edit and retire golden-configuration policies. Set required or ignored fields and time-limited exceptions. Open scoped findings and history from the dashboard, device details and audit records without exposing raw configuration values.
- Back up PostgreSQL first. Docker startup creates the new permission, review and policy tables without replacing existing accounts or jobs. Local installs should run `pnpm --filter @workspace/db run push` before restarting. Both approval switches start off. No credential changes are required.

---

## [2.3.0] - 2026-12-29

### Fleet health and notifications

- Open any Needs Attention count to see the exact matching prompts, outages, failed jobs, drift, overdue backups or pending upgrades, then follow a link to the source.
- Customize your dashboard with availability and job success trends, backup and firmware coverage, frequent failures, recent activity and upcoming schedules. Choose 7, 14 or 30 days.
- Use Alerts → Inbox to filter, read, acknowledge or reopen notifications. Repeated deliveries are grouped. Jobs and prompts follow ownership rules and personal inbox state does not affect colleagues.
- Review outage history and optional read-only RouterOS health samples on device pages. Missing, unsupported and stale readings are distinct from measured zeros.
- Back up PostgreSQL first. Docker startup applies additive monitoring, notification and preference tables and alert source keys. Local installations should run `pnpm --filter @workspace/db run push` before restarting. Monitoring is off by default; outage history begins with observed checks after upgrade.

---

## [2.2.0] - 2026-12-29

### Smart Groups and staged rollouts

- Combine model, vendor, OS, reachability, backup age and drift filters. Preview membership before saving a shared Smart Group.
- Create, duplicate, edit and retire personal job templates with typed inputs. Preview the resolved script and devices before starting or scheduling a revision.
- Run in parallel, sequentially or in canary batches. Require backups, validate output, set a failure threshold and pause, resume, continue or cancel from job details.
- Set time-zone-aware maintenance windows. Scheduler shows skipped starts and the calendar respects job ownership. A changed target set requires a fresh review.
- Back up PostgreSQL and finish active runs before upgrading. Docker startup applies additive changes for Smart Groups, templates, rollout snapshots and skipped tasks. For a local installation run `pnpm --filter @workspace/db run push` before restarting. Existing schedules are not converted.

---

## [2.1.0] - 2026-12-29

### Navigation and devices

- Grouped desktop and mobile navigation into Fleet, Automation, Maintenance and role-specific Administration. Dashboard and Alerts remain pinned, Account & Security stays accessible, and waiting-input counts remain visible when sections collapse. Ctrl+K / Cmd+K opens a keyboard-accessible page switcher.
- Added bookmarkable device overviews at `/routers/:id` with saved reachability and check time, identity, firmware, backups, drift, recent activity and job history scoped to the viewer. Missing observations display as unavailable.
- Added direct job and backup review, permitted terminal access and admin upgrade planning. Bulk actions carry explicit IDs, not groups. Returning restores the list's filter, sort and selection. Changing the search clears the selection.

### Job retries

- Added **Retry failed** and **Retry unreachable** on finished jobs. Each preview shows inclusions, exclusions and a partial-execution warning. Confirmation checks the original outcomes and current inventory again, reuses saved per-device commands and execution settings, and creates a separate linked job and audit entry.
- Excluded successful, active, removed, address-changed, already retried and ambiguous targets. Never re-expand the source groups. Duplicate confirmations cannot claim a source task twice.
- Recorded direct pre-command connection failures separately for manual, scheduled and interactive execution. Do not infer unreachability from logs or old results. Configured connection retries stop after dispatch, including on shell timeouts.

### Upgrade notes

- Added nullable last-check fields on `device_reachability`, a nullable `job_tasks.unreachable` flag and `job_retry_targets`. Docker startup applies the additive schema changes; local installs should run `pnpm --filter @workspace/db run push` before restarting. Existing observations and task history are not rewritten.
- Added isolated PostgreSQL checks and simulated phone, tablet and desktop flows. Regenerated the API client and validators.

---

## [2.0.1] - 2026-08-10

Security-hardening patch on top of 2.0.0, produced by a full security pass
(dependency audit, static analysis, secrets dataflow). No feature, API, or
schema changes.

### Hardening (security scan)

- **Dependency patches.** Bumped `vite`, `tmp`, `ip-address`, and
  `brace-expansion` past known high-severity CVEs (no major-version changes).
  Transitive versions are pinned via pnpm `overrides` so they can't silently
  regress.
- **No more insecure Docker defaults.** `docker-compose.prod.yml` now refuses
  to start without `DB_PASSWORD`, `SESSION_SECRET`, and
  `CREDENTIAL_ENCRYPTION_KEY` instead of silently falling back to `changeme`
  values — and it now actually passes `CREDENTIAL_ENCRYPTION_KEY` through
  (previously the app booted and then failed on the first credential
  operation in production). A documented `.env.example` ships alongside, and
  `.env` is gitignored.
- **First-boot admin password no longer printed to logs.** When
  `INITIAL_ADMIN_PASSWORD` is unset, the generated password is written to a
  mode-0600 file (path printed at boot) instead of appearing in container
  logs, which routinely end up in log aggregators and support pastes.

---

## [2.0.0] - 2026-08-10

The fleet-management release. Five new top-level capabilities (backups, drift
detection, upgrade orchestration, alerting, audit) plus 2FA, API tokens, and
job-output analytics. No breaking API changes; the major bump reflects the
scale of the additions. Schema changes are applied automatically on startup.

### Configuration management

- **Config backups & version history.** Capture `/export` from any selection of
  routers on demand or on a schedule. Every snapshot is stored per device with
  a content hash; identical exports are deduplicated. A diff viewer shows
  line-level changes between any two versions.
- **Golden configs & drift detection.** Pin a blessed configuration per router;
  a background loop re-checks the fleet and flags drift. The Drift page shows
  each deviating device with a diff against its golden copy.

### Fleet operations

- **RouterOS upgrade orchestration.** Plan an upgrade wave across selected
  devices, track per-device phases (check → download → reboot → verify), and
  cancel mid-flight. Version checks and reachability probes run before any
  device is touched.

### Alerting

- **Alert rules & channels.** Telegram, email (SMTP), and webhook channels with
  test-send support. Rules fire on device down/up, job failure, drift detected,
  and upgrade completion. All notifications are recorded in an alert history
  with delivery status.

### Job insights

- **Fleet-wide output search.** Full-text search over every stored device
  output across all jobs (trigram-indexed when the `pg_trgm` extension is
  available, with a transparent fallback otherwise).
- **Identical-output grouping.** A job's task list can be collapsed by output
  hash so byte-identical results render as a single row.

### Security & access

- **TOTP two-factor authentication.** Enrolment with QR code, 6-digit login
  challenge, one-time recovery codes, and admin reset for locked-out users.
  TOTP secrets are stored encrypted.
- **API tokens.** Bearer tokens (shown once at creation, stored hashed) for
  browser-less REST access, with optional expiry and instant revocation.
- **Audit log.** Logins, TOTP events, job/router/group/credential/snippet/
  schedule mutations, and admin actions are recorded with actor and origin IP.

### Upgrade notes

- Eight new tables and three new `users` columns are created automatically at
  startup (or by `docker-entrypoint.sh` in container deployments).
- The `pg_trgm` PostgreSQL extension is enabled automatically when permissions
  allow; without it, output search still works but scans sequentially.
- No configuration changes are required. Existing sessions, credentials, and
  schedules are untouched; 2FA is opt-in per user.

---

## [1.17.0] - 2026-06-04

A hardening release: data-integrity constraints, safer scheduling, stricter
input validation, and cross-site protection on live streams. One schema change
(new unique constraints) — see upgrade note below.

### Data integrity

- **Unique constraints on names and group membership.** `routers`, `snippets`,
  `router_groups`, and `credential_profiles` now enforce unique `name` values,
  and `group_routers` / `group_subgroups` have composite unique constraints so
  the same router or sub-group can't be linked into a group twice. Postgres
  unique-violations (`23505`) are mapped to a clean `409 Conflict` with a
  friendly message instead of a generic `500`.

### Reliability

- **Scheduler advisory-lock refactor.** The schedule runner previously held a
  transaction-scoped advisory lock for the full duration of a tick. It now
  takes a session-level `pg_try_advisory_lock` on a dedicated client, runs the
  tick *outside* any transaction, and releases the lock in a `finally`. This
  prevents a long-held lock from stalling scheduling and keeps concurrent app
  instances from firing the same schedule simultaneously.

### Security

- **Strict request validation.** `POST`/`PUT /api/credentials` and
  `PUT /api/groups/:id/move` now validate their bodies with zod `safeParse`
  before any database access, rejecting malformed input with a `400` and a
  specific message.
- **Cross-origin guard on SSE streams.** The Server-Sent Events endpoints
  (`/api/tasks/parked/stream`, `/api/jobs/:id/live`,
  `/api/routers/:id/terminal`) can't carry the `X-Requested-With` CSRF header
  that `fetch` uses, so they now validate `Origin`/`Referer` against the
  same-origin host and `ALLOWED_ORIGINS` (enforced in production), blocking a
  cross-site page from opening these authenticated streams.

### Upgrade notes

- This release adds unique constraints. If your database already contains
  duplicate router/snippet/group/credential-profile names, deduplicate them
  before deploying or the constraint creation will fail. Run `db:push` (or your
  migration step) as part of the deploy.

## [1.16.0] - 2026-06-04

A bug-fix release focused on interactive sessions and restart reliability.
No schema changes, no new env vars, no upgrade steps.

### Interactive sessions

- **Fixed: prompts could time out while Auto Reply was off.** When a device
  paused on a prompt with Auto Reply disabled, the task entered
  `waiting_input` but the per-device *global* timeout kept ticking, so the
  session was hard-killed once `timeoutSeconds` elapsed — even while the
  operator was looking at the prompt. The global timeout now clears the
  moment a session enters `waiting_input` and is re-armed with a fresh
  window in `sendInput` once a response arrives. (The auto-confirm/parked
  path already cleared its timer on park; the interactive path did not.)
- **Fixed: bulk parked-prompt controls were broken.** The "Send to all" and
  "Abort all" buttons for parked auto-confirm prompts built a malformed URL
  (`${baseUrl}api/...` instead of `${baseUrl}/api/...`), resolving to a 404,
  so they silently failed. Bulk respond/abort across many waiting sessions
  now works.
- **"Waiting for Input" summary now includes parked prompts.** The job
  summary stat counted only interactive `waitingDevices`, reading zero on
  auto-confirm jobs even while sessions were parked. It now adds the parked
  count. The interactive "Send to All" controls still key off the
  interactive count only.

### Reliability

- **Startup reaper for orphaned tasks/jobs.** Interactive sessions and the
  parked-prompt registry live only in memory, so a restart (deploy, crash,
  container stop) left their `job_tasks` rows stuck in
  `pending`/`running`/`waiting_input` and parent jobs stuck in `running`
  forever, with the UI showing dead sessions as live. On boot the server now
  sweeps these to `failed` ("Interrupted by server restart") before the
  scheduler starts. Recurring schedule templates (status `scheduled`) are
  untouched — only actual run rows are reaped.
- **Router terminal no longer leaks sessions on reconnect.** `connect()` now
  closes any existing `EventSource` before opening a new one, so repeatedly
  clicking Connect doesn't abandon prior SSH sessions server-side or consume
  the admin-terminals quota.

---

## [1.15.0] - 2026-06-04

A small internal-quality release: structured logging and a first unit-test
suite. No schema changes, no new env vars required, no upgrade steps.

### Observability

- **Structured JSON logging (pino).** The ad-hoc `console.log`/`console.error`
  calls in the server entrypoint, the Express app setup, and the scheduler
  have been replaced with a leveled pino logger. Each line is a single JSON
  object carrying `level`, `time`, a `component` tag (`app` / `server` /
  `scheduler`), the message, and any structured fields (port, signal,
  schedule id, error). This makes the logs ingestible by Loki / ELK /
  Datadog without regex scraping, and filterable by level and component.
- **`LOG_LEVEL` env var.** Controls verbosity
  (`trace|debug|info|warn|error|fatal|silent`). Defaults to `info` in
  production and `debug` in development. No transport is bundled — the
  server writes JSON to stdout (correct for a container), and operators who
  want pretty local logs can pipe the dev process through `pino-pretty`.

### Internal

- **Unit test suite (vitest).** Added focused unit tests for the
  highest-risk pure logic, runnable with
  `pnpm --filter @workspace/api-server test`:
  - `computeNextRun` — one-time/interval/daily/weekly/monthly next-run
    computation, including drift-resistant skipping of missed interval
    slots and the nth-weekday-of-month edge cases (e.g. a non-existent
    5th Friday).
  - `applyTagSubstitution` — placeholder replacement, control-byte/CR
    stripping, and newline preservation for multi-line values.
  - `appendWireLog` — per-line truncation at the char cap and trailing
    partial-line buffering.
  - `stripAnsi` / `stripAnsiStream` — CSI removal and reassembly of an
    escape sequence split across two chunks, plus the pending-buffer cap.
  - `parsePagination` — limit/offset parsing and `[1, 500]` clamping.
- **`schedule-math.ts` extraction.** `computeNextRun` and
  `getNthWeekdayOfMonth` were moved out of `scheduler.ts` into a
  dependency-free module (it imports only the schedule row *type*, erased
  at compile time) so the date math can be unit-tested without opening a
  database connection. `scheduler.ts` re-imports them — no behavioural
  change.

---

## [1.14.0] - 2026-04-21

A focused security-hardening release driven by the post-1.13 audit. Addresses
the two Critical and four High findings, plus two cheap Mediums. No feature
changes — read the upgrade note before deploying.

### ⚠ Required upgrade step

Before starting the new container in production, generate and persist a
**32-byte master key** for credential encryption:

```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Save the value in your deployment secret store as
`CREDENTIAL_ENCRYPTION_KEY`. The API server refuses to start in production
without it, and **losing this key permanently bricks every stored device
password** (you'd have to re-enter them all by hand). In dev the server
falls back to a deterministic key derived from your DATABASE_URL with a
loud warning — never use a dev DB dump in prod.

A one-shot migration runs at container start and encrypts every legacy
plaintext row in place. The migration is idempotent — already-encrypted
rows are skipped — so it's safe to re-run on every restart.

### Security

- **C-1 Credentials encrypted at rest.** `routers.ssh_password`,
  `routers.enable_password`, `credential_profiles.ssh_password`, and
  `credential_profiles.enable_password` are now stored as AES-256-GCM
  ciphertext with a 12-byte IV and 16-byte auth tag, prefixed `enc:v1:`
  so the read path can distinguish encrypted rows from legacy plaintext
  during the upgrade window. A database dump leak no longer reveals the
  device fleet's credentials. Decryption is best-effort on read (logs and
  returns null on tag mismatch rather than crashing the request); writes
  are encrypt-on-save and idempotent.
- **C-2 SSH host-key verification is mandatory.** The `hostKeyTrust`
  field on `SSHExecOptions`, `ConnectSSHOptions`, and the jump-host
  helper has been promoted from optional to required, and a runtime
  guard rejects any call that passes a missing or malformed trust
  object. Previously, omitting the field silently disabled the verifier
  (== accept any presented key), which meant a single forgotten call
  site converted that connection into a MITM target. Type-level
  enforcement plus the runtime guard means the only remaining way past
  is an explicit `{ routerId, expectedFingerprint: null }` (TOFU pin on
  first sight).
- **H-1 Schedule IDOR fixed.** Schedules are now scoped per-user just
  like jobs. The list endpoint filters by `created_by` for operators
  (admins see all); GET / PUT / DELETE on `/schedules/:id` go through a
  `requireScheduleAccess` helper that returns 403 if the caller doesn't
  own the row (and isn't admin). Previously any logged-in user could
  view, modify, or delete any other user's schedule by guessing IDs.
- **H-4 Job-preview XSS removed.** The "preview resolved scripts"
  dialog on the new-job page no longer renders user-controlled script
  content via `dangerouslySetInnerHTML`. The same highlighting of
  unresolved `{{TAG}}` placeholders is now achieved with React JSX:
  the resolved script is split on the placeholder regex and each
  segment renders as a text node (safely escaped by React) or a
  `<mark>` element. Any HTML smuggled in via a script body or
  Excel-substituted variable is now shown as literal text.
- **H-7 No more well-known default admin password.** The seed script
  reads `INITIAL_ADMIN_PASSWORD` from the env on first start. If unset,
  it generates a 24-char random password and prints it once to the
  container logs (banner-framed so it's hard to miss). Installs upgraded
  from older versions that still have `admin123` in place get a loud
  warning at every startup until the password is rotated.
- **M-13 SESSION_SECRET placeholder rejection.** In addition to the
  existing 16-char minimum, production startup now refuses four
  well-known placeholder strings (`change-this-to-a-long-random-string`,
  `your-secret-here`, `changeme`, and the codebase's own example dev
  secret). Operators copy-pasting an example `.env` into prod get a
  startup error instead of a forgable signer. The dev-mode fallback
  was also removed: a non-prod boot with no SESSION_SECRET now
  generates a random ephemeral secret per process (sessions don't
  survive restart) instead of using the known dev placeholder string.
- **M-14 Shell hygiene + post-migration crypto pass.** The Docker
  entrypoint now runs with `set -u` (unset variables abort) in addition
  to `set -e`, with `pipefail` guarded so minimal busybox shells don't
  blow up at parse time. Typos in env names that used to expand to empty
  strings — sometimes silently breaking migrations — now abort startup
  explicitly. The entrypoint also runs the credential-encryption
  migration after `drizzle-kit push` so legacy rows get encrypted on
  every restart (idempotent; non-fatal).

### Migration / upgrade notes

- **Set `CREDENTIAL_ENCRYPTION_KEY` before first start in production.**
  Without it, the API server refuses to boot. See the upgrade step at
  the top of this entry.
- **Set `INITIAL_ADMIN_PASSWORD` before first start of a fresh
  deployment** if you want a known admin password. Otherwise capture the
  random one printed in the container logs.
- **Existing installs need no manual data migration.** Legacy plaintext
  credential rows continue to read correctly until the next write or the
  one-shot encrypt-credentials script runs at container start.
- **Schedules created by other users will disappear from operators'
  lists.** This is the IDOR fix — admins can still see and reassign
  them. If you were relying on cross-user schedule visibility, all users
  who need to see a given schedule now need admin role.

---

## [1.13.0] - 2026-04-21

A single audit-driven hardening release covering schema integrity, SSH-core
safety, scheduler atomicity, and container infrastructure. No new features —
this is the "make sure everything we've shipped doesn't bite us" release.

### Schema (foreign keys + cascade behaviour)

Every join column in the database now has an explicit FK constraint. Previously
the parent/child relationships were enforced only at the application layer,
which meant a crash mid-DELETE — or any forgotten cleanup path — could leave
orphan rows pointing at deleted parents. The FK rules are tuned per relation:

- `job_tasks.job_id → batch_jobs(id)` **ON DELETE CASCADE**. Deleting a job
  now cleans up its tasks atomically; the manual cascade in `DELETE /jobs/:id`
  becomes belt-and-braces.
- `schedules.job_id → batch_jobs(id)` **ON DELETE CASCADE**. Same reasoning.
  The scheduler tick's "template missing → disable schedule" defensive
  fallback is now unreachable.
- `group_routers.{group_id, router_id}` **ON DELETE CASCADE** on both sides.
  Deleting a group or a router cleans up its membership rows automatically.
- `group_subgroups.{parent_group_id, child_group_id}` **ON DELETE CASCADE**.
- `saved_views.user_id → users(id)` **ON DELETE CASCADE**. Personal view
  state goes with the user.
- `device_reachability.router_id → routers(id)` **ON DELETE CASCADE**.
- `routers.credential_profile_id → credential_profiles(id)` **ON DELETE
  SET NULL** (already nullable). Deleting a profile orphans the routers
  cleanly — they fall back to inline credentials.
- `credential_profiles.jump_host_id → credential_profiles(id)` **ON DELETE
  SET NULL**. Self-FK; deleting the bastion profile drops the reference.
- `router_groups.parent_id → router_groups(id)` **ON DELETE SET NULL**.
  Children become roots instead of vanishing.
- `batch_jobs.created_by` and `schedules.created_by` are intentionally NOT
  FK'd to `users(id)`. Audit history must survive user deletion.
- `job_tasks.router_id` is intentionally NOT FK'd to `routers(id)`. Task
  rows snapshot router name + IP at creation time so the audit trail
  remains meaningful when a device is later removed.

The Docker entrypoint now runs an idempotent orphan-cleanup pass before the
schema push so upgrades from older versions can't fail at FK creation. New
indexes added on `schedules.created_by` for the new FK.

### Backend security

- **Session lifetime tightened from 7 days to 12 hours** (still rolling, so
  active operators never notice). A forgotten tab on a shared workstation
  now logs itself out by morning instead of holding a credential window
  open for a week.

### SSH core

- **Per-line wire-log truncation (1024 chars).** A single device line
  longer than the cap is truncated with a marker so binary blob dumps,
  base64 backups, or RouterOS multi-MB single lines can't bloat the
  `batch_jobs.connection_log` JSON column even while the total line count
  is well under the existing 4000-line cap.
- **Enable-password redaction in the wire log.** When the auto-confirm
  shell handler types the stored enable secret in response to a
  `Password:` prompt, the wire log records `[REDACTED password response]`
  instead of the cleartext characters. Without this, the secret was
  captured into `connection_log` and visible to anyone with read access
  to the jobs detail page or DB dumps.

### Scheduler

- **Atomic template-clone**. The "create new running batch_jobs row +
  insert all child job_tasks" pair is now wrapped in a single
  transaction. Without this, a crash or pool eviction between the two
  inserts left a `running` job with zero tasks — a perpetually 0/N
  progress bar the operator could never resolve. The transaction
  guarantees both rows exist or neither does.
- **Drift-resistant interval scheduling**. `computeNextRun()` for
  interval schedules now anchors on the previous `nextRunAt` rather
  than `now()`, walking forward by N intervals until it lands in the
  future. A late tick — long-running job, container restart — no
  longer silently shifts the entire cadence forward (a "every 60 min"
  schedule that misses by 7 min is no longer "every 67 min from then
  on"). Missed slots are skipped cleanly without compounding drift.

### Infrastructure

- **Container now runs as a non-root user (`node`, uid 1000)**. Any RCE
  in our process — or a malicious SSH script that abuses ssh2's local
  socket APIs — is no longer running as root with full container
  privileges. Combine with `--cap-drop=ALL --security-opt=no-new-privileges`
  at `docker run` for further hardening.
- **Built-in `HEALTHCHECK`** hits `/api/healthz` every 30s after a 60s
  startup grace period. Failing health flips the container to "unhealthy"
  so orchestrators (Docker swarm, k8s, watchtower) can restart it.
- **Graceful shutdown on SIGTERM / SIGINT**. The new handler in
  `index.ts` stops the scheduler, drains in-flight HTTP requests (15s
  timeout), then closes the DB pool before exiting. No more "client has
  already been closed" errors during rolling deploys, and SSE / SSH
  streams get a clean termination instead of a torn socket.
- **`drizzle-kit push --force` is now gated behind
  `ALLOW_DESTRUCTIVE_MIGRATIONS=1`**. Default upgrades use plain
  `db:push`, which fails loudly on data-destroying changes (column
  drops, type changes, table renames mis-detected as drop+create)
  instead of silently wiping data. Operators with disposable databases
  (CI deploys) can opt back into the legacy behaviour with the env var.

### Notes

A handful of audit findings from the late-1.12 review were already
addressed in tree before this release shipped — tag-substitution
control-byte sanitization, preview-pane HTML escaping, EventSource
visibility cleanup on all three SSE consumers, /respond payload
validation, terminal input length cap, TOFU host-key verifier wiring.
Those were re-verified during the 1.13.0 sweep and left as-is.

Structured logging (pino) and a unit-test suite (vitest) were
considered for this release and deferred to 1.14.0 — they are
quality-of-life improvements, not security fixes, and bundling them
into this release would have delayed shipping the actual hardening
work.

---

## [1.12.0] - 2026-04-21

### Added
- **Per-credential-profile legacy SSH algorithms.** Each credential profile now has an "Allow legacy SSH algorithms" toggle. When off (the default), connections negotiate only the modern algorithm set (curve25519/ecdh KEX, AES-GCM/CTR ciphers, ed25519/ecdsa host keys, hmac-sha2 MACs) — which is what openssh-9 and RouterOS-7 want. Turn it on per profile to add `ssh-rsa` host keys, `diffie-hellman-group1-sha1` / `group14-sha1` KEX, `3des-cbc` / `aes128-cbc` ciphers, and `hmac-sha1` / `hmac-md5` MACs for old hardware (Cisco IOS 12, ancient HP ProCurve, RouterOS-6 with stock crypto). Scoped per profile so a single legacy device doesn't widen the algorithm surface for the whole fleet. Flag flows through one-shot jobs, the interactive web terminal, and the scheduler.
- **Opt-in pagination on list endpoints.** `GET /routers`, `GET /jobs`, `GET /snippets`, `GET /users`, and `GET /schedules` now accept `?limit=N&offset=M`. With `limit` set, the response is `{ items, total, limit, offset }`; without it, the endpoint still returns a bare array (fully backward compatible — existing UI keeps working unchanged). Limit is hard-capped at 500 to keep large fleets from blowing memory on a single request. New shared helper `lib/pagination.ts` parses + validates query params in one place.
- **Live SSE channel for parked tasks.** New endpoint `GET /api/tasks/parked/stream` (Server-Sent Events) emits an initial snapshot then live `parked` / `unparked` events. Scope-aware: admins see every parked task across the fleet, operators see only tasks on jobs they own (with an in-memory ownership cache). 25-second heartbeat keeps proxies from killing the connection. The job-detail page now subscribes to this stream instead of polling `GET /jobs/:id/parked-tasks` every 3 s — same UX, no busy-poll.

### Schema
- **All user-facing time columns moved to `timestamptz`** across routers, schedules, users, snippets, credential_profiles, jobs, and groups. Sessions (`sessions.expire`) is unchanged because it's owned by express-session. Stored values are unchanged on existing rows — Postgres reinterprets the wall-clock timestamp as UTC by default — but new writes record an explicit timezone, so cross-timezone deployments no longer drift on the daily summary timestamps shown in the UI.
- **Foreign-key cascade indexes** added on `credential_profiles.jump_host_id` and other FK columns that were doing sequential scans on cascade delete / lookup. Verified every FK column on the high-traffic tables (routers, jobs, job_tasks, schedules, group_routers) has a covering index.
- **`credential_profiles.use_legacy_algorithms boolean not null default false`** — backs the new per-profile algorithm toggle (see Added).

### Fixed
- **EventSource streams now release on tab background.** The job-detail page (both the live SSE feed and the new parked-tasks stream) and the router-terminal page used to keep their `EventSource` open indefinitely after the user switched away. With many operators that meant dozens of half-dead long-lived connections per API replica. Now we close on `visibilitychange → hidden` and reopen cleanly on visible. Catches up on missed events through the snapshot the SSE endpoints emit on (re)subscribe.
- **Admin-disconnect race in the interactive terminal.** The web terminal's SSE handler (`routes/router-terminal.ts`) had a window between "request comes in" and "ssh2 client.connect resolves" where an early client `req.on("close")` would skip cleanup, leaving the SSH socket and connect timer dangling until ssh2 timed out on its own. We now register the close handler before the connect call and have it fire idempotently against whatever resources exist at the time of close. When an admin force-closes an operator's terminal, the operator sees an explicit "Terminal closed by administrator" line in their stream instead of the connection just going silent.

### Internal
- New `lib/pagination.ts` (shared `parsePagination(req)` helper) is the single source of truth for limit/offset parsing across all list endpoints.
- New `lib/stuck-prompts.ts` `EventEmitter` decouples the parked/unparked state machine from any specific transport — the SSE endpoint subscribes to it, but the same emitter is reused for the sidebar badge counter without re-running the DB query.
- `routes/router-terminal.ts` connection-cleanup logic refactored to a single `cleanup()` closure that's safe to call multiple times. Eliminates the four overlapping cleanup paths the file used to have.
- Frontend pagination UI (Prev/Next + page-size selector) for the routers and jobs lists is intentionally deferred to a follow-up — the backend is in place, the existing UI keeps working against the bare-array shape.

---

## [1.11.0] - 2026-04-21

### Security
- **Operator accounts can no longer mutate the device fleet.** The write endpoints on routers, groups, and schedules (POST/PUT/DELETE, plus router import, group member add/remove, and per-device + bulk fingerprint refresh — both of which persist `vendor/osVersion/model/lastFingerprintAt`) now require admin role — operators get 403. Previously any signed-in user could add, edit, or delete any device, group, schedule, or fingerprint row. Read access is unchanged: operators still see the lists and can run jobs against existing devices.
- **Per-job authorization (IDOR fix).** Every `/jobs/:id*` endpoint — `GET /jobs/:id`, `/jobs/:jobId/tasks/:taskId`, `/jobs/:id/live` (SSE), `/jobs/:id/export`, `/jobs/:id/parked-tasks`, `PUT`, `DELETE`, `/rerun`, `/cancel`, `/respond`, parked-task `provide-input` and `abort`, and the global `GET /tasks/parked` — now enforces "admin OR you created the job". Previously these only checked `requireAuth`, so any signed-in operator could read or mutate another operator's job (and its connection logs / device output / sensitive command results) by guessing the id. Operators get a 404 (not 403) on someone else's job to avoid leaking job-id existence. The list-scope fix on `GET /jobs` is the same change.
- **CSV/Excel tag substitution strips control bytes.** `applyTagSubstitution` now strips `\x00`–`\x1F` (except newline) and `\x7F` from substituted values, so a hostile or malformed cell can't smuggle ESC sequences, NUL bytes, or other C0 control characters onto the SSH wire and wedge legacy CLIs. Newline (`\n`) is deliberately preserved because operators legitimately substitute multi-line values (banner text, multi-step config blocks).
- **Logout actually clears the session cookie.** `POST /auth/logout` was destroying the server-side session row but leaving the `connect.sid` cookie on the browser, which would then re-attach to the next request and silently issue a new empty session under the same id. The endpoint now sends `Set-Cookie` with `Max-Age=0` (and matching `path/httpOnly/sameSite/secure` attributes) so the browser drops the cookie immediately.

### Fixed
- **Multi-instance scheduler safety.** The 30-second tick is now wrapped in a Postgres *transaction-scoped* advisory lock (`pg_try_advisory_xact_lock`, run inside a drizzle transaction). On single-instance deployments this is a no-op (the lock is always free). On HA / rolling-deploy setups where two API replicas were briefly running together, both schedulers were racing on the same due schedules and cloning every template job N times. Only one replica's tick runs per round; the other(s) skip cleanly. The xact-scoped variant (vs. session-scoped) auto-releases on commit on the same pooled connection, so we can't leak the lock when pooled connections rotate.
- **Atomic job and group deletes.** Three multi-step writes that could leave orphan rows on partial failure are now wrapped in transactions: `POST /jobs` (parent job + per-device tasks + status flip), `DELETE /jobs/:id` (schedules + tasks + parent), and `DELETE /groups/:id` (router members + parent links + child links + group). Previously, a mid-cascade failure could deadlock the UI showing 0/0 tasks forever or leave orphan join-table rows pointing at deleted ids.
- **Production startup refuses memory-store sessions.** `app.ts` used to fall back to express-session's in-process `MemoryStore` with a warning when `DATABASE_URL` was missing. In production this silently breaks login on every container restart and on every multi-replica deployment (the store isn't shared across processes). It's now a hard error: the server refuses to start in production without a session store.

### Internal
- Added a `requireAdminAuth(req)` helper in `lib/auth.ts` that combines `requireAuth` + `getCurrentUser` + `requireAdmin` into one call and returns the resolved user. The eleven mutation endpoints touched in this release use this consistently instead of repeating the three-line pattern.

### Future work (deliberately deferred)
These items came out of the same audit but were skipped from 1.11.0 because they require destructive schema migrations, coordinated FE rewrites, or new schema columns:
- Pagination (`?limit=&offset=`) on `GET /routers`, `GET /jobs`, and `GET /groups`. Large fleets currently round-trip every row on every list refresh.
- `timestamp` → `timestamptz` schema migration. All time columns currently store naïve local time; cross-timezone deployments can show drift.
- Foreign-key cascade indexes on `job_tasks.job_id`, `schedules.job_id`, `group_routers.group_id`, etc.
- Per-credential-profile SSH algorithm split. Today every connection uses the same expanded legacy-friendly algorithm list.
- Replace parked-task polling (sidebar amber badge) with an SSE channel.
- Frontend `EventSource` cleanup on the job-detail page when the tab loses visibility.
- `admin/terminals.tsx` `AbortController` cancellation of in-flight 5s refresh fetches on unmount.

---

## [1.10.1] - 2026-04-21

### Internal
- **TypeScript cleanup pass.** A wide LSP sweep surfaced ~50 pre-existing type errors that had accumulated under the radar — none of them caused by the 1.10.0 SSH refactor. The per-package `tsc` builds had been passing because cross-package errors only show up under `pnpm -r run typecheck`. All resolved with no behaviour change. Specifics:
  - Disambiguated duplicate exports in `@workspace/api-zod` (orval emits the same param/response types in both `api.ts` and `types/`; explicit re-exports in the barrel file pick the canonical one).
  - Rebuilt `@workspace/db` declarations (stale `tsbuildinfo` + missing `dist/index.d.ts` had cascaded into TS6305 across consumers and TS2339 on `db.update().set({}).cascade()` chains).
  - Eight `useQuery` call sites now pass `queryKey` explicitly — TanStack Query v5 tightened `UseQueryOptions` so the orval-generated hook wrappers can no longer infer it for you when you also pass `enabled`/`refetchInterval`. Affected: `auth-context`, `credentials`, `groups`, `jobs/detail`, `jobs/new`, `scheduler/new`, `users`.
  - `admin-terminals.tsx` was treating the `customFetch` return value as a raw browser `Response` (calling `.ok` and `.json()` on it). Same regression pattern fixed in 1.8.22 — `customFetch<T>()` returns the parsed body directly and throws `ApiError` on non-2xx. Rewrote both call sites to use try/catch.
  - `jobs/new.tsx` was missing the `useConfirm` import + hook — the 5+ device safety prompt would have thrown `confirmDialog is not defined` at runtime the moment an operator tried to run a large-batch ad-hoc job.
  - `lucide-react` v0.541 removed the `title` prop from icon SVGs — wrapped the two reachability indicators in `<span title=…>` so the tooltip still works.
  - `useRef<…>()` calls now pass an explicit initial value (React 19 / `@types/react` 19 made the no-arg overload an error).
  - `SSH_ALGORITHMS` now declares `import('ssh2').Algorithms` instead of the inferred `string[]` shape, so the four `conn.connect({ algorithms })` sites no longer need `any`-cast escape hatches.
  - `scheduler.executeJobTasks` coerces `options.autoConfirm` from `boolean | null` to `boolean | undefined` at the `executeSSH` call site.

---

## [1.10.0] - 2026-04-21

### Internal
- **SSH primitive consolidation.** The connect-and-PTY logic was duplicated across three places:
  - the auto-confirm batch path in `lib/ssh.ts` (`executeOnce`),
  - the per-device standalone terminal in `routes/router-terminal.ts`,
  - and the interactive job runner in `lib/interactive-session.ts`.

  Each had its own copy of: dial-and-handshake, `connectViaJumpHost` wiring, host-key TOFU, the shared `SSH_ALGORITHMS` list, the `24×200 vt100` PTY config, the smart cursor-DSR responder (`makeCursorResponder`), and the stateful ANSI stripper (`stripAnsiStream` + `flushStripState`). Every fix from 1.8.20 onward (DSR responder, binary-decode ANSI stripping, explicit PTY dimensions, post-prompt idle timer) had to be applied three times by hand, and one of the three paths always lagged.

  Extracted a shared **SSHSession primitive** in `lib/ssh.ts`:
  - `connectSSH(opts, listeners)` — opens a direct or jump-host SSH connection with the project's standard algorithm list, optional host-key TOFU, and listener attachment that's safe across both paths (handshake fires only on the direct path; bastion path resolves post-handshake — documented).
  - `openInteractiveShell(conn, opts?)` — opens a PTY shell with the standard `24×200 vt100` config and returns a handle exposing the underlying `stream`, a `cursorRespond(chunk)` for raw-byte consumers, a `processData(chunk, source?)` for stream-stripped consumers, and a `flushTail()` for end-of-stream drainage.

  The three upper state machines on top (auto-confirm prompt detection + parking in `executeOnce`, multi-device SSE coordinator + sequenced send in `interactive-session`, raw-byte browser pipe in `router-terminal`) are unchanged.

### Notes
- No user-visible behaviour change. Same wire-log lines, same prompt detection, same parking, same terminal rendering, same fingerprinting. Strictly an internal cleanup so the next SSH-layer fix only has to be made once.
- `ConnectSSHOptions.hostKeyTrust` is optional (only the legacy `executeOnce` ad-hoc / fingerprint path may pass undefined; all router-attached operations pass a real trust object).

---

## [1.9.0] - 2026-04-21

### Added
- **"Needs Attention" mid-session for auto-confirm jobs.** When the shell hits a prompt the auto-responder doesn't recognise, the SSH session is now parked instead of closed on idle. The task flips to `waiting_input`, the timeout is stood down (30-min hard ceiling), and the job detail page shows an amber panel with the prompt and per-device **Submit** / **Abort** controls. Submitting writes the input into the still-open stream and the run continues; aborting marks the task failed.
- **Audio attention cue.** Short two-tone Web Audio beep when a new device parks. Throttled to once per 2s and only fires on the rising edge.
- **Sidebar parked-tasks badge.** Amber count badge next to "Batch Jobs" whenever any task is parked. Polled every 10s.
- **New REST endpoints:** `GET /api/tasks/parked`, `GET /api/jobs/:id/parked-tasks`, `POST /api/jobs/:jobId/tasks/:taskId/provide-input`, `POST .../abort`.

### Improved
- **Theme legibility.** Destructive red lightened (`0 63% 31%` → `0 84% 65%`, white foreground) so failed badges and buttons are legible in dark mode. Text selection now uses explicit `::selection` rules so highlighted text stays readable on every component.

### Notes
- Parking is opt-in via a new `taskContext` on `executeSSHCommand`; fingerprint, the standalone terminal, and the interactive (`autoConfirm=false`) path are unchanged.
- No schema migration — `waiting_input` and `prompt_text` already exist.

---

## [1.8.29] - 2026-04-20

### Added
- **"Needs Attention" task status.** New task state sitting between `success` and `failed`. After every successful SSH run the scheduler now scans the output for ~25 vendor-aware failure signals (`% Invalid input`, `% Bad command`, `syntax error`, `permission denied`, `command not found`, etc.; deliberately skips bare `wrong`/`bad`/`denied` to avoid false positives on e.g. "wrong password message"). A match flips the task to `needs_attention`, populates a new `failureReason` column, and counts it as failed at the job level. The job detail page shows an amber triangle badge with the matched reason in a tooltip so operators can spot devices that "technically ran" but actually rejected the script.
- **Admin "Active Terminals" page.** New sidebar entry (admin only) at `/admin/terminals` listing every live standalone-terminal SSH session on the API server: user, device, opened-at, idle time, with a one-click **Disconnect** button. Auto-refreshes every 5s. The disconnected operator sees `[disconnected by admin <username>]` in their terminal so they're not left wondering what happened. Idle times over 5 min are highlighted in amber so stuck sessions stand out. Backed by two new admin endpoints (`GET /admin/terminals`, `DELETE /admin/terminals/:key`).

### Improved
- **Post-prompt idle timer raised from 3s to 10s.** Once the command has been sent to the device and output starts streaming back, the auto-confirm shell now allows up to 10 seconds of silence between chunks before considering the response complete (was 3s). Pre-prompt wait stays at 25s. Helps slower devices and longer-running commands that emit output in bursts.
- **Standalone terminal brought up to parity with Batch Jobs / Fingerprint.** The "Open Terminal" page from the devices list was written before most of the SSH hardening and was missing several things. Now it:
  - Resolves credentials through `resolveEffectiveCreds` — devices attached to a credential profile (with no inline password) can now be opened from the terminal page, same as they already could from jobs and fingerprint.
  - Supports **bastion / jump-host** routing via `connectViaJumpHost` when the profile has a `jumpHostId`.
  - Passes the shared `SSH_ALGORITHMS` list so legacy MikroTik / Cisco devices negotiate KEX, ciphers, and HMACs successfully.
  - Opens the PTY with explicit `rows: 24, cols: 200, term: "vt100"` — cols=200 stops RouterOS auto-wrapping, vt100 quiets the worst banner escape garbage.
  - Runs the smart **DSR cursor responder** (`makeCursorResponder`) so RouterOS-style devices don't block waiting for a cursor-position reply.
  - Decodes SSH chunks as `binary` (was `utf8`) so RouterOS's single-byte C1 CSI (0x9B) isn't mangled, then pipes them through the stateful ANSI stripper (`stripAnsiStream` + `flushStripState`) so escape sequences split across TCP frames reassemble cleanly and the final prompt isn't eaten on close.
  - Uses the shared TOFU host-key verifier on both direct and jump-host paths.
- **Concurrency bumped 10 → 20** everywhere SSH sessions are batched: scheduler's `executeJobTasks`, ad-hoc job runs in `routes/jobs.ts`, and the "Fingerprint all" endpoint in `routes/routers.ts`. Twice the throughput against large fleets while still keeping a sane socket ceiling.
- **Terminal session hygiene.** Standalone terminals were previously only cleaned up when the user closed the tab, reconnected to the same device, or the SSH side hung up. Added two safety timers:
  - **Idle timeout** — 10 minutes of complete silence in either direction auto-closes the session with `[session idle for 10 min — auto-closed]`. Reset on any SSH output *and* on any operator keystroke.
  - **Hard ceiling** — 1 hour from session start, never reset, closes with `[session reached the 60-minute hard limit — auto-closed]`. Anything longer should be a Batch Job with proper audit trail.

### Fixed
- **RouterOS fingerprint returning banner ASCII art as the model** (e.g. `"MMM MMM KKK TTTTTTTTTTT KKK"` instead of `RB4011iGS+`). The `+cte` user-suffix doesn't always suppress the login banner on every RouterOS firmware, and banner lines like `MMM MMM KKK` were passing the old `/^[A-Za-z][A-Za-z0-9+\-/. ()]*$/` board-name filter. Two-layer fix: (1) the v7 `:put` parser now anchors its search window *after* the echoed `:put [/system resource get board-name]` line, so the banner isn't even visible to the parser; (2) candidate model lines must now contain at least one digit (real RouterOS board names always do — `RB4011iGS+`, `CCR2004-1G-12S+2XS`, `RB962UiGS-5HacT2HnT`, `CRS328-24P-4S+` — banner ASCII art never does). Either fix alone would be sufficient; both gives belt-and-braces.

---

## [1.8.28] - 2026-04-20

### Improved
- **Job output pane is now as clean as the connection log.** v1.8.27 fixed the wire log via the per-line terminal emulator, but the *output* pane (the text the operator actually reads as the result of the job) was still using the old flat `stripAnsi().trim()`. So users still saw "DěH" leading garbage, the splash banner's many empty padding lines, and the duplicated `/system identity print/system identity print` command line. New `tidyText()` helper applies `tidyLine` per line and trims leading/trailing blank lines; all output-producing sites (both auto-confirm shell paths in `ssh.ts`, the exec path, and the interactive-session resolver) now use it instead. Output for the standard RouterOS identity test now reads as just the banner once and then `name: <hostname>`, with no escape gunk on either side.

---

## [1.8.27] - 2026-04-20

### Improved
- **Connection log is much cleaner.** v1.8.26 made jobs run successfully against RouterOS but the wire log was full of two kinds of noise:
  
  1. **Stray control bytes (`�`, garbled chars).** The previous ANSI stripper only knew about the 7-bit form of escape sequences (e.g. `\x1b[6n`). It didn't recognize the C1 single-byte forms (e.g. `\x9b` is the single-byte equivalent of `\x1b[`), so those bytes leaked through and rendered as `�` or `ě` depending on whether the buffer happened to UTF-8-decode them as part of a valid sequence.
  
  2. **Each command appearing twice.** RouterOS interactive mode echoes a typed command character-by-character, then sends `\x1b[<N>D` to back the cursor up by N chars, then re-renders the same command with syntax-highlight colors. On a real terminal that's "type, back up, overwrite" — the second copy *replaces* the first on screen. Our flat ANSI stripper just removed the color codes, leaving both copies in the log:
     ```
     << [admin@...] > /system identity print/system identity print
     ```
  
  Both fixed by routing every wire-log line through `tidyLine()`, a small per-line terminal emulator. It maintains a virtual cursor and a line buffer, and processes:
  - **CR** (`\r`) → cursor to column 0
  - **Cursor back** (`\x1b[<N>D`) → cursor -= N (clamped)
  - **Cursor forward** (`\x1b[<N>C`) → cursor += N
  - **Line erase** (`\x1b[K`, `\x1b[1K`, `\x1b[2K`) → erase to EOL / to BOL / entire line
  - **Other CSI** (color codes, cursor-pos to row, DSR, etc.) → silently dropped, no effect on buffer
  - **C0 controls** (other than tab/newline/CR) and **C1 controls** (`0x80`–`0x9F`, including the single-byte CSI form) → dropped
  - **Text writes** → write at cursor, advance, padding with spaces if cursor jumped past end
  
  Net effect: that earlier 16-line wire-log block from the test run will now read about 5 lines — the splash banner once, the prompt once, the command once, the result once, the trailing prompt once. No `�` characters, no doubled commands.
  
  Scope is intentionally **per-line**, not full screen emulation. Multi-line cursor moves are rare in our use case and full emulation would be a much bigger change. If a device does something exotic across line boundaries the worst case is the log looks like it did before.

---

## [1.8.26] - 2026-04-20

### Fixed
- **RouterOS jobs still hanging after 1.8.25.** The wire log from the failed v1.8.25 run revealed two more compounding root causes that I missed by guessing instead of looking at the data:

  1. **Dumb DSR responder confused RouterOS into a re-probe loop.** The 1.8.25 responder always replied `\x1b[1;1R` to any cursor-position query. But RouterOS doesn't ask once — it runs a *terminal-size discovery ritual*: send `\x1b[9999B` (cursor down a lot) → DSR (where am I?) → `\x1b[H` (home) → DSR → `\x1b[9999C` (right edge) → DSR. It then *deduces* terminal dimensions from the answers. Telling it the cursor is at 1;1 every time is telling it the terminal is 1 row by 1 column, which sends it into an infinite re-probe loop and the prompt never appears. Replaced with `makeCursorResponder()`, a smart responder that:
     - Maintains a virtual cursor clamped to (rows, cols) — currently 24×200, matching the PTY config.
     - Walks each chunk for cursor-movement CSI sequences (`A`/`B`/`C`/`D` for up/down/right/left, `H`/`f` for absolute position) and updates the virtual cursor.
     - Replies to `\x1b[6n` with the current virtual position. RouterOS now gets `\x1b[24;1R` after a "down 9999", `\x1b[1;1R` after a "home", `\x1b[1;200R` after a "right 9999" — all consistent with a real 24×200 terminal. It deduces correctly and stops probing.
     
     Wired into all three SSH shell paths (auto-confirm, retry-wrapped, interactive-session).

  2. **3-second idle-close timer killed the session during prompt-wait.** The auto-confirm shell mode in `ssh.ts` had an idle timer that fired 3 seconds after the last received byte. Once RouterOS finished its initial probe burst, it went silent waiting for our DSR replies; the device's silence triggered our idle timer, the session closed, and the 20-second prompt-wait ceiling never had a chance to fire. The idle window is now **25 seconds while waiting for the prompt** (longer than the 20s prompt ceiling) and drops to **3 seconds once the command is sent**. Same fix on both auto-confirm shell paths in `ssh.ts`. `interactive-session.ts` was already correctly no-opping the idle handler before `commandSent`, so it didn't need this fix.

  3. **Cleanup.** The prompt-wait `setInterval` is now properly `clearInterval`'d on stream close in both `ssh.ts` shell paths, so it can't leak past the session ending.

  Net effect: connection log on a successful RouterOS job should now show `Waiting for shell prompt (max 20s)` → a few hundred ms of `<<` chunks where the device probes and we reply with cursor positions → `Shell prompt detected after Nms` → `>> /system identity print` → real device output streamed back.

---

## [1.8.25] - 2026-04-20

### Fixed
- **MikroTik RouterOS (and similar) jobs running but doing nothing.** The 1.8.24 prompt-wait fix only patched `interactive-session.ts`; the auto-confirm code path that most jobs actually use lives in `ssh.ts` and still had the old hardcoded 500ms delay. Both `conn.shell()` paths in `ssh.ts` (the direct one and the retry-wrapped one) now use the same prompt-wait + 20s ceiling logic. Three execution paths total, all consistent now.
  
- **RouterOS terminal-size-probe deadlock.** Even with prompt-wait in place, RouterOS jobs would still hit the 20s ceiling because of a deeper issue: when RouterOS opens an SSH shell it emits `\x1b[999;999H\x1b[6n` — "move cursor to row 999/col 999, then report cursor position" — and **blocks waiting for a Device Status Report reply** before printing its prompt. Without a reply, no prompt ever appears. The wire log made this visible: every session showed `<< [9999B` and `<< [9999BZ  [6n` (the leading `\x1b` rendered invisibly) and nothing else.
  
  Two-pronged fix:
  1. **Explicit PTY config.** All three `conn.shell()` calls now pass `{ rows: 24, cols: 200, term: "vt100" }`. With explicit dimensions most devices skip the probe entirely. `cols: 200` also stops RouterOS from auto-wrapping long output lines mid-table.
  2. **DSR auto-responder.** As a belt-and-braces fallback, the data handlers in both `ssh.ts` shell paths now scan each chunk for `\x1b[6n` and immediately reply with `\x1b[1;1R` (cursor at row 1, col 1). Once replied to, devices stop asking. `interactive-session.ts` doesn't need this because the explicit PTY alone is enough for the slower interactive flow, but we may add it there too if any device still misbehaves.
  
  Net effect: RouterOS prompts now appear within a few hundred milliseconds of shell open, the prompt-wait succeeds quickly, and the script actually executes against a ready shell. Connection log will read `Waiting for shell prompt (max 20s)` → `Shell prompt detected after Nms` → `>> /system identity print` → device output.

---

## [1.8.24] - 2026-04-20

### Fixed
- **Race between shell opening and script send on slow-initializing devices.** The interactive runner used to wait a flat 500ms after `conn.shell()` returned and then dump the entire script into the stream. That worked for fast Linux boxes but not for chatty devices — MikroTik RouterOS, Cisco IOS, anything behind RADIUS — where the shell takes several seconds to print its banner and emit the first prompt. During that window the device's TX is pure terminal-init escape sequences (color codes, cursor probes, bracketed-paste toggles), so on the operator side the output pane looked frozen with only control-character noise, and on the device side the script's first command landed in a not-yet-ready shell and was either dropped or interpreted as garbage. Net effect: the job "ran" but did nothing.
  
  Fix: replaced the fixed `setTimeout(..., 500)` with an active wait. We poll `dev.shellBuffer` every 100ms, strip ANSI from the current buffer, and check for a "prompt-shaped" tail using `/(?:^|\n)[^\n]*[>#$%\]:][ \t]*$/` — i.e. any of the typical CLI prompt characters at the very end of the buffer with no trailing newline. As soon as a match is found we flip `commandSent = true` and proceed exactly as before. A 20-second hard ceiling guarantees we always send eventually, even if the device never shows a recognisable prompt — in that case the log records `No shell prompt detected after Nms — sending command anyway` so operators know we fell back. On success the log records `Shell prompt detected after Nms` so you can see exactly how long that particular device took to come up.
  
  The script-directives runner (`<<SLEEP>>` / `<<WAIT>>`) sits inside the same `.then()` callback so it benefits automatically. Connection-log timing now reads naturally: `Waiting for shell prompt (max 20s)` → `Shell prompt detected after 1820ms` → `Executing command (3 line(s)): ...`.

---

## [1.8.23] - 2026-04-20

### Fixed
- **ANSI escape codes leaking into the live output pane** — operators were seeing visible junk like `[9999B`, `Z`, `[6n` in the SSE-streamed "Output" tab even though 1.8.20 added `stripAnsi`. The bug: `stripAnsi` is a pure-function-on-a-complete-string, but it was being called on every individual TCP chunk. When a device emitted `\x1b[6n` (Device Status Report) at a TCP boundary that put `\x1b` at the very end of frame A and `[6n` at the start of frame B, neither chunk had a complete CSI sequence to match. The lone `\x1b` was then consumed by the C0/C1 control-char regex, frame B had no anchor, and `[6n` flowed through to the UI unmodified. Same mechanism explained the `[9999B` (terminal-height probe) and `Z` (cursor-back-tab) leaks.
  
  Fix: a new `stripAnsiStream(state, chunk)` paired with `makeStripState()` and `flushStripState(state)` (all in `lib/ssh.ts`). It scans for the last `\x1b` in `pending + chunk`, decides whether the escape sequence starting there is complete (CSI ends on `0x40-0x7E`, OSC on BEL or ST, charset selectors are 3 chars, single-shifts are 2 chars), and if not, holds the partial tail back as `pending` for the next chunk to complete. Pending is capped at 64 chars so a stuck stream can't pin output forever — past that we flush. On stream close `flushStripState` drains anything still held so the trailing prompt line isn't lost. Wired into `interactive-session.ts`'s shell-data handler. The wire log (`>>` / `<<`) still receives raw bytes intentionally — that's the diagnostic view of what actually went over the socket.
  
  The whole-string `stripAnsi(dev.shellBuffer)` calls at finalize time are unchanged and still correct (they always operate on the complete buffer).

---

## [1.8.22] - 2026-04-20

### Fixed
- **"Unique devices" counter and live reachability dots — for real this time.** Both 1.8.19 and 1.8.21 tried to fix this and both were wrong diagnoses. The actual bug was a misuse of the shared API client: `customFetch` from `@workspace/api-client-react` returns the **parsed response body** (`Promise<T>`) and throws an `ApiError` on non-2xx responses. The two hooks (`useResolvedDeviceCount`, `useReachability`) in `pages/jobs/new.tsx` were treating the return value as a raw `Response` object — checking `res.ok` (always `undefined`, so always falsy) and calling `await res.json()` (never reached). The early-return branch `if (!res.ok) return 0;` therefore fired on every successful call, and the hooks resolved to their defaults forever. Both hooks now consume the parsed body directly and use try/catch to handle the throw-on-error contract. The query keys, memoization, and CSRF-aware request path from previous attempts are kept since they're correct on their own.

### Lessons
- `customFetch` ≠ `fetch`. It returns `Promise<ParsedBody>`, not `Promise<Response>`, and throws on non-OK. Never call `.ok`, `.json()`, or `.status` on its return value. Always either await the parsed body directly or wrap in try/catch — there's no middle ground.

---

## [1.8.21] - 2026-04-19

### Fixed
- **"Unique devices" counter and live reachability dots stuck on the New Job page.** The 1.8.19 changelog blamed array reference instability and added `useMemo` wrappers — that was a misdiagnosis. React Query already deep-compares query keys so reference identity doesn't matter. The actual bug: `useResolvedDeviceCount` and `useReachability` used the global `fetch()` instead of the shared `customFetch` from `@workspace/api-client-react`. The CSRF middleware introduced in 1.8.0 requires `X-Requested-With: XMLHttpRequest` on every state-changing `/api` request, `customFetch` adds that header automatically, plain `fetch` does not — so both POSTs were 403'ing and the catch-all `if (!res.ok) return 0` made the failure invisible. Both hooks now use `customFetch`. The `useMemo` wrappers from 1.8.19 are kept since they don't hurt and are good practice.

### Added
- **Script directives `<<SLEEP N>>` and `<<WAIT>>` for multi-step interactive jobs.** Sometimes a script needs to pause between commands — e.g. after `apt update` you want to wait a few seconds before `apt upgrade -y`, or after a long-running install you need to wait for the prompt to come back before issuing the next command. Two new tokens handle this:
  - `<<SLEEP 5>>` — pause the script runner for 5 seconds (decimals OK, e.g. `<<SLEEP 1.5>>`; clamped to 0.1s–600s per directive). The idle timer is paused during the sleep so the session doesn't auto-close mid-script.
  - `<<WAIT>>` — pause until the device's shell stops emitting data for 1.5s, i.e. until the previous command finished and the prompt returned. Bounded by the per-job timeout so a hung device can't block forever.
  
  Implementation: `parseScriptDirectives` (in `lib/interactive-session.ts`) splits the script into a list of `{kind: 'text' | 'sleep' | 'wait', ...}` segments. If any non-text segment is present the runner switches from a single `writeCommandWithControlChars` call to a sequenced `for...of` loop that sends one text chunk, awaits the sleep/wait, then sends the next. Directives are stripped before reaching the wire, so they don't appear in the device's command history. Both directives are logged in the connection log with start/end markers (`Pausing 5.0s before next segment (<<SLEEP>>)` / `Waiting for shell to go idle (<<WAIT>>)` / `Shell idle, resuming script`).
  
  The per-job `timeoutSeconds` value chosen on the New Job page is now plumbed all the way through to the interactive runner (it was previously hardcoded to 120s, which would clip any script using long pauses). `startInteractiveJob` and the per-device `connectDevice` both accept the timeout, clamped to 5s..2h. Both new-job code paths (fresh job + re-run-existing job) pass it through, and the connection log shows `Timeout: Nms` at the top of every session.

---

## [1.8.20] - 2026-04-19

### Improved
- **Connection log now shows the SSH command/response exchange.** The job-detail "Connection Log" pane previously stopped at metadata (handshake, KEX, auth, prompt detection, idle/close). Operators debugging a script that "ran but did nothing" had no way to tell whether the device echoed the command, returned an error mid-script, or was sitting on a hidden prompt. Now every line written to the stream is logged with a `>>` prefix and every line read back is logged with `<<` (stderr `<<E`), all with the same timestamp format as the rest of the log. Implemented via a new `appendWireLog` / `flushWireLog` helper in `lib/ssh.ts` that line-buffers chunked TCP data so partial writes don't fragment the log. Wired into all four SSH paths: `interactive-session.ts` (jobs page), `ssh.ts` shell + exec mode, and the retry-wrapped shell + exec mode. Hard cap of 4000 lines per session prevents pathological devices (e.g. Cisco `show tech-support`) from bloating the `connectionLog` JSON column past Postgres TOAST limits.

---

## [1.8.19] - 2026-04-19

### Fixed
- **Unique device count on New Job page stuck at 0.** `selectedRouterIds` and `selectedGroupIds` were derived inline (`targets.filter(...).map(...)`) on every render, producing a fresh array reference each time. The `useResolvedDeviceCount` query keyed on those arrays, so its cache key changed every render — every background reachability tick or polling re-render invalidated the in-flight result before it could resolve, and the hook fell back to its `0` default. Wrapped both lists in `useMemo` (and sorted them so `[1,2]` and `[2,1]` hash identically) to stabilize the key.

---

## [1.8.18] - 2026-04-19

### Fixed
- **Job status page crashed on row click.** Expanding a task triggered a temporal-dead-zone `ReferenceError` because the lazy `useQuery` for full task data referenced `job` before the `useGetJob(...)` declaration. Initial render worked (short-circuit on `expandedTask = null`), but the click that flipped `expandedTask` truthy crashed the component and bounced the user to the global error boundary. Moved the expanded-task block below `useGetJob` and added a comment so it can't drift back.

---

## [1.8.17] - 2026-04-19

### Improved
- Devices table: restored the "Added" column and dropped "SSH Config" instead. SSH user/port now appears in a tooltip when hovering the device name (in `user@ip:port` form for easy copy).

---

## [1.8.16] - 2026-04-19

### Improved
- Devices table now fits a normal laptop screen with no horizontal scroll — delete/edit icons are no longer cut off. Cell padding reduced (`px-6` → `px-3`), action icon buttons shrunk to 28px, and the "Added" date column was removed from the grid and moved into a tooltip on the device name. Table minimum width dropped from 1100px to 900px.

---

## [1.8.15] - 2026-04-19

### Improved
- Devices table no longer requires horizontal scroll on a normal laptop screen. SSH config column now stacks `username` over `:port` (was a single wide "user @ port 22" line), uptime column stacks the % over the sparkline, and the date column uses a compact font. Table minimum width dropped from 1500px to 1100px.

---

## [1.8.14] - 2026-04-19

### Fixed
- **The actual root cause of "one fingerprint kicks me out".** Two cooperating bugs:
  1. **ssh2 sync-throw crashed the whole API server.** When a TCP connection to a device dropped before the SSH handshake completed (firewall reset, wrong port, device offline mid-probe), the ssh2 library threw the error *synchronously inside a `net.Socket` event handler*. That throw never reaches `conn.on("error", …)` — no amount of per-connection error handling can catch it. It landed on `process.uncaughtException`, which the entrypoint had wired to `process.exit(1)`. The whole node process died, the container restarted, and every in-flight HTTP request from the browser failed. The browser's error toast read "HTTP 401 Unauthorized" because the FE's retry hit the next bug below. Process-level handlers now log the error loudly and keep the server alive — one bad SSH session can no longer take down the API for every other concurrent operator.
  2. **The session table was being dropped on every container start.** The `session` table (owned by `connect-pg-simple`, not by our code) was not declared in the drizzle schema, so `drizzle-kit push --force` in the docker entrypoint saw it as a stranger and dropped it. `connect-pg-simple`'s `createTableIfMissing: true` then quietly recreated it empty. Result: every container restart (including the crash-restart from bug 1) wiped every active login. Your browser's cookie pointed at a session ID that no longer existed in the database, express-session generated a fresh empty session per request, and `requireAuth` rejected every call with 401 even though your cookie was perfectly valid. The `session` table is now declared in the schema with the exact shape `connect-pg-simple` expects, so the schema sync recognises it and leaves it alone.
- The combined effect of these two fixes: a single failed fingerprint no longer crashes the server, AND even when the server is restarted (by you, by an upgrade, or by anything else), your login survives.

---

## [1.8.13] - 2026-04-19

### Fixed
- Diagnostic logging for "one fingerprint kicks me out" — every 401 now logs session state (cookie sent, session loaded, userId present) and the session store reports DB query failures instead of swallowing them. Fingerprint endpoint now catches SSH-library exceptions and returns them as a normal failed-fingerprint response so the UI can no longer misread an unexpected throw as a session expiry.

---

## [1.8.12] - 2026-04-19

### Fixed
- **Operators were getting `HTTP 401 Unauthorized` toasts mid-action** when running many fingerprint requests (or any other long-running SSH endpoint) in quick succession, then had to log in again. Root cause was pg connection-pool starvation between the session store and the rest of the app:
  - `connect-pg-simple` was being initialised with `conString`, which makes it open its **own** internal `pg.Pool` with the default of 10 connections — completely separate from Drizzle's 10-connection pool.
  - Every authenticated `/api` request reads + touches the session (2 store ops). When 10+ long-running fingerprint requests are inflight at once, the session-store pool exhausts. Subsequent session reads hang and eventually fail silently; `express-session` treats a failed read as "no session", so `userId` is undefined, and `requireAuth` throws 401 even though the cookie is still perfectly valid.
- **Fixes:**
  - The express-session store now reuses the shared Drizzle pg pool (passed via `pool:` instead of `conString:`). Session ops and app queries compete for the same pool, so a single session store can no longer be starved by a separate internal pool.
  - The shared pool's max is bumped from the default 10 to **20**, with an explicit `connectionTimeoutMillis: 10_000` and `idleTimeoutMillis: 30_000`. Bursts of parallel SSH activity no longer exhaust the pool, and if they ever do the failure is loud (a thrown error in the logs) instead of silent (a phantom 401).

## [1.8.11] - 2026-04-19

### Fixed
- **Operators were being logged out mid-action even while actively using the app.** Two compounding causes:
  - The PostgreSQL-backed session store was gated on `isProd && DATABASE_URL`, so in development the API server fell through to express-session's default in-process `MemoryStore`. Every API server restart (version bump, backend code reload, `db:push`) destroyed every session in memory and kicked everyone out. Restarts happen routinely during normal development — sometimes several times an hour — which made the symptom feel random.
  - Even when the server wasn't restarting, the session cookie's `Max-Age` was set once at login and never refreshed. With `rolling` not enabled, the 7-day window was fixed at login time and didn't extend on activity, so a long-lived session would still expire on the dot regardless of how active the operator was.
- **Fixes:**
  - The PostgreSQL session store is now used whenever a `DATABASE_URL` is set, including in development. Sessions survive API server restarts. (If somehow there's no `DATABASE_URL`, the in-memory store is still used as a fallback and a warning is logged at startup.)
  - `rolling: true` is now set on the session config, so every authenticated request slides the 7-day cookie expiry forward. An operator who's actively using the app will never be logged out by timeout.

## [1.8.10] - 2026-04-19

### Added
- **Hardware model number** is now detected and displayed alongside vendor and OS version. The Devices table column has been renamed *Vendor / Model / OS* and shows three lines per device:
  - **MikroTik:** RouterOS board name (e.g. `RB4011iGS+`, `CCR2004-1G-12S+2XS`, `hAP ax³`) via `:put [/system resource get board-name]` and `board-name:` from `/system resource print`. The v7 probe now fetches version + board-name in a single SSH session via combined `:put` calls — no extra round-trip cost.
  - **Cisco:** Model from `show version` — tries the explicit `Model number :` line first, then falls back to the `cisco <MODEL>` line near the top of the output (covers `WS-C2960-...`, `ISR4321/K9`, `C9300-24P`, etc.).
  - **Linux:** DMI product name from `/sys/class/dmi/id/product_name`. Common whitebox-hardware placeholder strings (`To be filled by O.E.M.`, `System Product Name`, `Default string`) are filtered out so the column stays blank rather than showing garbage.
- New `model` column on the `routers` table. Existing rows have `model = NULL` until re-fingerprinted; click *Fingerprint* (or use *Fingerprint All*) to populate.
- **Devices page search** now matches against vendor, model, and OS version in addition to name and IP. Type "mikrotik", "RB4011", or "RouterOS 7" into the search box to filter the list.
- **Devices page sort** has three new options: *Vendor*, *Model*, and *OS*. Devices that haven't been fingerprinted yet (empty values) sort to the end in ascending order.

## [1.8.9] - 2026-04-19

### Fixed
- **Devices table not refreshing after fingerprint / re-pin / delete.** Three actions on the Devices page (`Fingerprint`, `Re-pin SSH host key`, and `Delete`) were calling `queryClient.invalidateQueries({ queryKey: ["/routers"] })` — but the actual cache key used by the device list query is `["/api/routers"]`. So the mutations succeeded server-side (vendor / OS were saved, host key cleared, row deleted) but the table never refetched, leaving the UI showing the stale row until the user manually reloaded the page. Most visible after a fingerprint succeeded: the Vendor / OS column kept showing "unknown". All three call sites now invalidate the correct key and the table updates immediately.

## [1.8.8] - 2026-04-19

### Fixed
- **MikroTik fingerprint returning `"no probe matched"`** on devices that otherwise respond normally to SSH. Two root causes were addressed:
  - RouterOS interactive shells emit ANSI/VT100 escape sequences (colour, cursor moves, terminal-type queries) that were embedding control bytes in the middle of the literal `version:` string the regex was looking for.
  - RouterOS v7 sometimes prints the version on a different line than v6 (or via a header like `RouterOS 7.13.5` rather than the `version: ...` column).
- The MikroTik probe now:
  - Appends the RouterOS `+cte` session-flag suffix to the username (`c`=no colour, `t`=no terminal-detect, `e`=no escape sequences) so the device sends clean output in the first place. Non-MikroTik devices reject this username with an auth error, which is the expected signal to fall through to the Cisco / Linux probes.
  - Strips ANSI/VT100 escape sequences before parsing, as a belt-and-braces measure.
  - Tries a terse `:put [/system resource get version]` command first, which on RouterOS v7 returns just the version string on its own line — much easier to parse and immune to MOTD/banner noise.
  - Accepts the alternative `RouterOS X.Y.Z` header format as well as the `version:` column.
- When no probe matches, the error message now includes the first 300 characters of what the device actually sent back (with ANSI codes stripped), so unsupported vendors or unexpected banners can be diagnosed from the UI without digging into server logs.

## [1.8.7] - 2026-04-19

### Fixed
- Credential profiles are now honoured by **every** SSH code path — fingerprint probes, ad-hoc batch jobs, scheduled jobs, and interactive jobs. Previously only the ad-hoc batch runner read the profile; the other three paths read the device's inline `sshUsername` / `sshPassword` columns directly, so any device managed via a credential profile would attempt to connect with whatever (often empty) inline values happened to be on the row, producing `authentication methods failed` errors with no obvious cause.
- A new shared `resolveEffectiveCreds(router)` helper centralises the resolution rules: profile takes precedence per field with the inline column as fallback, and the bastion is pulled from `profile.jumpHostId` → another profile's `jumpHost` / `jumpPort` fields. All four call sites now use it.
- Per-device enable/sudo password (auto-respond on mid-session prompts) is now applied in scheduled jobs, interactive jobs, and fingerprint probes — previously only ad-hoc batch runs picked it up from the profile.
- Bastion / jump host routing is now applied in scheduled jobs, interactive jobs, and fingerprint probes. Interactive jobs previously connected straight to the target IP regardless of the profile's `jumpHostId`. The new path uses the same `connectViaJumpHost` helper as ad-hoc runs.
- When a device has no resolvable SSH password at all (no inline value and no profile password), the error message is now explicit — *"No SSH password configured (check the credential profile or set an inline password)"* — instead of the generic *"All configured authentication methods failed"* that previously made misconfigured profiles look like network or credential problems.

## [1.8.6] - 2026-04-19

### Changed
- Folded the schedule calendar into the Scheduler page. The standalone "Calendar" sidebar entry and the `/scheduler/calendar` route have been removed; the Scheduler page now has a single **List ↔ Calendar** toggle button next to **New Schedule** that switches between the two views in place. The selected view is persisted in `localStorage` so the user lands on whichever view they were last using.

## [1.8.5] - 2026-04-19

### Fixed
- Continued login-loop fix for installations behind an HTTPS-terminating reverse proxy that does **not** forward the `X-Forwarded-Proto` header (some custom nginx configs, some Docker compose setups, plain-HTTP intranet deployments). The 1.8.4 trust-proxy default fixes the common case where the proxy *does* forward the header, but if it doesn't, `req.secure` is still false and `express-session` still drops the Secure cookie.
- New `COOKIE_SECURE` environment variable (`true` / `false`) overrides the auto-detection. Set `COOKIE_SECURE=false` if your reverse proxy strips proto headers, or if you're running on plain HTTP. Default behavior unchanged: secure in production, not in development.
- Added `proxy: true` to the `express-session` config so it correctly consults `X-Forwarded-Proto` when deciding whether to issue a Secure cookie (previously it relied solely on `req.secure`, which the Express trust-proxy setting populates — `proxy: true` belt-and-braces the same path).

## [1.8.4] - 2026-04-19

### Fixed
- Login appeared to succeed (HTTP 200 with the user object in the body) but the session cookie was never persisted in the browser, so the login dialog reappeared on the next request. The 1.8.2 default of `TRUST_PROXY_HOPS=0` in production meant that behind any HTTPS reverse proxy (Replit edge, nginx, Caddy, Traefik, Cloudflare, k8s ingress) Express saw `req.protocol === "http"` and `req.secure === false`. With `cookie.secure: true` (the production default), `express-session` then silently refused to emit the `Set-Cookie` header. The default is now `1` hop everywhere — the overwhelmingly common deployment topology. Operators who genuinely expose the container's port directly to the internet without any proxy must opt out with `TRUST_PROXY_HOPS=0` to avoid IP-spoofing of the rate limiter.

## [1.8.3] - 2026-04-19

### Fixed
- Docker container schema bootstrap. On upgrades from older releases (e.g. 1.4.x → 1.8.x), `drizzle-kit push` would hit an interactive rename-detection prompt for the new tables added in 1.5+/1.6+/1.7+ (`credential_profiles`, `device_reachability`, `saved_views`) — it offered to rename the existing `session` table (managed by `connect-pg-simple`, not in the Drizzle schema) into one of them. Even with `--force`, the prompt blocked container start, leaving those tables uncreated. The result was 500s on the credential profiles page and a flood of `relation "device_reachability" does not exist` errors from the background reachability loop.
- The defensive migration block in `docker-entrypoint.sh` now creates `credential_profiles`, `device_reachability`, and `saved_views` (and their indexes) explicitly with `CREATE TABLE IF NOT EXISTS`, so by the time `drizzle-kit push` runs there are no new tables to ask about. As a belt-and-braces measure the push step is also run with stdin closed, so any future interactive prompt fails fast instead of hanging.

## [1.8.2] - 2026-04-19

### Performance
- Per-request memoization of the current-user lookup in `lib/auth.ts`. Many routes called `getCurrentUser(req)` two or three times in the course of handling one request (auth check, then admin check, then ownership check); each call hit the database. The result is now cached on the `req` object via a Symbol-keyed property, so a single request issues at most one `SELECT` against the `users` table.
- CSRF middleware moved from `app.use((req,res,next) => req.path.startsWith('/api/'))` to `app.use('/api', ...)`. Static-asset traffic in production no longer runs the CSRF check at all, and the per-request `path.startsWith` test is gone.

### Fixed
- Express `trust proxy` is now configured via the new `TRUST_PROXY_HOPS` environment variable (default 1 in development, 0 in production). This eliminates the noisy `X-Forwarded-For` validation warning from `express-rate-limit` and ensures the login rate limiter sees real client IPs when behind a reverse proxy. The default is 0 in production so operators who expose the container directly without a proxy aren't silently exposed to IP-spoofing via forged `X-Forwarded-For` — they must opt in.
- Credential profile create/update now coerces empty-string values for the integer `jumpHostId` and `jumpPort` fields to NULL. The previous code passed them straight through, causing Postgres to fail with `invalid input syntax for type integer` and a 500 response when saving a profile with no jump host.

## [1.8.1] - 2026-04-19

### Security
- Closed MITM gaps in 1.8.0's host-key TOFU pinning: the verifier is now wired into the jump-host target connect path (`connectViaJumpHost` in `api-server/src/lib/ssh.ts`) and into all interactive SSH job sessions (`interactive-session.ts`), so every SSH connection — direct, bastion-routed, or interactive — is pinned to the device's recorded fingerprint.
- Host-key TOFU persistence now uses a compare-and-set update (`UPDATE ... WHERE id=? AND ssh_host_key_fingerprint IS NULL`) so concurrent first-use connections cannot race in and overwrite an already-pinned fingerprint. The verifier also pins locally for the lifetime of the in-flight connection.
- Removed dead/broken host-key code in the legacy `executeSSHCommand` wrapper that referenced an out-of-scope `hostKeyTrust` variable and would have thrown at runtime if called.

### Fixed
- Per-device terminal POST input now goes through the shared API client (`customFetch`), so 1.8.0's CSRF middleware no longer rejects typed input with a 403.
- CSRF middleware exemption corrected from the non-existent `/api/health` to the actual `/api/healthz` route.

## [1.8.0] - 2026-04-19

### Security
- **SSH host-key TOFU pinning.** The first successful SSH connection to each device records its host-key SHA256 fingerprint in `routers.ssh_host_key_fingerprint`. Every subsequent connection (interactive terminal, batch jobs, scheduled jobs, vendor-fingerprint probe, reachability checks via the SSH path) refuses to authenticate if the device presents a different key — defending against MITM attacks where an attacker on-path swaps the server. Admins can clear a pinned fingerprint from the device list (KeyRound icon) when a device legitimately rotates its key (factory reset, OS upgrade, etc.).
- **Per-device terminal access is now gated by an explicit per-user grant.** Admins always have terminal access. Operators must have the new `canTerminal` flag enabled in the user editor before they can open the per-device terminal — both the route (`GET /routers/:id/terminal` and `POST /routers/:id/terminal/input`) and the UI button enforce this. The terminal is a raw root shell with no per-command audit trail, so it is no longer granted to every operator by default.
- **CSRF protection via the `X-Requested-With` header pattern.** Every state-changing `/api` request (POST/PUT/PATCH/DELETE) must carry `X-Requested-With: XMLHttpRequest`. Browsers refuse to forge this header from a cross-site form submission without a CORS preflight, and our 1.7.2 CORS allow-list rejects unknown origins on preflight — so an attacker site can no longer fire authenticated state-changing requests at the API. The frontend `customFetch` wrapper sets this header automatically on every request. Health checks and the login bootstrap step are exempt.
- **Session is regenerated on successful login** (defence against session-fixation). Any session id an attacker may have pre-set in the victim's browser via XSS on a sister subdomain or network-level injection is discarded before `userId` is attached.

### Fixed
- Light-theme audit pass: replaced hardcoded `bg-black/*` and `bg-white/*` surfaces in users page header, log panels, and tooltips so the light theme renders cleanly throughout.
- Error toasts on schedule/job pages now surface the real backend error message instead of a generic "Failed" string.

### Schema
- `routers.ssh_host_key_fingerprint` (text, nullable) — TOFU host-key pin.
- `users.can_terminal` (boolean, NOT NULL DEFAULT false) — per-user terminal grant.
- Both columns added to `docker-entrypoint.sh` defensive migrations so 1.7.x → 1.8.0 in-place container upgrades succeed even if `drizzle-kit push` fails.

---

## [1.7.2] - 2026-04-19

### Fixed
- **CRITICAL: Empty device / job lists and "Fingerprint failed: column does not exist" after upgrading from 1.4.x to 1.7.x in Docker.** The container entrypoint was running `drizzle-kit push --force || echo "warning"`, which silently swallowed migration failures and let the container start serving requests against an outdated schema. Every query that touched `routers.enable_password`, `credential_profile_id`, `vendor`, `os_version`, `last_fingerprint_at`, `batch_jobs.timeout_seconds`/`retry_count`/`retry_backoff_seconds`, or `job_tasks.attempt_count` returned HTTP 500, which the frontend renders as empty lists. The entrypoint now applies all of those columns explicitly with idempotent `ADD COLUMN IF NOT EXISTS` statements **before** running drizzle-kit push, so a broken push can no longer leave the deployment unusable.
- **Polled job-detail payload trimmed.** `GET /api/jobs/:id` no longer ships the per-task `output` and `connectionLog` blobs by default (the detail page polls every 2s); they're fetched lazily via the new `GET /api/jobs/:jobId/tasks/:taskId` endpoint when the user expands a task. The original Excel import blob is also stripped from the job response — it's never needed by the client after creation.
- **Reachability poller bulk-upserts** every device probe in a single statement instead of one INSERT per device, restoring usable performance on installs with hundreds of devices.

### Security
- **`SESSION_SECRET` is now mandatory in production** (min 16 chars). The dev fallback secret could be used to forge sessions; the app now refuses to start without a real secret when `NODE_ENV=production`.
- **CORS allow-list in production.** `ALLOWED_ORIGINS` (comma-separated) replaces the previous wide-open `cors({ origin: true, credentials: true })`. Unknown cross-origin browser requests are now refused.
- **Login rate limiting.** `/api/auth/login` is capped at 10 attempts per IP per 15-minute window.
- **Session cookies marked Secure in production** (`Set-Cookie ... Secure`).
- **Request body limit** dropped from 10mb to 1mb on general routes.
- **Terminal input length capped at 4 KiB** on `POST /routers/:id/terminal/input` so a misbehaving client can't push unbounded input into a server-side SSH session.
- **`GET /api/users/:id` is now admin-only.** Operators could previously read any user record by ID.
- **`isNaN` guards on all `DELETE /:id` routes** (routers, groups, snippets, schedules, credentials, users) — malformed IDs now return 400 instead of attempting a delete with `NaN`.
- **bcrypt cost factor raised from 10 → 12 rounds** for new and rotated user passwords.
- **Minimum password length enforced** on the credential profile form (8 chars for SSH password, 4 chars for enable password) before submission.

### Performance
- **Scheduler one-time path now executes in parallel** (10-way bounded concurrency) via a shared `executeJobTasks` helper. Previously a one-time schedule against 50 devices would block the scheduler tick for minutes — every other due schedule queued behind it.
- **Scheduler bulk-fetches** every due schedule's template job in one query (was N+1) and bulk-loads each job's tasks in one query (was one SELECT per device inside the SSH loop).
- **Scheduler router SELECT tightened** to only the columns needed for SSH execution (id, name, ip, port, username, password, enable password) — drops description, vendor, OS, timestamps from the wire.

### Frontend
- **Destructive-action confirmation** before "Run now" on a job that targets 5 or more devices.
- **Per-device terminal input** now correctly prefixes the artifact base path (was hard-coded `/api/...`, broke on path-routed deployments).

### Upgrade notes
- Set `SESSION_SECRET` in your `.env` / Docker environment before deploying. Generate one with: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- Set `ALLOWED_ORIGINS=https://your-domain.example.com` (comma-separated for multiple origins) if you serve the UI from a different host than the API.

---

## [1.7.1] - 2026-04-19

### Fixed
- **Devices page slow to load in Docker / production** — the uptime sparkline rendered for every device row was firing its own `GET /routers/:id/uptime` request, so a Devices page with N devices triggered N parallel API calls (each hitting the database). The bulk endpoint `GET /routers/uptime` now returns the full daily series per device in a single round-trip, and the page consumes all sparklines from that one response. Restores pre-1.7.0 page-load speed.

---

## [1.7.0] - 2026-04-19

### Added
- **Per-job timeout** — every job has a configurable Timeout (seconds) that hard-limits each device's SSH session (1–3600s, default 30s). Surfaced as a badge on the job detail page.
- **Automatic retry on connection failure** — set Retries (0–10) and Retry back-off (seconds) on each job. Only network/connection-level errors are retried; auth failures and post-success command errors are never retried, so destructive scripts cannot fire twice. Each task on the job detail page shows a `Retried N×` badge when more than one attempt was used.
- **Device uptime tracking** — a background reachability poller runs every 5 minutes against every device's SSH port (TCP probe) and aggregates results per device per day in a new `device_reachability` table. The Devices page now has a 30-day uptime % column with a sparkline. New endpoints `GET /api/routers/uptime` (bulk current %) and `GET /api/routers/:id/uptime?days=N` (daily history).

- **Credential profiles** — define a named SSH credential (username, password, optional enable/sudo password, optional jump host) once on the new `/credentials` page and attach it to any device with a dropdown. Inline username/password on the device row remain as overrides. Profiles never expose secret values to the frontend; the API returns `hasPassword` / `hasEnablePassword` booleans instead.
- **Bastion / jump host** — credential profiles can reference another profile as a jump host. SSH (and the interactive session machinery) opens the jump connection first and `forwardOut`s to the target, so internal-only devices can be reached through a published gateway without VPN.
- **Per-device enable / sudo password** — a separate `enablePassword` field on profiles (and inline override on devices). When the device prompts for a `Password:` mid-session it is auto-supplied; loops are prevented by refusing to send the same value twice.
- **Vendor / OS auto-detection** — new `Fingerprint` action per device and `Fingerprint All` bulk action probe each device with vendor-specific commands (MikroTik `/system resource print`, Cisco `show version`, Linux `uname` / `os-release`) and persist `vendor` / `osVersion` / `lastFingerprintAt` on the router. Surfaced as a new column on the Devices page.
- **Dry-run / preview mode** — new `Preview` button on the job creation page resolves all targeted devices and applies tag substitution without executing anything. Shows the exact script that would run on each device side-by-side; any unresolved `{{TAG}}` is highlighted in red so missing data is obvious before you fire.
- **Schedule calendar view** — new `/scheduler/calendar` route shows a month grid with all scheduled runs (one-time / interval / daily / weekly / monthly recurrences expanded). Click a date to see every run that day with its job and schedule name.
- **Saved filters / views** — every list page can save its current search + sort + filter state under a name and recall it instantly. Wired on Devices page; component is reusable for Jobs and Scheduler. Views are scoped per user.
- **Job result export** — new `Export` menu on completed and failed jobs offers CSV (one row per device with status / duration / output), TXT (single concatenated report) and ZIP (one file per device output) downloads.
- **Dark / light theme toggle** — sidebar toggle persists the chosen theme to localStorage and applies via `:root.light` CSS variables. Defaults to dark.
- **Per-device terminal** — new `/routers/:id/terminal` route opens a server-side persistent SSH shell streamed over Server-Sent Events. Reuses the interactive-session machinery scoped to a single device. Reachable from the new terminal icon on every device row.

### Backend
- New `executeSSH()` wrapper in `lib/ssh.ts` consolidating timeout / retry / jump-host / enable-password options.
- New `lib/reachability-loop.ts` 5-minute poller with bounded concurrency and `ON CONFLICT` upserts.
- New tables: `credential_profiles`, `saved_views`. `routers` gained `vendor`, `osVersion`, `lastFingerprintAt`, `credentialProfileId`. `batch_jobs` schema gained `timeoutSeconds`, `retryCount`, `retryBackoffSeconds`. `job_tasks` gained `attemptCount`.
- New routes: credential profile CRUD, saved-view CRUD, fingerprint (single + bulk), dry-run, schedule calendar, job export (csv/txt/zip), per-device terminal SSE.

---

## [1.4.1] - 2026-04-19

### Added
- **Edit Schedule** — schedules can now be fully edited from the Scheduler page; change the job template, switch type (one-time / interval / daily / weekly / monthly), or adjust timing parameters and the next run is automatically recomputed

### Fixed
- **Orphan schedules on job delete** — deleting a job now also removes any schedules that reference it, so the Scheduler never shows entries pointing at a non-existent job. The job delete confirmation dialog warns you in advance how many schedules will be removed. The Scheduler page refreshes immediately after a job is deleted so cascaded schedules disappear without a manual reload.

---

## [1.4.0] - 2026-04-11

### Added
- **Styled confirmation dialogs**: all native `confirm()` popups replaced with themed AlertDialog — consistent dark-theme styling with destructive variant for delete actions
- **Loading skeleton placeholders**: all list pages (Dashboard, Devices, Groups, Jobs, Snippets, Scheduler, Users) show animated skeletons while data loads
- **Empty state illustrations**: contextual icons and messages when no data exists on every list page
- **Ctrl+Enter / Cmd+Enter shortcut**: send responses in interactive SSH job mode without clicking the button
- **Search debouncing**: 200ms debounce on all FilterSortBar search inputs to reduce re-renders during fast typing
- **Route-level code splitting**: React.lazy + Suspense for all page routes — smaller initial bundle, faster first load
- **React ErrorBoundary**: graceful fallback UI with retry button wrapping the entire app

### Improved
- **Selection highlight**: uses `bg-primary/10` for better contrast on dark backgrounds
- **Consistent page widths**: removed max-w constraint on scheduler page
- **refetchOnWindowFocus**: re-enabled for automatic data freshness when switching tabs

### Optimized
- **Concurrent SSH execution**: up to 10 parallel sessions (was sequential) — dramatically faster batch jobs on large device sets
- **Shared group resolution**: extracted `resolveRouterIds` BFS from both jobs route and scheduler into a single shared module
- **Dynamic ExcelJS import**: loaded via `import()` instead of static import — reduces initial page bundle size
- **Shared Excel helpers**: `buildExcelLookup` and `findExcelRow` consolidated into `resolve-routers` module

---

## [1.3.2] - 2025-04-11

### Added
- **Bulk device removal in Groups**: each device card now has a checkbox; a "Select All / Deselect All" toggle and a "Remove N" button appear in the Devices header — select multiple devices and remove them all with a single confirmation instead of one-by-one

---

## [1.3.1] - 2025-04-11

### Added
- **Live search in Add Members dialog**: search box now filters devices by name, IP address, and description; groups filter by name and description — list updates as you type
- **Live search in Move Group dialog**: search box to quickly find a target parent group by name or description
- **Live search in Job form target selection**: separate search boxes above the Devices and Device Groups lists, filtering by all fields as you type

### Security
- **Replaced xlsx (SheetJS) with exceljs**: eliminates 2 HIGH prototype pollution and 2 HIGH ReDoS vulnerabilities (CVE-reported, no fix from SheetJS)
- **Replaced bcrypt with bcryptjs** (pure JavaScript): eliminates moderate integer overflow / weak crypto algorithm vulnerability; also removes native compilation dependency (smaller Docker image)
- All 5 GitHub security advisories resolved — zero known vulnerabilities remaining

---

## [1.3.0] - 2025-04-11

### Added
- **Daily schedule type**: run a job every day at a specified time
- **Monthly schedule type**: supports two modes — specific day of month (e.g. on the 14th) or Nth weekday of month (e.g. 2nd Tuesday)
- **Recurring schedule category**: schedule creation now groups Interval, Daily, Weekly, and Monthly under a single "Recurring" button for a cleaner UI
- **Group counts in tree**: the left pane of the Groups page shows sub-group and device counts next to each group name (folder + number, server + number)

### Improved
- **Script builder insert bars**: horizontal insert lines and the + button are now clearly visible without hovering — increased line contrast and persistent button opacity with a subtle border
- **Text selection color**: selected text throughout the app now uses white text on a teal background instead of the previous dark-on-dark combination that made selections unreadable

---

## [1.2.2] - 2025-04-11

### Fixed
- **Sub-group detail pane**: selecting a second-level (or deeper) group now correctly shows its sub-groups in the right pane — the GET endpoint now finds children from both `parentId` and the `group_subgroups` join table (union), so even if one source is out of sync the children still appear
- **Stale right pane after operations**: move, unlink, and drag-and-drop operations now invalidate the caches of all affected groups (old parent, new parent, selected group), so the right pane updates immediately without a page refresh

---

## [1.2.1] - 2025-04-11

### Improved
- **Unlink moves one level up**: unlinking a sub-group now moves it to its grandparent instead of jumping to root level; if the parent is already at root, the child moves to root
- **Unlink tooltips**: hovering the unlink button on a sub-group shows the destination (e.g. *"Detach from this group — moves up to ParentName"* or *"…moves to root level"*); device unlink shows *"Remove device from this group"*

### Fixed
- **Circular reference protection on Add Member**: adding an ancestor group as a sub-group is now blocked with a clear error (BFS descendant walk, same as the Move endpoint)
- **Add Member dual-table sync**: adding a sub-group member now correctly sets `parentId` on the child group in addition to inserting the `group_subgroups` row
- **Unlink membership validation**: the unlink endpoint now verifies the sub-group is actually a child of the specified group before proceeding

---

## [1.2.0] - 2025-04-11

### Added
- **Resizable panel divider**: the border between the directory tree and group detail panels is now draggable to resize both panels; position is saved per user between sessions via localStorage
- **Right-pane drag-and-drop**: sub-groups and devices in the detail pane now have drag handles — drag them onto any group in the left tree to reparent (sub-groups) or add membership (devices), or drop sub-groups on the root zone to make them top-level
- Clicking a sub-group in the detail pane navigates to that group; clicking a device navigates to the Devices page

### Fixed
- **Unlink bug**: removing a sub-group member via the unlink button now correctly updates the left tree hierarchy (previously only the `group_subgroups` join table was updated, leaving the `parentId` column stale so the tree didn't reflect the change)

---

## [1.1.0] - 2025-04-10

### Added
- **Move Group feature**: relocate any group (with its subgroups and devices) to a different parent or to root level via a dedicated Move dialog with parent picker
- **Drag-and-drop group rearrangement**: grab the 6-dot handle on any group row and drop it onto another group to reparent, or onto the "Drop here to move to root level" zone; visual feedback highlights valid drop targets with a primary-color ring
- **Circular reference protection**: backend prevents moving a group under itself or any of its descendants (BFS descendant walk)
- Move button added to group detail panel (between Edit and Add buttons)
- Move dialog shows all valid target parents, filtering out the group itself and its descendants
- Separated group selection from expand/collapse — clicking a group name only selects it, the chevron arrow handles expand/contract

---

## [1.0.2] - 2025-04-10

### Added
- Version number displayed on login screen and sidebar, with clickable changelog dialog showing release history
- Changelog file (`CHANGELOG.md`) and versioning schema (SemVer with `-b` pre-release tags)
- Renamed all "Router" references to "Device" across the UI to reflect support for any SSH-enabled device

### Improved
- Added inline comments across all backend source files (routes, libraries, DB schemas, entry points) for improved readability and maintainability
- Updated skill file with database optimization patterns, query best practices, and input validation guidelines
- Updated `replit.md` with code style documentation

### Optimized
- **Batched group resolution**: `resolveRouterIds()` now uses iterative BFS with `inArray()` at each depth level instead of recursive N+1 queries — processes all groups at a given depth in 2 parallel queries (router links + subgroup links). Applied in both `jobs.ts` and `scheduler.ts`
- **Pre-passed task IDs**: `runJobInBackground()` receives pre-inserted task IDs from `.returning()`, avoiding one SELECT per device
- **Reduced cancellation checks**: Job cancellation status is now checked every 5th device instead of every iteration (80% fewer DB queries)
- **Consolidated UPDATEs**: Combined "set status to running" + "set resolvedScript" into a single UPDATE per task
- **Parallelized group detail queries**: `GET /groups/:id` runs router links and subgroup links in parallel with `Promise.all()`
- **SQL-level tag filtering**: Snippet tag filtering uses PostgreSQL's native `@>` array containment operator instead of client-side filtering
- **Column-selective queries**: Device list endpoint selects only 7 needed columns instead of `SELECT *` (avoids fetching SSH passwords)
- **New database indexes**: GIN index on `snippets.tags` for fast array containment queries; composite index on `job_tasks(job_id, router_id)` for frequent lookups

### Fixed
- **Critical bug**: `DELETE /groups/:id/members` was deleting ALL members from the group instead of just the specified one — now correctly filters by both `groupId` and `memberId`

### Security
- Reduced dependency vulnerabilities from 16 to 0 (replaced xlsx with exceljs in v1.3.1)
- Updated `drizzle-orm` 0.45.1 → 0.45.2 (HIGH: data exposure)
- Updated `vite` 7.3.1 → 7.3.2 (3 HIGH: server file access)
- Updated `picomatch` 2.3.1/4.0.3 → 2.3.2/4.0.4 (HIGH: ReDoS)
- Updated `path-to-regexp` 8.3.0 → 8.4.0 (HIGH: ReDoS)
- Updated `lodash` 4.17.23 → 4.18.0 (HIGH: prototype pollution)
- Updated `brace-expansion` 2.0.2 → 2.0.3 (moderate)
- Updated `yaml` 2.8.2 → 2.8.3 (moderate)
- Added `isNaN` checks on parsed route params
- Added integer validation on `taskIds` arrays
- Added input length limit (4096 chars) on SSH respond endpoint
- Added array size limit (500 IDs) and type validation on reachability checks
- Added import limit (10,000 devices per batch)

---

## [1.0.1] - 2025-03-15

### Added
- README deployment documentation: Docker Compose method (with pre-built Docker Hub image) and manual Docker method (container-by-container) with step-by-step guides
- Upgrading instructions with data safety explanation

---

## [1.0.0] - 2025-03-01

### Added
- Multi-user authentication with admin and operator roles
- Device management with CRUD operations and bulk import from CSV/Excel (.xlsx)
- Hierarchical device groups with nested subgroup support
- Modular code snippet library with tag-based categorization
- Batch SSH job execution across multiple devices
- Per-device variable injection via Excel/CSV with `{{TAG}}` syntax
- Interactive SSH mode with SSE live streaming and prompt detection
- Auto-confirm mode for unattended y/n prompt handling
- Control character injection in scripts (`<<CTRL+C>>`, `<<TAB>>`, etc.)
- Detailed SSH connection logging with timestamped events
- Real-time device reachability checks (TCP port probing)
- Job scheduler with one-time, interval, and weekly recurrence patterns
- Job rerun and cancellation support
- Drag-to-reorder interface elements
- Docker deployment with multi-stage build and auto-migration entrypoint
- Docker Hub image: `kourtzis/ssh-commander`
