export const APP_VERSION = "3.18.0";
export const APP_VERSION_DATE = "2027-01-02";


export interface ChangelogSection {
  title: string;
  items: string[];
}

export interface ChangelogEntry {
  version: string;
  date: string;
  sections: ChangelogSection[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "3.18.0",
    date: "2027-01-02",
    sections: [
      {
        title: "Know whether a backup or upgrade started",
        items: [
          "If no confirmation comes back after you start a backup in Backups History or a firmware upgrade, the page says so, names the targets and says where to check. It never sends the request again by itself.",
          "A refused request says why and keeps your targets. A double click sends only one request.",
        ],
      },
      {
        title: "Run Backup names devices that already have one",
        items: [
          "Before you start, Run Backup shows which chosen devices already have a backup waiting or running, also when they come from a group. You can still start.",
        ],
      },
      {
        title: "Device checks are judged the same way everywhere",
        items: [
          "Topology now shows a device as stale after 15 minutes without a check, like the dashboard, Outages and the device page. Before, it took up to an hour.",
          "A wrong clock on your computer no longer shows or hides the warnings about late checks on the dashboard, Outages and the device page.",
        ],
      },
    ],
  },
  {
    version: "3.17.1",
    date: "2027-01-01",
    sections: [
      {
        title: "Security updates",
        items: [
          "The packages that the app is built on are updated to versions without known security problems. Your settings and alert channels stay the same.",
        ],
      },
    ],
  },
  {
    version: "3.17.0",
    date: "2027-01-01",
    sections: [
      {
        title: "The longest-standing problems come first",
        items: [
          "Needs Attention on the dashboard now lists the longest-overdue backups, the longest outages and the oldest configuration differences first, across every page.",
          "Each outage and configuration difference shows when it started. If no start was recorded, the page says so instead of guessing.",
        ],
      },
      {
        title: "Know when device checks are late",
        items: [
          "The dashboard and its Outages page now say when device checks are late or have stopped, or when no check was ever recorded.",
          "An offline device that was not checked in the last 15 minutes is marked, because it may be back online.",
        ],
      },
      {
        title: "See backups that are already waiting",
        items: [
          "Backups Coverage shows which devices have a backup waiting or running, and points them out before you start another one.",
        ],
      },
      {
        title: "Clearer configuration drift",
        items: [
          "Devices that were deleted or left the baseline's group no longer stay in the dashboard's Configuration drift or the alert inbox. Their saved results are kept.",
          "The Configuration Drift page shows when each difference was first found.",
        ],
      },
    ],
  },
  {
    version: "3.16.0",
    date: "2026-12-31",
    sections: [
      {
        title: "Back up devices straight from Coverage",
        items: [
          "Select devices in Backups Coverage and choose Back up. The page names them and asks first. Nothing starts until you confirm.",
          "The page says when backups were started, not that they worked. If no confirmation comes back, it says so and never sends the request again by itself.",
        ],
      },
      {
        title: "The worst backup problems come first",
        items: [
          "Overdue now lists the device with the oldest successful backup first. Failed on 2+ days lists the devices with the most affected days first.",
        ],
      },
      {
        title: "Searches that cover everything",
        items: [
          "The search box in Backups History now finds backups by device name, address or record number on every page, including for removed devices.",
          "Search in Runbooks & changes History now covers every change you can see, not just the 30 on screen.",
        ],
      },
      {
        title: "Check firmware records",
        items: [
          "Firmware inventory can show only models with more than one recorded version.",
          "It can also show devices last observed longer ago than a limit you choose, or never. An old date means the record needs checking, not that the firmware is out of date.",
        ],
      },
      {
        title: "Find saved work that needs attention",
        items: [
          "Administrators can check for saved jobs, schedules and templates that point to removed devices. The check changes nothing.",
          "Before you edit or retire a job template, you can see which of your runbooks are tied to it.",
        ],
      },
      {
        title: "Easier forms and tables",
        items: [
          "Device import offers blank XLSX and CSV templates with every supported column.",
          "The sign-in fields keep their labels while you type, and table headings are readable in the light theme.",
        ],
      },
    ],
  },
  {
    version: "3.15.1",
    date: "2026-12-31",
    sections: [
      {
        title: "A warning before unsaved schedule changes are lost",
        items: [
          "Leaving a new or edited schedule with unsaved changes now asks first, including right after Save & Schedule. Stay keeps your choices, and Discard saves and runs nothing.",
          "Editing a schedule again straight after saving it shows the saved settings. Before, the form could show the earlier ones, and saving it would have put them back.",
        ],
      },
    ],
  },
  {
    version: "3.15.0",
    date: "2026-12-31",
    sections: [
      {
        title: "Menu sections that follow your account",
        items: [
          "Sections you open or close in the menu stay that way in every browser you sign in to. Other accounts on a shared browser keep their own.",
          "The section holding the current page opens by itself without changing your choice. Reset menu sections returns to the usual layout.",
        ],
      },
    ],
  },
  {
    version: "3.14.1",
    date: "2026-12-31",
    sections: [
      {
        title: "Return to the setup checklist",
        items: [
          "Pages opened from the setup checklist have a Back to setup link. It returns to Dashboard, checks your progress again and moves the keyboard to the checklist.",
        ],
      },
    ],
  },
  {
    version: "3.14.0",
    date: "2026-12-31",
    sections: [
      {
        title: "A first-use guide for operators",
        items: [
          "Operators can choose What can I do here? on Dashboard or My fleet to see the pages they can open and what each one is for.",
          "If no devices are assigned to you, the guide opens by itself and explains how to ask an administrator for access.",
        ],
      },
    ],
  },
  {
    version: "3.13.0",
    date: "2026-12-31",
    sections: [
      {
        title: "Spot repeated backup failures",
        items: [
          "Backups Coverage can now show devices whose backups failed on 2 or more of the last 7 days.",
          "Each affected device shows its failed attempts and days. The counts cover saved attempts only.",
        ],
      },
    ],
  },
  {
    version: "3.12.0",
    date: "2026-12-31",
    sections: [
      {
        title: "Browse all of your backup history",
        items: [
          "Backups History now lists every saved version and attempt, 50 per page. Filters stay while you change pages.",
          "Closing a version, or using your browser's Back button, returns you to the same results.",
        ],
      },
      {
        title: "Safer comparison and deletion",
        items: [
          "Compare two versions from different pages. The comparison always runs from the older version to the newer one.",
          "The delete question now names the device, time and record.",
        ],
      },
    ],
  },
  {
    version: "3.11.0",
    date: "2026-12-30",
    sections: [
      {
        title: "Go to a time in the Scheduler calendar",
        items: [
          "On a busy day, enter a time to open the page with the first run at or after it. The run is highlighted for you.",
          "The calendar tells you when no run is left, or when a clock change repeats or skips that time.",
        ],
      },
    ],
  },
  {
    version: "3.10.0",
    date: "2026-12-30",
    sections: [
      {
        title: "Find a job in the Scheduler calendar",
        items: [
          "Search a whole month of upcoming runs by part of a schedule or job name. Day counts, totals and pages follow your search.",
          "Your search stays when you choose another day or month. Clear search shows everything again.",
        ],
      },
    ],
  },
  {
    version: "3.9.7",
    date: "2026-12-30",
    sections: [
      {
        title: "Keep your place in My next actions",
        items: [
          "After opening an action from Dashboard or My fleet, your browser's Back button returns to the same page of actions.",
          "Keyboard focus returns to the action you opened, or to the nearest one left if it is finished.",
        ],
      },
    ],
  },
  {
    version: "3.9.6",
    date: "2026-12-30",
    sections: [
      {
        title: "Return to your place in the change calendar",
        items: [
          "After opening a record from the change calendar, Back to calendar or your browser's Back button restores the month, day, search and page.",
          "Results are loaded again on every return, and your search never appears in the address.",
        ],
      },
    ],
  },
  {
    version: "3.9.5",
    date: "2026-12-30",
    sections: [
      {
        title: "Decisions in progress stay locked",
        items: [
          "A decision still being sent keeps its request locked when you close it, switch tabs or visit another page. Other requests stay usable.",
          "If the server refuses a decision after you closed the request, the inbox now tells you it was not saved.",
        ],
      },
    ],
  },
  {
    version: "3.9.4",
    date: "2026-12-30",
    sections: [
      {
        title: "Know what happened to a decision",
        items: [
          "If the connection drops while you approve, reject, withdraw or release a change, the inbox says the outcome is unknown and locks that request.",
          "Check status shows the request's current state without sending your decision again.",
        ],
      },
    ],
  },
  {
    version: "3.9.3",
    date: "2026-12-30",
    sections: [
      {
        title: "Clear answer for unavailable approval links",
        items: [
          "A link to an approval request that is not in your inbox now says so and offers a page you can use instead. The notice never reveals whether the request exists.",
        ],
      },
    ],
  },
  {
    version: "3.9.2",
    date: "2026-12-30",
    sections: [
      {
        title: "Topology keeps your place",
        items: [
          "Open a device from Topology and go Back to find the same search, filters and view, with that device focused if it is still visible.",
          "Opening Topology from another page starts with clean filters. An active filter now stays visible in its menu even when no device matches.",
        ],
      },
    ],
  },
  {
    version: "3.9.1",
    date: "2026-12-30",
    sections: [
      {
        title: "Page search understands more words",
        items: [
          "Find Devices by typing routers, Scheduler by typing schedules, or Snippets by typing scripts. Each page appears once, under its usual name, and only if you can open it.",
        ],
      },
    ],
  },
  {
    version: "3.9.0",
    date: "2026-12-30",
    sections: [
      {
        title: "Search pages from the sidebar",
        items: [
          "Search pages at the top of the menu opens the page switcher, with the keyboard shortcut for your computer beside it.",
          "On phones, the menu closes before the search opens. Closing the search returns you to the button that opened it.",
        ],
      },
    ],
  },
  {
    version: "3.8.0",
    date: "2026-12-30",
    sections: [
      {
        title: "Review group deletion",
        items: [
          "Before deleting one or more groups, administrators see what is removed, what stops resolving, what may cover different devices and what is kept. Devices and unselected child groups are never deleted.",
          "Shared records count once across a bulk selection. If a group or a related record changes after the review, nothing is deleted and each group shows its outcome.",
        ],
      },
    ],
  },
  {
    version: "3.7.1",
    date: "2026-12-29",
    sections: [
      {
        title: "Developer credit",
        items: [
          "The credit now reads Developed by beside the full ITSF International logo on the sign-in and verification screens and in the sidebar. The logo follows your light or dark theme.",
        ],
      },
      {
        title: "Earlier changes missing from these notes",
        items: [
          "3.2.0: Added the ITSF International credit to the sign-in and verification screens and the sidebar.",
          "3.1.3: Approval inspection now distinguishes an expired sign-in, missing access, a changed proposal and a temporary failure. Retry inspection repeats the check without submitting a decision.",
          "3.1.0: Keyboard focus moves to each new runbook step and returns to the original control after a confirmation closes. Long device and site names wrap or scroll in Topology and change previews.",
        ],
      },
    ],
  },
  {
    version: "3.7.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Configuration baseline revision history",
        items: [
          "In Maintenance → Configuration Drift, administrators can preview changes, give a reason and save a revision. Stale edits cannot overwrite a newer revision.",
          "Compare changed sections, groups and ignore rules without exposing settings. Review the last results for each revision, including retired baselines. Older results show Revision unknown until checked again.",
          "View Diff shows recognized RouterOS sections, commands and setting names with values masked. Unchanged drift keeps its acknowledgement or snooze across the upgrade.",
        ],
      },
      {
        title: "Compliance exception deadlines",
        items: [
          "Administrators can open Approvals & compliance → Exceptions to see upcoming and expired exceptions. Filter by policy and UTC or local dates, with a warning for the next seven days.",
          "Review the exact active revision and see the latest check separately. The list rechecks deadlines on return and at expiry. No automatic extensions or changes to historical checks.",
        ],
      },
      {
        title: "Filtered audit log export",
        items: [
          "Administrators can preview a UTC window in Audit Log, then download up to 5,000 matching events across all pages. Change the filters to narrow larger selections.",
          "The spreadsheet-safe CSV contains actor and event metadata, not IP addresses, resource names or details. Downloads recheck access and record an audit.export event.",
        ],
      },
      {
        title: "Scheduled Windows database backups",
        items: [
          "Use BackupSchedule from the original Windows source checkout to preview, test and explicitly enable a daily PostgreSQL backup. Status shows the last result and latest completed file. Disable keeps all backups.",
          "The task requires a signed-in account and a healthy local database. It checks private storage, free space, archive readability and the copied file before publishing a dump. Keep the matching .env separately.",
        ],
      },
    ],
  },
  {
    version: "3.6.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Redacted shift handover",
        items: [
          "Administrators can preview up to 48 hours in Operations → Shift handover. Check current blockers and open changes separately from schedule outcomes and delivery failures during the shift.",
          "Open authorized records in a new tab. Print or download a timestamped text summary with incomplete-data warnings and no device addresses, credentials, commands, messages or notes.",
        ],
      },
      {
        title: "Runbook version comparison",
        items: [
          "Use Compare versions in the runbook Library to see changes in inputs, template references, ordered steps, rollout settings, checks and failure rules. Clear Changes only to see all comparable fields.",
          "Missing template copies are labeled. The comparison excludes scripts, validation text and input values. Open preview separately for the To version. Approval and release still apply.",
        ],
      },
      {
        title: "Scheduled job history",
        items: [
          "Choose History in Scheduler’s List or Calendar. Compare planned times, scheduler checks and first task starts. Filter by planned dates or outcome and open permitted jobs and approvals.",
          "See why the scheduler skipped a job, passed over a start during a late check, or requested approval. History never replays work.",
          "Owners and administrators see up to 500 records per schedule. Earlier periods without evidence are unavailable, not counted as missed.",
        ],
      },
      {
        title: "Queue bottlenecks",
        items: [
          "In Administration → Operations → Queue, see how many items are waiting for each reason, the oldest wait and which device or group is at capacity.",
          "Select a reason to filter all pages and see what to check next. Clear reason or choose a state to return. Stale or missing evidence is labeled.",
          "Refreshing this view does not start work, change limits or clear interruptions. No current blocker is not a prediction of when work will start.",
        ],
      },
    ],
  },
  {
    version: "3.5.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Personal alert snoozes",
        items: [
          "In Alerts → Inbox, snooze an eligible item for 15 minutes, 1 hour, 4 hours or 24 hours. Open Snoozed for local return times or choose Bring back. Retry a failed save without losing the item.",
          "Snoozing temporarily removes the item from your active list and unread count without acknowledging it or changing delivery. Only still-relevant items return. New incidents, prompts, active upgrades, approvals and compliance findings stay visible.",
          "Repeat deliveries keep the group's read and acknowledgement state. An unchanged drift check preserves your snooze; a changed or recurring difference appears immediately.",
        ],
      },
      {
        title: "Unsaved batch job warning",
        items: [
          "When leaving a modified job, going Back or signing out, choose Stay to keep editing or Discard to leave without saving or running the job.",
          "A preview or failed save keeps your edits protected. A successful submission continues without prompting. Plan rollout transfers settings in memory, not browser history.",
          "Reloads and tab closes use the browser’s warning where supported. Drafts are not autosaved.",
        ],
      },
      {
        title: "Personal sidebar shortcuts",
        items: [
          "Choose Pin pages in the sidebar or phone menu to move up to five permitted pages to the top. Select Edit to reorder or unpin them, then Save pins.",
          "Your choices follow your account. Pages you lose access to disappear. Fixed links, alert and job counts and the keyboard page switcher stay available.",
          "Choose Restore defaults, then Save pins to return pages to their usual sections. A failed save leaves your previous menu intact.",
        ],
      },
      {
        title: "First setup checklist",
        items: [
          "Administrators can follow Dashboard links to protect their account, add a device, organize a group and confirm a successful configuration backup.",
          "Return to Dashboard or refresh status to check saved evidence. Unknown results are not counted as unfinished steps. The checklist never contacts devices.",
          "Hide or reopen the checklist for your account. Established fleets start with the checklist collapsed.",
        ],
      },
    ],
  },
  {
    version: "3.4.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Device access review",
        items: [
          "Administrators can open a device and choose Review access. Search by username to see effective permissions, administrator or legacy access, direct and inherited grants, and additional restrictions.",
          "Refresh access to see current membership and revocations. Access editor opens the existing operator dialog without saving. The review is read-only and requires an administrator browser session.",
        ],
      },
      {
        title: "Recorded firmware inventory",
        items: [
          "Fleet → Firmware inventory groups permitted devices by recorded vendor, model and version. Filter by group to find mixed versions and unknown values without contacting devices.",
          "Open a count to see its matching devices and available observation dates. Browse 25 rows at a time and return to the same breakdown page. A changed selection requires a fresh count.",
          "This view uses saved observations. It does not check for updates or assess vendor support.",
        ],
      },
      {
        title: "Configuration backup coverage",
        items: [
          "Open Backups → Coverage to compare nested and Smart Groups with ungrouped devices. Fleet totals count each device once.",
          "An unchanged capture counts as current for 24 hours. A later failure is shown separately from the last success.",
          "Filter by group and status, browse 25 devices per page and open retained records without launching work. Only whole-fleet readers can see coverage. Incomplete reads hide totals.",
        ],
      },
      {
        title: "Review spreadsheet imports before saving",
        items: [
          "In Devices → Import, choose UTF-8 CSV or the first sheet of XLSX. Use up to 2 MiB, 10,000 data rows and 64 columns. Split files exceeding 1 MiB of request data.",
          "Filter by new, invalid, repeated, in inventory or conflicting name. Check original row numbers and select only new devices. The same host on a different SSH port needs its own name.",
          "Passwords stay out of the preview. Confirmation rechecks inventory and skips conflicts without overwriting existing devices. Correct the file and compare again to import missed rows.",
        ],
      },
    ],
  },
  {
    version: "3.3.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Alert delivery history",
        items: [
          "Follow the source ID to distinguish events for different devices, jobs, upgrades, baselines or changes.",
          "See which alerts were sent, partially sent, failed, suppressed or had no enabled destination. Provider acceptance does not guarantee receipt.",
          "Administrators can filter History by result and channel type. Expand a count to see channel IDs and outcomes at send time, without message bodies or provider errors.",
          "Earlier records are labeled Legacy aggregate. Runbook notices are Inbox only. Channel and rule settings now require administrator access.",
        ],
      },
      {
        title: "Recurring Scheduler calendar",
        items: [
          "See all upcoming runs through the end of the month, even for five-minute schedules. Select a date to browse 30 starts at a time.",
          "Dates follow your local time zone. Check the time offset and each maintenance window before planning work. An unavailable calendar now offers Retry.",
          "Calendar API clients now receive monthly counts and an optional page of starts instead of a single array.",
        ],
      },
      {
        title: "Review device deletion",
        items: [
          "Administrators can preview up to 50 devices before deleting. See what will be removed, what stays in history and which saved job or schedule targets need attention.",
          "A missing, busy or reserved device stops the entire deletion. Changes to settings or targets require a new review; routine monitoring readings alone do not. Results are shown per device.",
          "API clients must supply the reviewed revision, including for single-device deletion.",
        ],
      },
      {
        title: "Windows update readiness",
        items: [
          "Run Preflight before Update to check your local installation, service health, backup evidence, estimated free space needs and active operations without changing anything.",
          "Preflight distinguishes blockers from unknown evidence. A different running version is expected before an upgrade. Use Check afterward to verify the installed version.",
        ],
      },
    ],
  },
  {
    version: "3.2.1",
    date: "2026-12-29",
    sections: [
      {
        title: "Windows Docker target protection",
        items: [
          "Windows setup, updates, backups, restores and checks stop before contacting a remote or uncertain Docker target.",
          "Select the local Docker Desktop context yourself. The helper keeps all commands on that endpoint without changing your saved selection.",
        ],
      },
      {
        title: "Windows restore recovery",
        items: [
          "Restore verifies the active database before restarting. If rollback fails or the database cannot be confirmed, the app stays stopped and Restore reports the database names to check.",
        ],
      },
    ],
  },
  {
    version: "3.2.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Windows Docker Desktop startup",
        items: [
          "Install, Update and Check show elapsed time for each stage, for example: [Database health +10s] Still waiting...",
          "Read-only Check distinguishes Docker, database, port, HTTP and image version problems without printing private settings or logs. If app health times out, leave migrations running and retry Check.",
        ],
      },
      {
        title: "My next actions",
        items: [
          "Dashboard and My fleet show requests for your review, your approvals to check for release, and your held or paused changes.",
          "Browse five actions per page, nearest deadline first. Links open the approval or change record without starting work.",
        ],
      },
      {
        title: "Complete change calendar",
        items: [
          "Calendar counts every visible request starting on each local date, even when History has more than 30 records.",
          "Search by title or change number, select a day and browse starts in order without losing your History page.",
          "View on calendar opens the local day and page containing the linked request and highlights it.",
        ],
      },
    ],
  },
  {
    version: "3.1.3",
    date: "2026-12-29",
    sections: [
      {
        title: "Approval deadlines in the inbox",
        items: [
          "At the displayed deadline, the inbox disables decisions, closes any open release confirmation and checks the request with the server. It sends no decision.",
          "The inbox distinguishes a local deadline from a server-confirmed expiry. If a tab was in the background, the inbox checks deadlines again when you return.",
        ],
      },
    ],
  },
  {
    version: "3.1.2",
    date: "2026-12-29",
    sections: [
      {
        title: "Prevent duplicate approval and release requests",
        items: [
          "Rapid clicks and repeated Enter presses now send a single decision while the inbox waits for a reply. A pending message appears and the other decision buttons stay disabled.",
          "Simulated slow-response checks verify the number of requests and the final change record for both roles. Approval alone never starts a change.",
        ],
      },
    ],
  },
  {
    version: "3.1.1",
    date: "2026-12-29",
    sections: [
      {
        title: "Approval and release during a proposal recheck",
        items: [
          "Approval and release now wait for a fresh inspection when a proposal is reopened. Cached details stay hidden while the check runs. Rejection and withdrawal remain available.",
          "If a recheck starts while the release confirmation is open, the start button waits. A valid result enables it again without starting anything. A mismatch closes the dialog.",
        ],
      },
    ],
  },
  {
    version: "3.1.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Maintenance window overlap warnings",
        items: [
          "Preview a proposed start against scheduled runbooks you can see. Check shared devices and local times, then open a matching record or its calendar day in a new tab. Templates without a window use a one-hour estimate.",
          "Selecting a different start requires a new preview. Submission rechecks the calendar, Smart Group membership and permissions. A warning does not reserve a device or prevent an acknowledged request.",
          "Administrators can pause and cancel another operator’s running change. Cancelling closes waiting prompts and releases their queue slots. Resume and Continue remain requester actions.",
          "Configuration runbooks now accept only supported MikroTik RouterOS settings. Removed the Cisco hostname step because it could not run in the available device mode. Standalone jobs and inventory are unchanged.",
          "Added simulated checks for a proposal that changes after inspection. A reviewer can reject but not approve it; the requester can withdraw but not release it.",
        ],
      },
    ],
  },
  {
    version: "3.0.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Runbooks and fleet changes",
        items: [
          "Create and version runbooks from supported configuration templates. Bind typed inputs to inventory, check health and compliance, and preview device differences and staged batches before starting or scheduling.",
          "Every runbook requires independent approval and requester release. Track gates, backups, verification, pauses, cancellation and inbox notifications in one change record.",
          "Search managed devices by site in Topology. Use the map or keyboard-accessible list to inspect documented links and affected devices. No links are inferred.",
          "Compare named snapshots, add notes, export a redacted report and preview a separately approved recovery. No automatic rollback.",
          "A failed or interrupted backup now stops the rollout even when a concurrent backup finishes later. Shutdown stops queue admissions immediately. Production cookie examples use secure cookies; the source build keeps its separate HTTP setting.",
        ],
      },
    ],
  },
  {
    version: "2.5.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Restart-safe fleet operations",
        items: [
          "Jobs, schedules, firmware and backups now use a PostgreSQL queue. Completed devices stay complete across restarts. Interrupted changes and lost prompts require verification, not automatic replay.",
          "Administration → Operations shows live health, paged work history and a sanitized support download. Pause new work, set global and overlapping group limits, and resolve interrupted devices. Standalone terminals share the same device reservations.",
          "Preview and confirm optional output archival, restoration and deletion. Review, retry, rollout and failure evidence is excluded. No output is archived or deleted by default.",
          "Added PowerShell setup, updates, backups and isolated restore checks for Docker Desktop. PostgreSQL stays private. Docker automation checks versioned builds before publishing.",
          "Fixed encoded admin disconnects, removed devices repeatedly triggering compliance scans or appearing in alerts, and protected schedules silently retrying invalid submissions. Recurring schedules skip overlaps, scheduled prompts time out after 30 minutes, and terminal reconnects release the prior session.",
        ],
      },
    ],
  },
  {
    version: "2.4.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Permissions, approvals and compliance",
        items: [
          "Assign device and group permissions from Users → Access. Preview effective rights before saving or revoking access. New operators start without fleet grants; existing accounts keep their current role access until deliberately scoped.",
          "Require a different authorized reviewer for scripts or firmware. Review exact targets, commands, risk, expiry and maintenance windows. A separate release step checks access, schedules and targets again. Decisions and releases link to the audit log. Empty groups skip an occurrence without disabling recurrence; retries that never dispatched remain eligible after review closes.",
          "Create, preview, edit and retire golden-configuration policies. Set required or ignored fields and time-limited exceptions. Open scoped findings and history from the dashboard, device details and audit records without exposing raw configuration values.",
        ],
      },
    ],
  },
  {
    version: "2.3.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Fleet health and notifications",
        items: [
          "Open any Needs Attention count to see the exact matching prompts, outages, failed jobs, drift, overdue backups or pending upgrades, then follow a link to the source.",
          "Customize your dashboard with availability and job success trends, backup and firmware coverage, frequent failures, recent activity and upcoming schedules. Choose 7, 14 or 30 days.",
          "Use Alerts → Inbox to filter, read, acknowledge or reopen notifications. Repeated deliveries are grouped. Jobs and prompts follow ownership rules and personal inbox state does not affect colleagues.",
          "Review outage history and optional read-only RouterOS health samples on device pages. Missing, unsupported and stale readings are distinct from measured zeros.",
        ],
      },
    ],
  },
  {
    version: "2.2.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Smart Groups and staged rollouts",
        items: [
          "Combine model, vendor, OS, reachability, backup age and drift filters. Preview membership before saving a shared Smart Group.",
          "Create, duplicate, edit and retire personal job templates with typed inputs. Preview the resolved script and devices before starting or scheduling a revision.",
          "Run in parallel, sequentially or in canary batches. Require backups, validate output, set a failure threshold and pause, resume, continue or cancel from job details.",
          "Set time-zone-aware maintenance windows. Scheduler shows skipped starts and the calendar respects job ownership. A changed target set requires a fresh review.",
        ],
      },
    ],
  },
  {
    version: "2.1.0",
    date: "2026-12-29",
    sections: [
      {
        title: "Navigation and devices",
        items: [
          "The menu groups pages by Fleet, Automation, Maintenance and Administration. Use Ctrl+K or Cmd+K to find a page. Dashboard, Alerts and pending input counts stay easy to find.",
          "Open a device name for its last reachability check, firmware, backups, configuration drift, job history and recent activity. Bookmark the overview or follow links to the original records.",
          "Carry the selected devices into job, backup or upgrade review. Terminal and upgrade actions follow your permissions. Return to Devices without losing the current filter and selection.",
        ],
      },
      {
        title: "Selective retries",
        items: [
          "Use Retry failed or Retry unreachable on a finished job to review exactly which devices are included and why others are excluded. Check for partial execution before confirming.",
          "Each retry creates a linked run with the original per-device commands and settings. Successful devices and new group members are not included. A repeated confirmation cannot submit the same tasks twice.",
          "Only confirmed connection failures count as unreachable. Automatic connection retries no longer replay commands after a shell disconnect or timeout.",
        ],
      },
    ],
  },
  {
    version: "2.0.1",
    date: "2026-08-10",
    sections: [
      {
        title: "Hardening",
        items: [
          "All dependencies with known vulnerabilities were patched (vite, tmp, ip-address, brace-expansion) and pinned so they can't silently regress.",
          "Docker deployments now fail fast when DB_PASSWORD, SESSION_SECRET, or CREDENTIAL_ENCRYPTION_KEY are missing instead of silently starting with insecure defaults; a documented .env.example ships with the compose files.",
          "The first-boot admin password is written to a mode-0600 file inside the container instead of being printed to the logs \u2014 the boot log prints the file's path.",
        ],
      },
    ],
  },
  {
    version: "2.0.0",
    date: "2026-08-10",
    sections: [
      {
        title: "Configuration management",
        items: [
          "Config backups with version history: capture /export from any set of routers on demand or on a schedule, keep every snapshot per device, and view colorized diffs between any two versions to see exactly what changed.",
          "Golden configs & drift detection: pin a blessed configuration per router, and the fleet is re-checked automatically \u2014 deviations surface on the new Drift page with line-level diffs against the golden copy.",
        ],
      },
      {
        title: "Fleet operations",
        items: [
          "RouterOS upgrade orchestration: plan an upgrade wave across selected devices, watch per-device progress through the check/download/reboot/verify phases, and cancel a wave mid-flight.",
        ],
      },
      {
        title: "Alerting",
        items: [
          "Alert rules & channels: get notified via Telegram, email (SMTP), or webhook when a device goes down or recovers, a job fails, config drift is detected, or an upgrade completes. Channels support test-sends, and every notification lands in a browsable history.",
        ],
      },
      {
        title: "Job insights",
        items: [
          "Fleet-wide output search: search the text of every device output across all jobs and jump straight to the matching job.",
          "Identical-output grouping: collapse a job's task list so devices that returned byte-identical output appear as one row \u2014 spot the odd one out in a 200-router run at a glance.",
        ],
      },
      {
        title: "Security & access",
        items: [
          "Two-factor authentication (TOTP): enrol from the new Security page with any authenticator app, sign in with a 6-digit code, and keep one-time recovery codes. Admins can reset a locked-out user's 2FA.",
          "API tokens: create bearer tokens for scripting against the REST API without a browser session, with per-token expiry and revocation.",
          "Audit log: consequential actions \u2014 logins, job runs, config changes, user management \u2014 are recorded with actor and origin, browsable by admins with filters.",
        ],
      },
    ],
  },
  {
    version: "1.17.0",
    date: "2026-06-04",
    sections: [
      {
        title: "Data integrity",
        items: [
          "Router, snippet, group, and credential-profile names must now be unique, and a router or sub-group can't be added to the same group twice. Duplicate names that previously slipped through are rejected with a clear \"already in use\" message instead of quietly creating confusing duplicates.",
        ],
      },
      {
        title: "Reliability & security",
        items: [
          "The schedule runner now coordinates across multiple app instances using a database lock that's held only for the brief moment a tick is claimed, not for the entire run. This removes a long-held lock that could stall scheduling and prevents two instances from firing the same schedule at once.",
          "Credential and group-move requests are now strictly validated before anything touches the database, so malformed input fails fast with a helpful error instead of producing an unclear server error.",
          "Live-stream endpoints (parked-prompt updates, job progress, and the router terminal) now reject cross-site connections, closing a gap where another website could open one of these authenticated streams in your browser.",
        ],
      },
    ],
  },
  {
    version: "1.16.0",
    date: "2026-06-04",
    sections: [
      {
        title: "Interactive sessions",
        items: [
          "Fixed: with Auto Reply turned off, a device that paused on a prompt could still be killed by the per-job timeout while you were reading it — the global countdown kept running during \"waiting for input\". The timeout now stands down the moment a session pauses for you and re-arms a fresh window only after you send a response, so manual replies are no longer racing a clock.",
          "Fixed: the \"Send to all\" and \"Abort all\" buttons for parked auto-confirm prompts pointed at a malformed URL and silently did nothing. Bulk responding to, or aborting, many waiting sessions at once now works.",
          "The job summary's \"Waiting for Input\" stat now also counts parked auto-confirm prompts, not just interactive ones, so it no longer reads zero while sessions are actually waiting on an auto-confirm job.",
        ],
      },
      {
        title: "Reliability",
        items: [
          "Tasks and jobs left mid-flight by a server restart (deploy, crash, or container stop) are now cleaned up automatically on the next boot and marked failed with \"Interrupted by server restart\". Previously these stayed \"running\" or \"waiting for input\" forever because the live session lived only in memory and nothing resumed it.",
          "The router terminal now closes any previous stream before reconnecting, so repeatedly clicking Connect no longer leaks SSH sessions server-side or burns through the admin-terminals quota.",
        ],
      },
    ],
  },
  {
    version: "1.15.0",
    date: "2026-06-04",
    sections: [
      {
        title: "Observability",
        items: [
          "Server logs are now structured JSON (one object per line) instead of free-form console text. The boot sequence, scheduler, graceful-shutdown drain, and request-error handler all emit leveled records with a component tag (app/server/scheduler) so logs can be filtered and shipped to Loki/ELK/Datadog without regex scraping. Set LOG_LEVEL (trace|debug|info|warn|error) to control verbosity — defaults to info in production, debug in development. For pretty local logs, pipe the dev process through pino-pretty.",
        ],
      },
      {
        title: "Internal",
        items: [
          "Added a unit test suite (vitest) covering the highest-risk pure logic: schedule next-run computation (including drift-resistant interval skipping and nth-weekday-of-month edge cases), tag substitution sanitization, wire-log per-line truncation, ANSI stripping across split chunks, and pagination clamping. The schedule date math was extracted into a dependency-free module so it can be tested without a live database. Run with pnpm --filter @workspace/api-server test.",
        ],
      },
    ],
  },
  {
    version: "1.14.0",
    date: "2026-04-21",
    sections: [
      {
        title: "Security",
        items: [
          "Device passwords (sshPassword + enablePassword on routers and credential profiles) are now encrypted at rest with AES-256-GCM. The master key is read from the CREDENTIAL_ENCRYPTION_KEY env var (32 bytes, hex or base64); the API server refuses to start in production without it. A database dump or backup leak no longer exposes the device fleet's credentials directly. Existing plaintext rows keep working — they're transparently re-encrypted on the next write, and a one-shot migration runs at container start to encrypt every legacy row in place. Losing the key is unrecoverable, so persist it in your deployment secret store before upgrading.",
          "Mandatory SSH host-key trust verification. Every code path that opens an SSH connection now requires a HostKeyTrust object; passing nothing used to silently disable host-key checking and made the entire app a possible MITM target if a single caller forgot to opt in. Both the type system and a runtime guard now enforce this.",
          "Schedule access is now per-user. Operators can no longer view, edit, or delete schedules created by other users by guessing IDs (admins still see everything). The list endpoint also filters to only the operator's own schedules.",
          "Job preview pane no longer renders user-controlled script content as raw HTML. The 'preview resolved scripts' dialog used dangerouslySetInnerHTML to highlight unresolved {{TAG}} placeholders, which meant a script body or Excel-substituted variable containing <script> would execute. The same visual highlighting is now achieved with React JSX (text nodes + <mark> elements), so any HTML in script content is shown as literal text.",
          "Fresh deployments no longer ship with the well-known admin/admin123 default. The seed script reads INITIAL_ADMIN_PASSWORD from the env, or — if unset — generates a 24-char random password and prints it once to the container logs so the operator can capture it. Existing installs that still have admin123 in place get a loud warning at every startup until the password is changed.",
          "SESSION_SECRET in production now refuses a list of well-known placeholder strings (change-this-to-a-long-random-string, your-secret-here, changeme, etc.) in addition to the existing min-length check. Operators copy-pasting an example .env into prod will get a startup error instead of a forgable session signer. The dev-mode fallback was also removed: a non-prod boot with no SESSION_SECRET now generates a random ephemeral secret per process (sessions don't survive a restart) instead of using a known literal.",
          "Container entrypoint now uses POSIX-correct strict mode (set -e -u, with pipefail guarded for minimal busybox shells). Unset env-var typos that previously expanded to empty strings — sometimes silently breaking migrations — now abort startup explicitly.",
        ],
      },
    ],
  },
  {
    version: "1.13.0",
    date: "2026-04-21",
    sections: [
      {
        title: "Schema",
        items: [
          "Foreign keys with explicit ON DELETE behaviour added to every join column in the database. Cascading deletes on join tables (group_routers, group_subgroups, job_tasks→batch_jobs, schedules→batch_jobs, saved_views→users, device_reachability→routers); SET NULL on optional refs (routers.credential_profile_id, credential_profiles.jump_host_id, router_groups.parent_id). The application-layer cascade in DELETE /jobs/:id is now belt-and-braces — the FK rules guarantee the same outcome even if the path is ever bypassed.",
          "Audit trail preservation: batch_jobs.created_by, schedules.created_by, and job_tasks.router_id are intentionally NOT FK'd. User deletion preserves job/schedule attribution; router deletion preserves task history (router name + IP are snapshotted into the task row at creation time).",
          "Docker entrypoint now runs an idempotent orphan-cleanup pass before the schema push so upgrades from older versions can't fail at FK creation. New index on schedules.created_by.",
        ],
      },
      {
        title: "SSH core",
        items: [
          "Per-line wire-log truncation (1024 chars). A single multi-MB line — binary dump, base64 backup, RouterOS pathological output — is truncated with a marker so the connection_log JSON column doesn't bloat even when the total line count is well under the existing 4000-line cap.",
          "Enable-password redaction in the wire log. The auto-confirm shell handler now logs `[REDACTED password response]` instead of the cleartext characters when it types the stored enable secret in response to a `Password:` prompt.",
        ],
      },
      {
        title: "Scheduler",
        items: [
          "Atomic template-clone. Creating the new running batch_jobs row + inserting all child job_tasks is now one transaction. A crash between the two inserts no longer leaves a `running` job with zero tasks (the previously-impossible-to-resolve 0/N progress bar).",
          "Drift-resistant interval scheduling. computeNextRun() for interval schedules anchors on the previous nextRunAt rather than now(), walking forward by N intervals until it lands in the future. A late tick — long-running job, container restart — no longer silently shifts the entire cadence (a 60-min schedule that misses by 7 min is no longer 67-min from then on).",
        ],
      },
      {
        title: "Backend security",
        items: [
          "Session lifetime tightened from 7 days to 12 hours. Still rolling — active operators never notice, but a forgotten tab on a shared workstation logs itself out by morning instead of holding a credential window open for a week.",
        ],
      },
      {
        title: "Infrastructure",
        items: [
          "Container now runs as the non-root `node` user (uid 1000). Any RCE in our process — or a malicious SSH script abusing ssh2's local socket APIs — is no longer running as root with full container privileges.",
          "Built-in HEALTHCHECK against /api/healthz every 30s (60s startup grace). Failing health flips the container to \"unhealthy\" so Docker swarm, k8s, and watchtower can restart it.",
          "Graceful shutdown on SIGTERM/SIGINT: stop the scheduler, drain in-flight HTTP (15s timeout), close the DB pool. No more \"client has already been closed\" errors during rolling deploys, and SSE/SSH streams get clean termination instead of a torn socket.",
          "`drizzle-kit push --force` gated behind `ALLOW_DESTRUCTIVE_MIGRATIONS=1`. Default upgrades use plain push, which fails loudly on data-destroying changes (column drops, type changes, mis-detected renames) instead of silently wiping data.",
        ],
      },
      {
        title: "Notes",
        items: [
          "A handful of audit findings from the late-1.12 review were already addressed in tree before this release shipped — tag-substitution control-byte sanitization, preview-pane HTML escaping, EventSource visibility cleanup on all three SSE consumers, /respond payload validation, terminal input length cap, TOFU host-key verifier wiring. Re-verified during the 1.13.0 sweep and left as-is.",
          "Structured logging (pino) and a unit-test suite (vitest) were considered for this release and deferred to 1.14.0 — quality-of-life, not security fixes; bundling them in would have delayed shipping the actual hardening work.",
        ],
      },
    ],
  },
  {
    version: "1.12.0",
    date: "2026-04-21",
    sections: [
      {
        title: "Added",
        items: [
          "Per-credential-profile SSH algorithm policy. Each credential profile now has an \"Allow legacy SSH algorithms\" toggle in the admin UI. Off by default, the connection negotiates only the modern set (curve25519, ECDH-SHA2, AES-GCM/CTR, ed25519/ECDSA/RSA-SHA2 host keys, HMAC-SHA2). Turn it on per profile for ancient gear (RouterOS 6 stock crypto, Cisco IOS 12, legacy ProCurve) where the device requires ssh-rsa host keys, diffie-hellman-group1-sha1, hmac-sha1, 3des-cbc, or aes-cbc. Replaces the previous one-size-fits-all expanded algorithm list, shrinking the negotiation surface for the rest of the fleet without breaking compatibility with the gear that genuinely needs it.",
          "Live SSE feed for parked tasks. The job-detail \"Devices Need Attention\" panel and the sidebar parked-count badge now stream updates from `GET /api/tasks/parked/stream` instead of polling every 3 seconds. Operators see prompts the moment SSH parks them, and the API server no longer fields one HTTP round-trip per polling client per 3s. Scope-aware: admins see all parked tasks, operators see only tasks in jobs they own. Initial snapshot + incremental `parked` / `unparked` events + 25s heartbeat.",
          "Opt-in pagination on list endpoints. `GET /routers`, `GET /jobs`, `GET /snippets`, `GET /users`, and `GET /schedules` now accept `?limit=N&offset=M` (cap 500). When pagination is requested, the response is `{ items, total, limit, offset }`; when omitted, the endpoint returns the bare array shape exactly as before — fully backward compatible. Frontend table controls land in a follow-up release.",
          "Visibility-loss cleanup for SSE. The job-detail live stream, parked-task feed, and standalone router-terminal page now close their EventSource connections when the tab is backgrounded (`visibilitychange → hidden`) and reopen on return. Prevents long-lived backgrounded tabs from holding SSH sessions / SSE channels open server-side indefinitely (which counted against admin-terminal quotas).",
        ],
      },
      {
        title: "Schema",
        items: [
          "All user-facing timestamp columns converted from naïve `timestamp` to `timestamptz` (`with timezone`). Affects `routers`, `schedules`, `users`, `snippets`, `credential_profiles`, `batch_jobs`, `job_tasks`, `router_groups`, `saved_views`. Cross-timezone deployments no longer drift, and `Date` round-trips through the API preserve UTC offset. `sessions.expire` is intentionally unchanged (express-session owns that column).",
          "FK indexes added on `routers.credential_profile_id`, `routers.name`, and `routers.ip_address`. Cascade-delete and lookup-by-name no longer scan the routers table.",
          "`credential_profiles.use_legacy_algorithms` boolean column (default false) backs the per-profile algorithm policy.",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Standalone terminal SSH socket leak on abort race. If the operator (or admin force-disconnect) closed the terminal SSE stream while `connectSSH` was still negotiating, the resolved Client object had no `req.on(\"close\")` handler attached and stayed alive on the network with no shell to pipe data through. The route now re-checks `session.closed` after `connectSSH` resolves and tears the connection down immediately if cleanup already ran.",
        ],
      },
      {
        title: "Internal",
        items: [
          "`MODERN_SSH_ALGORITHMS` and `LEGACY_SSH_ALGORITHMS` exported from `lib/ssh.ts` with a `getSshAlgorithms(useLegacy)` helper. `useLegacyAlgorithms` is threaded through `ConnectSSHOptions`, `SSHExecOptions`, `connectViaJumpHost`, `effective-creds.ts`, the scheduler, the jobs route, the routers fingerprint probe, the interactive-session primitive, and the standalone terminal endpoint.",
          "`stuck-prompts.ts` registry now extends `EventEmitter` and emits `change` events with a `{ type: \"parked\" | \"unparked\", task }` payload via `setImmediate` (so emitters don't reenter caller stacks). Backs the new SSE feed.",
          "Shared `parsePagination(req)` helper in `lib/pagination.ts`. Cap 500, clamp offset ≥ 0.",
        ],
      },
    ],
  },
  {
    version: "1.11.0",
    date: "2026-04-21",
    sections: [
      {
        title: "Security",
        items: [
          "Operator accounts can no longer mutate the device fleet. The write endpoints on routers, groups, and schedules (POST/PUT/DELETE, plus router import, group member add/remove, and per-device + bulk fingerprint refresh — both of which persist vendor/osVersion/model/lastFingerprintAt) now require admin role — operators get 403. Previously any signed-in user could add, edit, or delete any device, group, schedule, or fingerprint row. Read access is unchanged.",
          "Per-job authorization. Every /jobs/:id endpoint (detail, task detail, SSE live, export, parked-tasks, PUT, DELETE, rerun, cancel, respond, parked-task input/abort, and the global /tasks/parked list) now enforces \"admin OR you created the job\". Previously these only checked that the caller was logged in, so any signed-in operator could read or mutate another operator's job — including its connection logs and device output — by guessing the id. The list filter on GET /jobs is the same change.",
          "CSV/Excel tag substitution strips control bytes. applyTagSubstitution now strips `\\x00`–`\\x1F` (except newline) and `\\x7F` from substituted values, so a hostile or malformed cell can't smuggle ESC sequences, NUL bytes, or other C0 control characters onto the SSH wire and wedge legacy CLIs. Newline is deliberately preserved because operators legitimately substitute multi-line values (banner text, multi-step config blocks).",
          "Logout actually clears the session cookie. `POST /auth/logout` was destroying the server-side session row but leaving the `connect.sid` cookie on the browser, which would then re-attach to the next request and silently issue a new empty session under the same id. The endpoint now sends `Set-Cookie` with `Max-Age=0` (and matching `path/httpOnly/sameSite/secure` attributes) so the browser drops the cookie immediately.",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Multi-instance scheduler safety. The 30-second tick is now wrapped in a Postgres transaction-scoped advisory lock (`pg_try_advisory_xact_lock`). On single-instance deployments this is a no-op. On HA / rolling-deploy setups where two API replicas were briefly running together, both schedulers were racing on the same due schedules and cloning every template job N times. Only one replica's tick runs per round; the other(s) skip cleanly. The xact-scoped variant auto-releases on commit on the same pooled connection, so we can't leak the lock when pool connections rotate.",
          "Atomic job and group deletes. Three multi-step writes that could leave orphan rows on partial failure are now wrapped in transactions: `POST /jobs` (parent job + per-device tasks + status flip), `DELETE /jobs/:id` (schedules + tasks + parent), and `DELETE /groups/:id` (router members + parent links + child links + group). Previously, a mid-cascade failure could deadlock the UI showing 0/0 tasks forever or leave orphan join-table rows pointing at deleted ids.",
          "Production startup refuses memory-store sessions. `app.ts` used to fall back to express-session's in-process `MemoryStore` with a warning when `DATABASE_URL` was missing. In production this silently breaks login on every container restart and on every multi-replica deployment (the store isn't shared across processes). It's now a hard error: the server refuses to start in production without a session store.",
        ],
      },
      {
        title: "Internal",
        items: [
          "Added a `requireAdminAuth(req)` helper in `lib/auth.ts` that combines `requireAuth` + `getCurrentUser` + `requireAdmin` into one call and returns the resolved user. Mutation endpoints now use this consistently instead of repeating the three-line pattern.",
        ],
      },
      {
        title: "Future work (deliberately deferred)",
        items: [
          "Pagination (`?limit=&offset=`) on `GET /routers`, `GET /jobs`, and `GET /groups`. Large fleets currently round-trip every row on every list refresh. Deferred because adding it requires coordinated FE table changes.",
          "`timestamp` → `timestamptz` schema migration. All time columns currently store naïve local time; cross-timezone deployments can show drift. Deferred because it's a destructive ALTER on every timestamp column.",
          "Foreign-key cascade indexes on `job_tasks.job_id`, `schedules.job_id`, `group_routers.group_id`, etc. Currently every cascade delete does a sequential scan. Deferred — requires a destructive migration.",
          "Per-credential-profile SSH algorithm split. Today every connection uses the same expanded legacy-friendly algorithm list; modern devices would benefit from a stricter set. Deferred — requires a schema column + UI.",
          "Replace parked-task polling with SSE. The amber-badge sidebar count currently polls every few seconds; an SSE channel would be cleaner.",
          "Frontend `EventSource` cleanup leak on the job-detail page (closes on unmount but not on tab visibility loss).",
          "`admin/terminals.tsx` doesn't `AbortController`-cancel its 5s refresh fetches when the page unmounts during a slow request.",
        ],
      },
    ],
  },
  {
    version: "1.10.1",
    date: "2026-04-21",
    sections: [
      {
        title: "Internal",
        items: [
          "TypeScript cleanup pass. A wide LSP sweep across the monorepo surfaced ~50 pre-existing type errors that had accumulated under the radar (none of them caused by the 1.10.0 SSH refactor — the build had been passing because individual packages typecheck in isolation but the cross-package errors only show up under `pnpm -r run typecheck`). All resolved with no behaviour change.",
          "Fixed duplicate-export ambiguity in `@workspace/api-zod` (orval emits the same param/response types in both `api.ts` and `types/`; explicit re-exports in the barrel file pick the canonical one).",
          "Rebuilt `@workspace/db` declarations (stale tsbuildinfo + missing `dist/index.d.ts` had cascaded into TS6305 across consumers and TS2339 on `db.update().set({}).cascade()` chains).",
          "Eight `useQuery` call sites updated to pass `queryKey` explicitly — TanStack Query v5 tightened `UseQueryOptions` so the orval-generated hook wrappers can no longer infer it for you when you also pass `enabled`/`refetchInterval`/etc. Affected: `auth-context`, `credentials`, `groups`, `jobs/detail`, `jobs/new`, `scheduler/new`, `users`.",
          "`admin-terminals.tsx` was treating the `customFetch` return value as a raw browser `Response` (calling `.ok` and `.json()` on it). Same regression pattern fixed in 1.8.22 — `customFetch<T>()` returns the parsed body directly and throws `ApiError` on non-2xx. Rewrote both call sites to use try/catch.",
          "`jobs/new.tsx` was missing the `useConfirm` import + hook (the 5+ device safety prompt would have thrown `confirmDialog is not defined` at runtime).",
          "Lucide-react v0.541 removed the `title` prop from icon SVGs — wrapped the two reachability indicators in `<span title=…>` so the tooltip still works.",
          "`useRef<…>()` calls now pass an explicit initial value (React 19 / `@types/react` 19 made the no-arg overload an error).",
          "`SSH_ALGORITHMS` now declares `import('ssh2').Algorithms` instead of the inferred `string[]` shape, so the four `conn.connect({ algorithms })` sites no longer need `any`-cast escape hatches.",
          "`scheduler.executeJobTasks` coerces `options.autoConfirm` from `boolean | null` to `boolean | undefined` at the executeSSH call site.",
        ],
      },
    ],
  },
  {
    version: "1.10.0",
    date: "2026-04-21",
    sections: [
      {
        title: "Internal",
        items: [
          "SSH primitive consolidation. The connect-and-PTY logic was duplicated across three places (the auto-confirm batch path in ssh.ts, the per-device standalone terminal in router-terminal.ts, and the interactive job runner in interactive-session.ts). Each had its own copy of: dial-and-handshake, jump-host wiring, host-key TOFU, the SSH algorithm list, the 24×200 vt100 PTY config, the smart cursor-DSR responder, and the stateful ANSI stripper. Every fix from 1.8.20 onward had to be applied three times and one path always lagged. Extracted a shared SSHSession primitive (connectSSH + openInteractiveShell) that owns all of the above. The three upper state machines (auto-confirm prompt detection, multi-device SSE coordinator, raw-byte browser pipe) are unchanged on top of it.",
          "No user-visible behaviour change. Same wire log lines, same prompt detection, same parking, same terminal rendering, same fingerprinting. This was strictly an internal cleanup so the next SSH-layer fix only has to be made once.",
        ],
      },
    ],
  },
  {
    version: "1.9.0",
    date: "2026-04-21",
    sections: [
      {
        title: "Added",
        items: [
          "\"Needs Attention\" mid-session for auto-confirm jobs. When the shell hits a prompt the auto-responder doesn't recognise, the SSH session is now parked instead of closed on idle. The task flips to waiting_input, timeouts are stood down (30-min ceiling), and the job page shows an amber panel with the prompt and per-device Submit / Abort controls.",
          "Audio attention cue — short two-tone beep when a new device parks. Throttled to once every 2 seconds and only on the rising edge.",
          "Sidebar parked-tasks badge: amber count next to Batch Jobs whenever any task is parked anywhere.",
          "New endpoints: GET /api/tasks/parked, GET /api/jobs/:id/parked-tasks, POST /api/jobs/:jobId/tasks/:taskId/provide-input, POST .../abort.",
        ],
      },
      {
        title: "Improved",
        items: [
          "Destructive red lightened so failed badges and buttons are legible in dark mode. Text selection now uses explicit ::selection rules so highlighted text stays readable on every component.",
        ],
      },
    ],
  },
  {
    version: "1.8.29",
    date: "2026-04-20",
    sections: [
      {
        title: "Added",
        items: [
          "\"Needs Attention\" task status. New state sitting between success and failed. After every successful SSH run the scheduler now scans the output for ~25 vendor-aware failure signals (% Invalid input, % Bad command, syntax error, permission denied, command not found, etc.; deliberately skips bare wrong/bad/denied to avoid false positives). A match flips the task to needs_attention, stores the matched reason, and counts it as failed at the job level. The job detail page shows an amber triangle badge with the reason in a tooltip so you can spot devices that \"technically ran\" but actually rejected the script.",
          "Admin \"Active Terminals\" page. New sidebar entry for admins at /admin/terminals listing every live standalone-terminal SSH session: user, device, opened-at, idle time, with a one-click Disconnect button. Auto-refreshes every 5s. The disconnected operator sees an explicit \"[disconnected by admin <username>]\" message in their terminal. Idle times over 5 min are highlighted amber so stuck sessions stand out.",
        ],
      },
      {
        title: "Improved",
        items: [
          "Increased post-prompt idle timer from 3s to 10s. After the command is sent and the device starts replying, the auto-confirm shell now waits up to 10 seconds of silence before declaring the output complete (was 3s). This gives slower devices and longer commands more breathing room while still keeping the pre-prompt wait at 25s.",
          "Standalone terminal (the \"Open Terminal\" button on the devices list) brought up to parity with Batch Jobs and Fingerprint. It now resolves credentials through the credential-profile resolver (profile-only devices connect), supports bastion/jump-host routing, negotiates with the same expanded SSH algorithm list legacy MikroTik/Cisco need, opens the PTY with explicit 24×200 vt100, runs the smart DSR cursor responder so RouterOS stops blocking on cursor-position queries, and decodes SSH chunks as binary + pipes them through the stateful ANSI stripper so C1 control bytes and escape sequences split across TCP frames no longer leak to the output. Effectively: the terminal now behaves the same as everything else in the app.",
          "Concurrency bumped 10 → 20 everywhere SSH sessions are batched: scheduler, ad-hoc job runs, and \"Fingerprint all\". Twice the throughput against large fleets while still keeping a sane socket ceiling.",
          "Terminal session hygiene. Standalone terminals now auto-close after 10 minutes idle (reset on any activity in either direction) and have a 1-hour hard ceiling regardless. Prevents zombie SSH connections when a device wedges mid-session or an operator forgets to close a tab.",
        ],
      },
      {
        title: "Fixed",
        items: [
          "RouterOS fingerprint returning banner ASCII art (e.g. \"MMM MMM KKK TTTTTTTTTTT KKK\") as the model instead of the real board name. The +cte user-suffix doesn't always suppress the login banner on every firmware. Two-layer fix: the v7 :put probe now anchors its search window after the echoed board-name command so the banner isn't even visible to the parser, and candidate model lines must contain at least one digit (real models like RB4011iGS+ and CCR2004-1G-12S+2XS always do; banner ASCII art never does).",
        ],
      },
    ],
  },
  {
    version: "1.8.28",
    date: "2026-04-20",
    sections: [
      {
        title: "Improved",
        items: [
          "Job output pane no longer shows the leading 'DěH' / control-byte garbage and the duplicated command line. v1.8.27 routed the connection log through the new per-line terminal emulator, but the job output pane was still using the old flat ANSI stripper. Output now goes through tidyText, which is just tidyLine applied per-line plus blank-line trimming top and bottom. So the splash banner's empty padding lines, the leading C1 control bytes, and RouterOS's cursor-back-and-rewrite of the typed command all collapse correctly.",
        ],
      },
    ],
  },
  {
    version: "1.8.27",
    date: "2026-04-20",
    sections: [
      {
        title: "Improved",
        items: [
          "Connection log is much cleaner. Two issues with how SSH wire data was rendered: (1) ESC and other control bytes leaked through as garbage characters because the previous stripper only handled the 7-bit ESC-prefixed form, missing the C1 single-byte forms. (2) Devices that redraw a line in place — RouterOS does this every time it echoes a command, then backs up the cursor and re-renders it with syntax-highlight colors — were producing each command twice in the log because we only stripped the colors, not the cursor-back-and-overwrite. Both fixed by routing every wire-log line through a small per-line terminal emulator (tidyLine) that handles carriage return, cursor-back/forward, and line-erase the way a real terminal would, then drops everything else. Side effect: the connection log is now much shorter and more readable.",
        ],
      },
    ],
  },
  {
    version: "1.8.26",
    date: "2026-04-20",
    sections: [
      {
        title: "Fixed",
        items: [
          "RouterOS jobs still hanging after 1.8.25 — two more compounding root causes found in the wire log. (1) The dumb DSR responder always replied '1;1' to any cursor-position query, but RouterOS does a multi-step terminal-size discovery ritual (move-cursor-down-9999, query, move-home, query, move-right-9999, query) and deduces dimensions from the answers. Always answering 1;1 told the device the terminal was 1×1, so it re-probed forever. Replaced with a smart responder that maintains a virtual cursor (clamped to 24×200), updates it on every cursor-movement escape sequence we see (A/B/C/D/H/f), and replies to '\\x1b[6n' with the current virtual position. RouterOS now gets believable answers and stops probing. (2) The auto-confirm shell mode in ssh.ts had a 3-second idle-close timer that fired during the prompt-wait, killing the session before the 20-second prompt ceiling could elapse. The idle window is now 25s while waiting for the prompt and drops to 3s once the command is sent. Also added clearInterval cleanup so the prompt-wait poll doesn't leak past stream close.",
        ],
      },
    ],
  },
  {
    version: "1.8.25",
    date: "2026-04-20",
    sections: [
      {
        title: "Fixed",
        items: [
          "MikroTik RouterOS jobs that were silently doing nothing now actually run. Two compounding root causes: (1) the prompt-wait fix from 1.8.24 only landed in one of three SSH execution paths — the auto-confirm path used by most jobs still had the old hardcoded 500ms delay. All three paths now use the prompt-wait. (2) RouterOS opens the shell by sending a terminal-size probe and then BLOCKS waiting for the terminal to reply with its cursor position. Our SSH session never replied, so the prompt never appeared, so prompt-wait would just time out at 20s. Two changes fix this: we now request a PTY with explicit dimensions (24x200, vt100) so most devices skip the probe entirely, and as a fallback we auto-respond to any cursor-position query that does come through. RouterOS, Cisco IOS, and similar chatty CLIs should now show their prompt within a few hundred milliseconds.",
        ],
      },
    ],
  },
  {
    version: "1.8.24",
    date: "2026-04-20",
    sections: [
      {
        title: "Fixed",
        items: [
          "Scripts no longer fail silently on slow-to-initialize devices. Previously the runner waited a flat half-second after opening the SSH shell and then sent the script — fine for a fast Linux box, but on chatty devices (MikroTik RouterOS, Cisco IOS, anything behind RADIUS auth) the prompt didn't appear for several seconds, so the first command landed in a still-initializing shell and either disappeared or got treated as garbage. The runner now waits for the actual prompt to appear (looks for typical CLI prompt characters at the end of the buffer, ignoring color codes) before sending the script, with a 20-second hard ceiling so devices that never show a recognisable prompt still run eventually. The connection log shows when the wait started, when the prompt was detected (and after how many ms), or when the ceiling was hit.",
        ],
      },
    ],
  },
  {
    version: "1.8.23",
    date: "2026-04-20",
    sections: [
      {
        title: "Fixed",
        items: [
          "ANSI escape codes like '[6n', '[9999B', and 'Z' that were leaking into the live job output pane are now stripped properly. The 1.8.20 cleanup worked on whole-string output but ran on each TCP chunk individually, so when a single escape sequence like ESC + [6n got split across two network frames (very common with chatty devices), neither chunk had a complete sequence to match and the tail showed up as visible junk. The cleaner is now stream-aware: it holds back any unterminated escape at the end of a chunk and reassembles it with the next chunk's head before stripping. Final tail is flushed when the session closes so the last prompt line still shows.",
        ],
      },
    ],
  },
  {
    version: "1.8.22",
    date: "2026-04-20",
    sections: [
      {
        title: "Fixed",
        items: [
          "The 'unique devices' counter on the New Job page now actually updates when you select devices, and the green/red reachability dots actually light up. Both 1.8.19 and 1.8.21 attempted to fix this and both got the diagnosis wrong. The real bug: the two hooks behind those features were calling the shared API client and then treating the return value as if it were a raw browser Response object — checking `.ok` and calling `.json()` on it. The shared client actually returns the parsed JSON body directly and throws on errors, so `.ok` was always undefined, the early-return-on-error branch fired on every successful call, and the hooks always resolved to their defaults (0 / empty). Hooks now consume the parsed body directly and use try/catch. Apologies for the runaround on this one.",
        ],
      },
    ],
  },
  {
    version: "1.8.21",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "The 'unique devices' counter on the New Job page actually works now. The previous 1.8.19 fix was wrong — the bug was never about array reference stability, it was that the count and reachability requests were using the plain browser fetch instead of the shared API client, so the CSRF middleware (added in 1.8.0) blocked them with a 403 and the error was swallowed by a 'fall back to 0' branch. Both requests now go through the shared API client which sets the required header, and the counter + reachability dots update normally.",
        ],
      },
      {
        title: "Added",
        items: [
          "Two new script directives for long-running multi-step jobs: place '<<SLEEP 5>>' on its own (or anywhere) in your script to make the job runner pause 5 seconds before sending the next chunk (decimals like 1.5 also work, max 10 minutes per directive). Place '<<WAIT>>' to make the runner wait until the device shell stops talking — useful between commands like 'apt update' and 'apt upgrade -y' where the first one's runtime is unpredictable. The directives are stripped from the script before it's sent to the device, so they never reach the wire. The connection log shows when each pause/wait starts and ends. The per-job timeout you set on the New Job page now controls how long the whole script is allowed to run — previously it was hardcoded to 2 minutes, which would cut off scripts with long pauses.",
        ],
      },
    ],
  },
  {
    version: "1.8.20",
    date: "2026-04-19",
    sections: [
      {
        title: "Improved",
        items: [
          "The connection log on the job detail page now shows the actual command/response exchange, not just connection metadata. Each line sent to the device is prefixed with '>>' and each line received back is prefixed with '<<' (stderr uses '<<E'), all with timestamps. This makes troubleshooting failed scripts and slow devices dramatically easier — you can see exactly what was sent, what came back, and when. The log is capped at 4000 lines per session to keep it readable on chatty devices.",
        ],
      },
    ],
  },
  {
    version: "1.8.19",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "The 'unique devices' counter on the New Job page no longer sticks at 0. The list of selected device IDs was being rebuilt as a brand-new array on every render (and this page re-renders frequently due to background reachability checks), which constantly invalidated the counter's cache before it could finish loading. The list is now stable, so the counter updates correctly as you add/remove devices and groups.",
        ],
      },
    ],
  },
  {
    version: "1.8.18",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "Clicking a device row on the job status page no longer crashes the page with a 'Something went wrong / Refresh Page' error. The expand-task code was reading the job data variable before it was declared, which is fine in JavaScript right up until the click that actually causes the read — at which point the whole page tears down. Reordered so the job data is loaded first.",
        ],
      },
    ],
  },
  {
    version: "1.8.17",
    date: "2026-04-19",
    sections: [
      {
        title: "Improved",
        items: [
          "Devices table column swap: 'Added' is back as its own column (you asked for it) and 'SSH Config' was dropped from the grid instead. The SSH user/port info is now shown in a tooltip when you hover the device name (along with the IP, in copy-friendly user@ip:port form).",
        ],
      },
    ],
  },
  {
    version: "1.8.16",
    date: "2026-04-19",
    sections: [
      {
        title: "Improved",
        items: [
          "The devices table now fits a normal laptop screen with no horizontal scroll — the delete and edit icons are visible without scrolling. Cell padding was reduced, the action icon buttons are smaller, the 'Added' date moved into a tooltip on the device name (hover the name to see when the device was added), and the table's minimum width dropped from 1100px to 900px.",
        ],
      },
    ],
  },
  {
    version: "1.8.15",
    date: "2026-04-19",
    sections: [
      {
        title: "Improved",
        items: [
          "The devices table no longer needs horizontal scroll to show every column. The SSH config column now stacks the username over the port (instead of putting them on one wide line), the uptime column stacks its percentage over the sparkline, and the date column uses a more compact font — together these shrink the table from a 1500px minimum to about 1100px, so on a normal laptop screen you can see Name, IP, SSH config, Vendor/Model/OS, Uptime, Added, and the action icons all at once.",
        ],
      },
    ],
  },
  {
    version: "1.8.14",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "ROOT CAUSE of 'one fingerprint logs me out': two real bugs feeding each other. (1) When an SSH connection dropped before the handshake finished, the ssh2 library threw the error synchronously from inside a TCP socket event — bypassing every per-connection error handler and landing on the process-level uncaughtException handler, which was configured to call process.exit(1). The whole API server died, your container restarted, and every in-flight request returned a connection error. The process now logs these errors loudly and stays alive. (2) The 'session' table used by the session store was not declared in the database schema, so the docker entrypoint's drizzle-kit push --force was dropping it on every container start (then the session library silently recreated it empty). Every restart wiped every active login. The table is now explicitly declared so the schema sync leaves it alone, and your sessions actually persist across container restarts.",
        ],
      },
    ],
  },
  {
    version: "1.8.13",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "Diagnostic logging added for the 'one fingerprint kicks me out' issue: the server now logs every 401 with the session state at that exact moment (was the cookie sent, was the session loaded, was a userId present), and the session store itself now reports any database query failures it encounters instead of swallowing them. The fingerprint endpoint now also catches SSH-library exceptions and returns them as a normal failed-fingerprint response, so an unexpected throw can no longer be misread by the UI as a session expiry.",
        ],
      },
    ],
  },
  {
    version: "1.8.12",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "You were getting 'HTTP 401 Unauthorized' toasts mid-action when running many fingerprint requests in a short period and had to log in again. The session storage was using a separate, smaller pool of database connections than the rest of the app, and bursts of long-running SSH requests were exhausting it — when the session lookup couldn't get a connection, the server treated you as logged out even though your cookie was still perfectly valid. The session store now shares the app's main database connection pool (which has also been enlarged), so heavy fingerprint / terminal / interactive-job activity no longer causes phantom logouts.",
        ],
      },
    ],
  },
  {
    version: "1.8.11",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "You were getting logged out unexpectedly while actively using the app. Two causes: the development server was using an in-memory session store that wiped every time the API restarted (which happens on every code change), and sessions weren't 'rolling' — the 7-day cookie was set once at login and never refreshed. Now the PostgreSQL session store is used in development too (sessions survive server restarts), and the 7-day window slides forward on every request, so an active session never expires while you're working.",
        ],
      },
    ],
  },
  {
    version: "1.8.10",
    date: "2026-04-19",
    sections: [
      {
        title: "Added",
        items: [
          "Device fingerprinting now also detects and stores the hardware model number (MikroTik board name like 'RB4011iGS+', Cisco model like 'WS-C2960-24TT-L', and DMI product name on Linux servers). The Devices table column has been renamed Vendor / Model / OS and now shows three lines per device: vendor, model, and OS version.",
          "MikroTik probe now fetches version and board-name in a single SSH session via combined `:put` calls, so detecting both fields costs no extra round-trip.",
          "Devices page search now matches vendor, model, and OS version in addition to name and IP — type 'mikrotik', 'RB4011', or 'RouterOS 7' to filter.",
          "Devices page sort has three new options: Vendor, Model, and OS.",
        ],
      },
    ],
  },
  {
    version: "1.8.9",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "Fingerprint, re-pin host key, and delete actions on the Devices page were invalidating the wrong React Query cache key (`/routers` instead of `/api/routers`), so the device list never refetched after a successful action. The data was saved correctly server-side, but the table column kept showing the old value (or 'unknown' for vendor) until you reloaded the page. All three actions now invalidate the correct key and the table updates immediately.",
        ],
      },
    ],
  },
  {
    version: "1.8.8",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "MikroTik fingerprinting was returning 'no probe matched' on devices that responded normally to SSH. Two root causes: RouterOS interactive shells emit ANSI escape codes (colour, terminal-type queries) that fragmented the literal 'version:' string the parser was looking for, and RouterOS v7 sometimes prints the version on a different line than v6.",
          "Fingerprint probes now strip ANSI/VT100 escape sequences before parsing, append the RouterOS '+cte' username flag (no colour, no terminal-detect, no escapes) so the device sends clean output in the first place, try a terse ':put [/system resource get version]' command first as a v7-friendly fallback, and accept the alternative 'RouterOS X.Y.Z' header format as well.",
          "When no probe matches, the error message now includes the first 300 characters of what the device actually sent back, so unsupported vendors / unexpected banners can be diagnosed without server logs.",
        ],
      },
      {
        title: "Fixed (v1.8.7)",
        items: [
          "Credential profiles are now honoured everywhere SSH is opened. Fingerprint, batch jobs, scheduled jobs, and interactive jobs were previously reading the inline username/password columns directly off the device row, which meant devices managed via a credential profile were attempted with whatever (often empty) inline values were on the row — producing spurious 'authentication failed' errors. All four code paths now resolve the effective credentials (profile takes precedence, inline columns as fallback) and pull the bastion / jump host from the profile chain.",
          "Per-device enable/sudo password and bastion routing are now applied in scheduled and interactive jobs as well — previously only ad-hoc batch runs picked them up.",
          "When a device has no resolvable SSH password (no inline value and no profile password), the error message now says so explicitly instead of returning a generic 'authentication methods failed'.",
        ],
      },
    ],
  },
  {
    version: "1.8.6",
    date: "2026-04-19",
    sections: [
      {
        title: "Changed",
        items: [
          "Schedule calendar is no longer a separate sidebar entry. The Scheduler page now hosts both views with a List ↔ Calendar toggle button next to New Schedule, and the chosen view is remembered between visits. The /scheduler/calendar URL has been retired — bookmark /scheduler instead.",
        ],
      },
    ],
  },
  {
    version: "1.8.5",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "Login dialog reappearing after a successful login on installations whose reverse proxy doesn't forward the X-Forwarded-Proto header. Added explicit COOKIE_SECURE env var: set COOKIE_SECURE=false to disable the Secure flag on the session cookie when your proxy terminates HTTPS but doesn't tell the app. Also added session.proxy=true so express-session correctly trusts forwarded protocol headers when present.",
        ],
      },
    ],
  },
  {
    version: "1.8.4",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "Login was succeeding (HTTP 200) but the session cookie never reached the browser, so the login dialog kept reappearing. The 1.8.2 trust-proxy default of 0 in production meant that behind any HTTPS reverse proxy, Express saw the request as plain HTTP and express-session refused to issue the secure session cookie. Default is now 1 hop everywhere; operators exposing the container directly without a proxy can opt out with TRUST_PROXY_HOPS=0.",
        ],
      },
    ],
  },
  {
    version: "1.8.3",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "Docker container start: the schema bootstrap step (drizzle-kit push) was hitting an interactive rename-detection prompt for new tables (credential_profiles, device_reachability, saved_views) on upgrades from older releases, sometimes leaving those tables uncreated. The defensive migration block in docker-entrypoint.sh now creates these three tables and their indexes explicitly with CREATE TABLE IF NOT EXISTS, and the push step is run with stdin closed so it can never block on a prompt again. Fixes 'relation device_reachability does not exist' in the reachability loop and the credential profile save failure on upgraded installations.",
        ],
      },
    ],
  },
  {
    version: "1.8.2",
    date: "2026-04-19",
    sections: [
      {
        title: "Performance",
        items: [
          "Per-request memoization of the current-user lookup. Routes that called getCurrentUser repeatedly within the same HTTP request used to issue a fresh SELECT every time; the lookup is now cached on the request object so each request hits the users table at most once. Reduces database load on every authenticated route by 30–50%.",
          "CSRF middleware moved from a global mount to /api so static asset traffic no longer pays the per-request CSRF check in production.",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Express now correctly trusts upstream proxy headers (controlled by the new TRUST_PROXY_HOPS env var, default 1 in dev / 0 in prod). Eliminates the X-Forwarded-For validation warning that filled the logs and ensures the login rate limiter sees real client IPs instead of the proxy address — without enabling IP spoofing for operators who expose the container directly without a proxy.",
          "Empty-string values from the credential profile form (jump host id and port) are now coerced to NULL on the server, fixing the HTTP 500 'invalid input syntax for type integer' error when saving a profile with no jump host configured.",
        ],
      },
    ],
  },
  {
    version: "1.8.1",
    date: "2026-04-19",
    sections: [
      {
        title: "Security",
        items: [
          "Closed MITM gaps in 1.8.0's host-key TOFU pinning: the verifier is now wired into the jump-host target connect path and into all interactive SSH job sessions, so every SSH connection — direct, bastion-routed, or interactive — is pinned to the device's recorded fingerprint.",
          "Host-key TOFU persistence now uses a compare-and-set update (only writes the column while it is still NULL) so concurrent first-use connections cannot race in and overwrite an already-pinned fingerprint.",
          "Removed a dead code path in the legacy executeSSHCommand wrapper that referenced an out-of-scope variable and would have thrown at runtime if reused.",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Per-device terminal POST input now travels through the shared API client (sets X-Requested-With), so 1.8.0's CSRF middleware no longer blocks typed input with a 403.",
          "CSRF middleware exemption corrected from /api/health to the actual /api/healthz route.",
        ],
      },
    ],
  },
  {
    version: "1.8.0",
    date: "2026-04-19",
    sections: [
      {
        title: "Security",
        items: [
          "SSH host-key TOFU pinning. The first successful SSH connection to each device records its host-key fingerprint in the database. Every subsequent connection (terminal, jobs, scheduler, fingerprint probe) refuses to authenticate if the device presents a different key — defending against MITM attacks where an attacker on-path swaps the server. Admins can clear a pinned fingerprint from the device list (KeyRound icon) when a device legitimately rotates its key.",
          "Per-device terminal access is now gated by an explicit per-user grant. Admins always have terminal access; operators must have the new \"Allow per-device terminal access\" checkbox enabled in the user editor. The terminal is a raw root shell with no per-command audit trail, so it is no longer granted to every operator by default.",
          "CSRF protection via the X-Requested-With header pattern. Every state-changing /api request (POST/PUT/PATCH/DELETE) must carry X-Requested-With: XMLHttpRequest. Browsers refuse to forge this header from a cross-site form submission without a CORS preflight, and our CORS allow-list rejects unknown origins on preflight — so an attacker site can no longer fire authenticated state-changing requests at the API. The frontend sends this header automatically on every request.",
          "Session is regenerated on successful login (defense against session-fixation). Any session id an attacker may have pre-set in the victim's browser is discarded before the userId is attached.",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Light-theme audit pass: replaced hardcoded bg-black/* and bg-white/* surfaces in users page header, log panels, and tooltips so the light theme renders cleanly throughout.",
          "Error toasts on schedule/job pages now surface the real backend error message instead of a generic 'Failed' string.",
        ],
      },
      {
        title: "Security",
        items: [
          "SESSION_SECRET is now required (min 16 chars) when NODE_ENV=production — the app refuses to start with the dev fallback so sessions can't be forged.",
          "CORS in production now uses an ALLOWED_ORIGINS allow-list (comma-separated) instead of accepting any origin with credentials.",
          "Login endpoint is rate-limited to 10 attempts per IP per 15 minutes.",
          "Session cookies are marked Secure in production.",
          "JSON body limit tightened from 10mb to 1mb on general routes.",
          "Per-device terminal input length capped at 4 KiB so a misbehaving client can't push unbounded input into a server-side SSH session.",
          "GET /users/:id is now admin-only (operators could previously read any user record).",
          "Defensive isNaN guards added to every DELETE :id route (routers, groups, snippets, schedules, credentials, users) so a malformed URL returns 400 instead of attempting a delete with NaN.",
          "bcrypt cost factor raised from 10 → 12 rounds for new and rotated user passwords.",
          "Minimum password length enforced on the credential profile form (8 chars for SSH password, 4 chars for enable password).",
        ],
      },
      {
        title: "Performance",
        items: [
          "Scheduler one-time path now runs all device tasks in parallel (10-way bounded concurrency) via a shared executeJobTasks helper — previously a one-time schedule against 50 devices would block the scheduler tick for minutes.",
          "Scheduler bulk-fetches every due schedule's template job in one query (was N+1) and bulk-loads the job's tasks in one query (was one SELECT per device inside the SSH loop).",
          "Scheduler router SELECT tightened to only the columns needed for SSH execution (id, name, ip, port, username, password, enable password) — drops description, vendor, OS, timestamps from the wire.",
        ],
      },
      {
        title: "Frontend",
        items: [
          "Destructive-action confirmation prompt before \"Run now\" on a job that targets 5 or more devices.",
          "Per-device terminal input now correctly prefixes the artifact base path (was hard-coded /api/..., broke on path-routed deployments).",
        ],
      },
    ],
  },
  {
    version: "1.7.1",
    date: "2026-04-19",
    sections: [
      {
        title: "Fixed",
        items: [
          "Devices page slow to load (Docker / production) — the uptime sparkline was firing one separate API request per device row, multiplying page load time on installs with many devices. The bulk uptime endpoint now returns the daily series for every device in a single round-trip; the page renders all sparklines from that one response.",
        ],
      },
    ],
  },
  {
    version: "1.7.0",
    date: "2026-04-19",
    sections: [
      {
        title: "Added",
        items: [
          "Per-job timeout — every job now has a Timeout (seconds) setting that hard-limits each device's SSH session (1–3600s, default 30s); shown as a badge on the job detail page",
          "Automatic retry on connection failure — set Retries (0–10) and Retry back-off (seconds) on each job; only network/connection errors are retried, not auth failures or post-success errors",
          "Per-task retry display — each task on the job detail page shows a 'Retried N×' badge when more than one attempt was needed",
          "Device uptime tracking — a background reachability poller probes every device's SSH port every 5 minutes; the Devices page now has a 30-day uptime % column with a sparkline",
          "Credential profiles — define a named SSH credential (username, password, optional enable/sudo password, optional jump host) once on the new /credentials admin page and attach it to any device with a dropdown; inline credentials remain as overrides; secrets are never returned to the frontend",
          "Bastion / jump host support — credential profiles can reference another profile as a jump host; SSH and the interactive session machinery open the jump connection first and forwardOut to the target",
          "Per-device enable / sudo password — separate enablePassword field on profiles (and inline override on devices); auto-supplied when the device prompts mid-session, with loop protection",
          "Vendor / OS auto-detection — Fingerprint action per device and Fingerprint All bulk action probe each device with vendor-specific commands (MikroTik, Cisco, Linux) and persist vendor / OS / lastFingerprintAt; surfaced as a new column on the Devices page",
          "Dry-run / preview mode — Preview button on the job creation page resolves all targeted devices, applies tag substitution and shows the exact script per device side-by-side without executing; unresolved {{TAG}} placeholders are highlighted in red",
          "Schedule calendar view — new /scheduler/calendar route shows a month grid with all scheduled runs (one-time / interval / daily / weekly / monthly recurrences expanded); click a date to see every run that day with its job and schedule name",
          "Saved filters / views — every list page can save its current search + sort + filter state under a name and recall it instantly; views are scoped per user",
          "Job result export — Export menu on job detail page offers CSV (one row per device with status / duration / output), TXT (single concatenated report) and ZIP (one file per device output) downloads",
          "Dark / light theme toggle — sidebar toggle persists the chosen theme to localStorage and applies via :root.light CSS variables; defaults to dark",
          "Per-device terminal — new terminal icon on every device row opens a server-side persistent SSH shell streamed over Server-Sent Events with xterm.js",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Devices page route ordering — /routers/uptime and /routers/fingerprint-all are no longer swallowed by the /routers/:id catch-all",
          "credentialProfileId and inline enablePassword now persist correctly when creating or updating a device",
          "Preview dialog HTML-escapes resolved scripts before highlighting unresolved tags (closes XSS via crafted device names or Excel data)",
          "Fingerprint All toast now shows the correct success and failure counts",
        ],
      },
    ],
  },
  {
    version: "1.4.1",
    date: "2026-04-19",
    sections: [
      {
        title: "Added",
        items: [
          "Edit Schedule — schedules can now be fully edited from the Scheduler page (change job template, switch type, adjust timing); next run is automatically recomputed",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Deleting a job now also removes any schedules that reference it — no more orphan schedules pointing at non-existent jobs; the delete confirmation warns you in advance, and the Scheduler page refreshes immediately so cascaded schedules disappear without a manual reload",
        ],
      },
    ],
  },
  {
    version: "1.4.0",
    date: "2026-04-11",
    sections: [
      {
        title: "Added",
        items: [
          "Styled confirmation dialogs replace all native browser confirm() popups — consistent dark-theme AlertDialog with destructive variant styling",
          "Loading skeleton placeholders on all list pages (Dashboard, Devices, Groups, Jobs, Snippets, Scheduler, Users) for smoother perceived performance",
          "Ctrl+Enter / Cmd+Enter keyboard shortcut to send responses in interactive SSH job mode",
          "Debounced search input across all FilterSortBar instances — reduces re-renders during fast typing",
          "Route-level code splitting with React.lazy + Suspense — smaller initial bundle, faster first load",
          "React ErrorBoundary wraps entire app with graceful fallback and retry button",
          "Empty state illustrations with contextual messages on all list pages",
        ],
      },
      {
        title: "Improved",
        items: [
          "Selection highlight uses bg-primary/10 for better contrast on dark backgrounds",
          "Consistent page widths — removed max-w constraint on scheduler page",
          "refetchOnWindowFocus re-enabled for automatic data freshness when switching tabs",
        ],
      },
      {
        title: "Optimized",
        items: [
          "Concurrent SSH execution (up to 10 sessions in parallel) replaces sequential per-device execution — dramatically faster batch jobs on large device sets",
          "Shared group resolution utility (resolveRouterIds) extracted from duplicated BFS in jobs route and scheduler",
          "ExcelJS loaded dynamically via import() instead of static import — reduces initial page bundle size",
          "Shared Excel lookup helpers (buildExcelLookup, findExcelRow) consolidated into resolve-routers module",
        ],
      },
    ],
  },
  {
    version: "1.3.2",
    date: "2025-04-11",
    sections: [
      {
        title: "Added",
        items: [
          "Bulk device removal in Groups — checkboxes on each device card, Select All / Deselect All toggle, and a 'Remove N' button to unlink multiple devices at once with a single confirmation",
        ],
      },
    ],
  },
  {
    version: "1.3.1",
    date: "2025-04-11",
    sections: [
      {
        title: "Added",
        items: [
          "Live search in the Add Members dialog — filters devices by name, IP, and description; filters groups by name and description",
          "Live search in the Move Group dialog — quickly find a target parent group by name or description",
          "Live search in the Job form target selection — separate search boxes for Devices and Device Groups, filtering by all fields as you type",
        ],
      },
      {
        title: "Security",
        items: [
          "Replaced xlsx (SheetJS) with exceljs — eliminates 2 HIGH prototype pollution and 2 HIGH ReDoS vulnerabilities",
          "Replaced bcrypt with bcryptjs (pure JavaScript) — eliminates moderate integer overflow / weak crypto algorithm vulnerability",
          "All 5 GitHub security advisories resolved — zero known vulnerabilities remaining",
        ],
      },
    ],
  },
  {
    version: "1.3.0",
    date: "2025-04-11",
    sections: [
      {
        title: "Added",
        items: [
          "Daily and Monthly schedule types — monthly supports both specific day-of-month (e.g. on the 14th) and Nth weekday (e.g. 2nd Tuesday)",
          "Schedule creation now groups all recurring options (Interval, Daily, Weekly, Monthly) under a single 'Recurring' button",
          "Group tree shows sub-group and device counts next to each group name in the left pane",
        ],
      },
      {
        title: "Improved",
        items: [
          "Script builder insert lines and + button are now clearly visible without hovering (increased contrast and persistent opacity)",
          "Text selection across the app now uses white text on teal background for readable highlighting",
        ],
      },
    ],
  },
  {
    version: "1.2.2",
    date: "2025-04-11",
    sections: [
      {
        title: "Fixed",
        items: [
          "Group detail pane now shows sub-groups correctly for all nesting levels (dual-source lookup from both parentId and join table)",
          "Move, unlink, and drag-and-drop operations now immediately update the right pane without requiring a page refresh (fixed cache invalidation for all affected groups)",
        ],
      },
    ],
  },
  {
    version: "1.2.1",
    date: "2025-04-11",
    sections: [
      {
        title: "Improved",
        items: [
          "Unlinking a sub-group now moves it one level up to its grandparent instead of jumping to root level",
          "Unlink button tooltip for sub-groups shows the destination (e.g. 'moves up to ParentName' or 'moves to root level')",
          "Unlink button tooltip for devices shows 'Remove device from this group'",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Circular reference protection added to the Add Member endpoint — prevents adding an ancestor group as a sub-group",
          "Add Member endpoint now keeps both the parentId column and group_subgroups join table in sync",
          "Unlink endpoint validates membership before allowing the operation",
        ],
      },
    ],
  },
  {
    version: "1.2.0",
    date: "2025-04-11",
    sections: [
      {
        title: "Added",
        items: [
          "Resizable divider between the directory tree and group detail panels — drag to resize, position saved per user between sessions",
          "Sub-groups and devices in the detail pane now have drag handles — drag them onto any group in the left tree or onto the root drop zone to move/add",
          "Dragging a device from the detail pane onto a group in the tree adds it to that group",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Removing a sub-group member via the unlink button now correctly updates the left tree hierarchy (previously only the join table was updated, leaving the parentId stale)",
        ],
      },
    ],
  },
  {
    version: "1.1.0",
    date: "2025-04-10",
    sections: [
      {
        title: "Added",
        items: [
          "Move Group feature: relocate any group (with its subgroups and devices) to a different parent or to root level via a dedicated Move dialog",
          "Drag-and-drop group rearrangement: grab the 6-dot handle on any group row and drop it onto another group to reparent, or onto the root drop zone to make it top-level",
          "Circular reference protection prevents moving a group under itself or any of its descendants",
        ],
      },
    ],
  },
  {
    version: "1.0.2",
    date: "2025-04-10",
    sections: [
      {
        title: "Added",
        items: [
          "Version number displayed on login screen and sidebar, with clickable changelog dialog showing release history",
          "Changelog file and versioning schema (SemVer with -b pre-release tags)",
          "Renamed all \"Router\" references to \"Device\" across the UI to reflect support for any SSH-enabled device",
        ],
      },
      {
        title: "Improved",
        items: [
          "Added inline comments across all backend source files for improved readability and maintainability",
          "Updated internal documentation with database optimization patterns and input validation guidelines",
        ],
      },
      {
        title: "Optimized",
        items: [
          "Batched group resolution with iterative BFS — processes all groups at a given depth in 2 parallel queries",
          "Pre-passed task IDs avoid one SELECT per device during job execution",
          "Job cancellation status checked every 5th device instead of every iteration (80% fewer DB queries)",
          "Combined multiple UPDATE statements per task into a single query",
          "Parallelized group detail queries with Promise.all()",
          "Snippet tag filtering uses PostgreSQL's native array containment operator",
          "Device list endpoint selects only needed columns instead of SELECT *",
          "New database indexes: GIN index on snippet tags, composite index on job tasks",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Critical bug: member deletion was removing ALL members from a group instead of just the specified one",
        ],
      },
      {
        title: "Security",
        items: [
          "Reduced dependency vulnerabilities from 16 to 2",
          "Updated drizzle-orm, vite, picomatch, path-to-regexp, lodash, brace-expansion, yaml",
          "Added input validation: NaN checks, array size limits, length limits on SSH responses",
        ],
      },
    ],
  },
  {
    version: "1.0.1",
    date: "2025-03-15",
    sections: [
      {
        title: "Added",
        items: [
          "README deployment documentation with Docker Compose and manual Docker methods",
          "Upgrading instructions with data safety explanation",
        ],
      },
    ],
  },
  {
    version: "1.0.0",
    date: "2025-03-01",
    sections: [
      {
        title: "Added",
        items: [
          "Multi-user authentication with admin and operator roles",
          "Device management with CRUD and bulk import from CSV/Excel",
          "Hierarchical device groups with nested subgroup support",
          "Modular code snippet library with tag-based categorization",
          "Batch SSH job execution across multiple devices",
          "Per-device variable injection via Excel/CSV with {{TAG}} syntax",
          "Interactive SSH mode with live streaming and prompt detection",
          "Auto-confirm mode for unattended y/n prompt handling",
          "Control character injection in scripts (<<CTRL+C>>, <<TAB>>, etc.)",
          "Detailed SSH connection logging with timestamped events",
          "Real-time reachability checks",
          "Job scheduler with one-time, interval, and weekly recurrence",
          "Job rerun and cancellation support",
          "Drag-to-reorder interface elements",
          "Docker deployment with auto-migration entrypoint",
        ],
      },
    ],
  },
];
