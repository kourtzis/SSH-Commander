# SSH Commander Workspace

## Overview

SSH Commander is a full-stack web application for managing Mikrotik routers via SSH. Users can organize routers into hierarchical groups, store reusable script snippets, and run batch SSH jobs across multiple routers simultaneously. Excel/CSV-based tag substitution allows per-router variable injection in scripts.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5 with express-session
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)
- **Frontend**: React + Vite + TailwindCSS + shadcn/ui + React Query
- **SSH**: ssh2 with Mikrotik-compatible algorithm negotiation
- **Auth**: bcrypt password hashing + express-session (cookie)

## Default Credentials

- **Admin**: username `admin`. Fresh installs use `INITIAL_ADMIN_PASSWORD` if configured, otherwise the seed writes a randomly generated password to a private file. Existing accounts are preserved.

## Structure

```text
artifacts-monorepo/
├── artifacts/
│   ├── api-server/         # Express API server
│   │   └── src/
│   │       ├── lib/auth.ts              # Session auth helpers
│   │       ├── lib/ssh.ts               # SSH execution + tag substitution
│   │       ├── lib/scheduler.ts          # Scheduler tick engine (30s interval)
│   │       ├── lib/resolve-routers.ts    # Shared BFS group resolution + Excel helpers + concurrency limiter
│   │       └── routes/                   # auth, users, routers, groups, snippets, jobs, schedules
│   └── mikro-manager/      # React + Vite frontend
│       └── src/
│           ├── contexts/           # auth-context.tsx (AuthProvider + useAuth)
│           ├── components/layout/  # sidebar, app-layout
│           ├── components/confirm-dialog.tsx  # Reusable confirm dialog (ConfirmProvider + useConfirm hook)
│           ├── components/error-boundary.tsx  # React ErrorBoundary with graceful fallback
│           ├── components/ui/      # shadcn UI components (includes alert-dialog)
│           └── pages/              # dashboard, routers, groups, snippets, jobs, scheduler, users, login
├── lib/
│   ├── api-spec/           # OpenAPI spec + Orval codegen config
│   ├── api-client-react/   # Generated React Query hooks
│   ├── api-zod/            # Generated Zod schemas from OpenAPI
│   └── db/
│       └── src/schema/     # users, routers, groups, snippets, jobs
├── scripts/
│   └── src/seed.ts         # Seeds admin user
├── pnpm-workspace.yaml
└── replit.md
```

## Features

1. **Multi-user auth** — Session-based login with admin and operator roles
2. **Router management** — CRUD list of Mikrotik devices with SSH credentials; mass import from .xlsx/.csv files with flexible column mapping and preview
3. **Hierarchical groups** — Recursive group trees (groups contain routers and/or sub-groups)
4. **Code snippets** — Multi-tag system (tags text[] in DB) with autocomplete TagInput component; `{{TAG}}` placeholder support; compose new snippets using modular script builder (ordered blocks of snippets and/or custom code)
5. **Batch jobs** — Target individual routers and/or groups; SSH execution with per-router results; drag-to-reorder execution order for targets; job actions: Run Now (rerun), Copy, Edit (scheduled only, updates in-place via PUT), Stop (running), Cancel (scheduled), bulk delete; auto-confirm SSH prompts toggle (default on); interactive mode when auto-confirm is off
6. **Modular script builder** — Shared `ScriptBuilder` component used in both job form and snippet dialog; scripts are assembled from an ordered sequence of blocks (snippet references or custom code blocks); blocks can be added at any position, removed, and reordered via drag-and-drop; each block type is expandable/collapsible; combined script preview shown when multiple blocks exist
10. **Filter/sort bars** — Reusable `FilterSortBar` component across all list views (routers, jobs, scheduler, snippets); supports text search, dropdown filters, tag filters, and column sorting with direction toggle
7. **Device reachability** — Real-time SSH port reachability check for all routers in the job form (green/red indicators, auto-refreshes every 10s)
8. **Excel/CSV tag substitution** — Upload .xlsx or paste CSV data; column headers become tag names, rows applied per router in job order
9. **Job scheduler** — Schedule jobs for one-time, or recurring execution (interval, daily, weekly, monthly); monthly supports specific day-of-month and Nth weekday modes; scheduler tick engine runs every 30s; one-time schedules execute the template job directly, recurring schedules clone it as new batch jobs

## TypeScript & Composite Projects

Every package extends `tsconfig.base.json` which sets `composite: true`. The root `tsconfig.json` lists all packages as project references.

## Database Schema

- `users` — id, username, email, password_hash, role (admin|operator), created_at
- `routers` — id, name, ip_address, ssh_port, ssh_username, ssh_password, description, created_at
- `router_groups` — id, name, description, parent_id, created_at; **indexes**: parent_id
- `group_routers` — join table (group_id, router_id); **indexes**: group_id, router_id
- `group_subgroups` — join table (parent_group_id, child_group_id); **indexes**: parent_group_id, child_group_id
- `snippets` — id, name, tags (text[]), code, description, created_at, updated_at; **indexes**: tags (GIN)
- `batch_jobs` — id, name, script_code, status (pending|running|completed|failed|cancelled|scheduled), target_router_ids[], target_group_ids[], excel_data, auto_confirm, totals, created_by, timestamps; **indexes**: status, created_by, created_at
- `job_tasks` — id, job_id, router_id, router_name, router_ip, status (pending|running|success|failed|waiting_input), output, error_message, connection_log, resolved_script, prompt_text, timestamps; **indexes**: job_id, router_id, status, (job_id, router_id) composite
- `job_retry_targets` — one source task per claim; source and child job IDs support authorized history links. `job_tasks.unreachable` is nullable for legacy outcomes.
- `device_reachability` — daily counters and nullable timestamps and results for the last check.
- `schedules` — id, name, job_id (template), type (once|interval|daily|weekly|monthly), scheduled_at, interval_minutes, days_of_week[], time_of_day, day_of_month, monthly_mode, nth_week, nth_weekday, next_run_at, last_run_at, enabled, run_count, created_by, created_at; **indexes**: job_id, next_run_at, enabled, created_by

## SSH Execution

The SSH engine (`lib/ssh.ts`) uses the `ssh2` package with Mikrotik-compatible algorithm lists:
- KEX: diffie-hellman-group14-sha256/sha1, ecdh-sha2-nistp256/521
- Ciphers: aes128/192/256-ctr, aes128-cbc, 3des-cbc
- Host keys: ssh-rsa, ecdsa-sha2-nistp256, ssh-dss

Tag substitution: `{{TAG_NAME}}` in script code is replaced with values from the Excel data row matching the router's position in the job.

### Interactive SSH Mode

When auto-confirm is disabled on a job, SSH sessions run in interactive mode:
- All target devices connect in parallel via `conn.shell()` (interactive shell)
- Prompt detection identifies both yes/no confirmation prompts (`CONFIRM_PATTERNS`) and general input prompts (`INPUT_PATTERNS` — colon-terminated, question marks, etc.)
- When a device hits a prompt, its task status changes to `waiting_input` with the prompt text stored in `promptText`
- The backend uses SSE (Server-Sent Events) at `GET /api/jobs/:id/live` to stream real-time events: `task_status`, `task_output`, `input_required`, `input_sent`, `job_complete`
- Users can send input via `POST /api/jobs/:id/respond` with `{ taskIds: number[], input: string }` — targeting one, some, or all waiting devices
- The interactive session manager (`lib/interactive-session.ts`) keeps shell connections alive and routes user input back to specific device streams
- The job detail page shows an amber "Waiting for Input" panel with device checkboxes, prompt text, and response input field
- A "Group waiting" button sorts waiting devices to the top of the task results list
- Global timeout of 120 seconds per device; 5-second idle timer closes completed sessions

### Control Character Injection

Scripts and snippets support inline control character tags using `<<NAME>>` syntax. When the SSH engine sends a script to a device, these tags are replaced with the actual raw bytes at that exact position.

Supported tags: `<<CTRL+A>>` through `<<CTRL+Z>>`, `<<TAB>>`, `<<ENTER>>`, `<<ESC>>`, `<<DEL>>`, `<<BACKSPACE>>`. The snippet editor and job form both include a "Ctrl Char" dropdown button for easy insertion.

Implementation: `writeCommandWithControlChars()` in `ssh.ts` splits the command at `<<...>>` boundaries and writes text segments + raw control bytes sequentially to the SSH stream.

## Mobile Responsiveness

- **Sidebar**: Collapsible hamburger drawer on mobile (`md:` breakpoint); auto-closes on route change; dismissible via overlay tap, close button, or Escape key
- **Layout**: `ml-64` only on `md:` and up; mobile gets `p-4 pt-16` for hamburger button clearance
- **Page headers**: All use `flex-col sm:flex-row` to stack title/actions on small screens
- **Tables**: Wrapped in `overflow-x-auto` for horizontal scrolling on narrow viewports
- **Groups page**: Panels use `h-[400px] md:h-[600px]` for mobile-friendly heights
- **Job form**: Bottom action buttons stack vertically on mobile via `flex-col sm:flex-row`

## Running

- API server: `pnpm --filter @workspace/api-server run dev`
- Frontend: `pnpm --filter @workspace/mikro-manager run dev`
- Seed DB: `pnpm --filter @workspace/scripts run seed`
- Push schema: `pnpm --filter @workspace/db run push`
- Codegen: `pnpm --filter @workspace/api-spec run codegen`

## Versioning

- Current version: `3.17.1` (root `package.json`, all three `artifacts/*/package.json` manifests, `VERSION`, in-app `version.ts` and date). Synchronize both changelogs, README and this version note for every release.
- v3.17.1: Security fixes for indirect packages are minimum versions in the root `package.json` `pnpm.overrides`; the list in `pnpm-workspace.yaml` is not used. The API generator writes `zod.int()` for `integer`, so declare calculated values as `number`. Generated hooks must keep `notifyOnChangeProps: "all"`, because pages compare saved times with the clock after an unchanged refresh.
- v3.16.0: Coverage starts backups only through `POST /api/backups/run`, after a question that names the exact devices it sends. Only a 4xx reply (except 408) proves nothing started; treat every other failure as unknown and never resend. Say started, never successful. Keep the outcome in memory per account, and clear the selection when the page, filter or account changes. The route refuses the whole request if one device is gone.
- v3.16.0: Coverage ranks repeated failures by affected days, then failed attempts, then name and ID, after filtering and before paging. Overdue devices are ranked by oldest last successful capture, then name and ID, in the same place. Every other status keeps name order. The browser refuses an overdue or repeated page that is not in that order, so change the server order, the check and the wording on the page together. It cannot check the name order of ties, which depends on the database collation. The `COVERAGE_TEST_DB` suite covers it.
- v3.16.0: Backup History search matches the name and address saved with each record, not the current inventory, so removed and renamed devices are found as they were. Compare distinct names in application code, then filter, count and page in one snapshot. A record number must be complete, because part of one would match many records. Never show old rows for a pending search or after a failed read. The `COVERAGE_TEST_DB` suite covers it.
- v3.16.0: Change History searches all authorized rows before paging, compared in application code like the Scheduler calendar, and returns only whether another page follows, never a total. Hidden and nonexistent changes must give the same empty result. Only a different search resets its page; keep Library, Calendar and `focus` reads separate. Never show old rows for a pending search or after a failed read. The `CHANGE_TEST_DB` suite covers it.
- v3.16.0: Saved target checks are read-only and for administrator browser sessions. Only a job still saved as `scheduled` is current; a started run, or a one-time schedule with no next start, is history. Report a missing device ID, an empty group and a deleted group separately, and never return another account’s template name. Find matching records before counting them, so cost follows the page and not the whole history. Use `TARGETS_TEST_DB` only with a disposable socket-only `targets_test` database.
- v3.16.0: Template impact is an owner-only, read-only list, including for administrators. Pin it to the revision being edited, keep it separate from the save and retire confirmation, and never rebind runbooks or read commands and inputs. Use `IMPACT_TEST_DB` only with a disposable socket-only `impact_test` database.
- v3.16.0: Device import templates are made in the browser from the importer’s own field list and never call the API. Never add sample rows, because anything below the header could be imported. Set the text format on whole columns, not on empty cells, which would count toward the row limit. Keep instructions on the second sheet; only the first is read.
- v3.16.0: The inventory’s mixed filter runs after permission and group checks and before paging. Only known versions of permitted devices in that group make a model mixed, so a hidden version must never flag one. Keep the group totals unfiltered and the combination key independent of the filter. An open count whose model is no longer mixed returns 409. `FIRMWARE_TEST_DB` covers it.
- v3.16.0: Inventory observation age compares the saved observation with the snapshot time in PostgreSQL, in 24-hour days, and only strictly older counts. A missing date is its own state: never count it as old and never substitute the creation date. Decide which models are mixed before applying the filter, and keep the group totals unfiltered. A device that leaves the open list returns 409. `FIRMWARE_TEST_DB` covers it.
- v3.15.1: The schedule form shares the job form’s exit guard. Compare every field with what the form held before any edit, including choices hidden by the current type, and ignore day order. A suggested name or loaded schedule moves that starting point. Fill the edit form only from a read made after it opened, because a cached copy can predate the last save. Keep edits in memory only.
- v3.15.0: Menu section choices are per account, in their own settings record beside pins. Send only the sections that changed and merge them under the account’s row lock, so two browsers cannot undo each other. Opening the current page’s section is display only and is never saved. Keep unsaved changes in memory tagged with the account, role and access revision, never in browser storage. Use `SECTIONS_TEST_DB` only with a disposable socket-only `sections_test` database.
- v3.14.1: **Back to setup** depends on a mark in that visit’s own history entry holding the administrator’s ID, never on the address, and always leads to `/`. The mark follows tabs, filters and result pages on the same page; opening the same address again drops it. On return, wait for fresh evidence before moving focus, and never open a checklist the server says to hide.
- v3.14.0: The operator guide lists exactly the sidebar destinations for that account and loads nothing itself. My fleet tells it when its device list is empty, because a direct grant outlives its deleted device and leaves permissions on the account. Describe a permission only when the account has it. Its open state lives in that visit’s own history entry, tagged with the account, role and access revision. Give every new sidebar page a description there.
- v3.13.0: Repeated backup failures count failed attempts still saved for seven local dates in the viewer’s zone. Repeated means two or more of those dates, not two attempts. Work out the day starts in application code, because PostgreSQL can read a zone name as a fixed offset. Never call these counts a complete log, a streak or proof of no failures, and never return a failure reason with them.
- v3.12.0: Backup History keeps its filters, page and opened version in the address, like Coverage. Read a page and its total in one snapshot, and order equal times by ID. An empty reply for a page past the end means the history shrank, not that it is empty. Keep whole rows for the comparison, always compare the older version with the newer one, and never carry a selection to another account. Reading history or coverage never starts a backup.
- v3.11.0: A Scheduler calendar time is resolved by the API: the first moment of the day whose local clock shows that time or later. A repeated time means its first occurrence and a skipped one means the clock change. Rank it against the same authorized, searched runs as the pages; never expand or download earlier pages. This only reads the projection and never changes when a schedule runs.
- v3.10.0: Scheduler calendar search filters authorized rows before the projection, so counts, totals, pages and entries always agree. Match schedule and job names literally in application code, not with database `lower()`, which can skip non-Latin letters. Hidden, paused and unknown names must all give the same empty result. Keep it separate from the List filter.
- v3.9.7: My next actions keeps its page and opened row in that visit’s own history entry, tagged with the same scope as its query. Always load the list again before showing a row on return. Focus the same request or change, else the row at its position, else the last row, else the empty summary.
- v3.9.6: The change calendar keeps its month, day, search, page and opened row in that visit’s own history entry, tagged with the account, role and access revision. Store no results, always read again on return, and never put the search in the address. A record offers **Back to calendar** only when a calendar row opened it.
- v3.9.5: Keep a sent decision in memory per account and request, not in the opened inspection. After a confirmed reply, unlock only when the inbox shows the result. Show a refusal that arrives after the inspection closed, without taking focus. Never write decisions to browser storage.
- v3.9.4: Only a 4xx reply (except 408) proves an approval decision was refused. Treat every other failure as unknown, lock that request for the account and never resend. Unlock on a changed state or on an inbox read that started after the failure, not on an earlier read showing the same state.
- v3.9.3: Decide that a linked approval is unavailable only from a freshly loaded inbox. Use the same words for hidden and nonexistent requests, never repeat the requested ID and never inspect an ID the inbox does not list. Accounts without approval access get the same notice without loading an inbox.
- v3.9.2: Topology filters, view and the opened device live in that visit's own history entry, tagged with the account and its access revision. Merge into the existing history state, never write to another page's entry and keep an active filter listed when nothing matches it.
- v3.9.1: Page search aliases live on the sidebar destinations and pass through the same permission filter. Do not use a word from another page's name as an alias; each page must stay the first result for its own name.
- v3.9.0: The sidebar search button and Ctrl/Cmd+K open one shared page switcher. On phones, let the menu finish closing first so two modal dialogs never overlap. On dismissal, focus whichever opener is visible then: the search button, or the menu button on a phone.
- v3.8.0: Single and bulk group deletion require an administrator's matching preview, one revision per group. Deletion never removes a device or an unselected child group and keeps retiring baselines through their history. Compute parent coverage for the whole selection, count shared records once, and leave routine drift and policy results out of the revision. Saved references are reported, never rewritten. Use `GROUP_REMOVAL_TEST_DB` only with a disposable socket-only `group_removal_test` database.
- v3.7.1: The ITSF credit reads "Developed by" beside the full International logo on sign-in, verification and the sidebar. Use the Inverse artwork in the dark theme. Keep the company name in the image alternative text, not as separate visible text.
- v3.7.0: Serialize drift publication, edits and retirement on the live baseline. Archive the latest verdict per device before changing a revision or removing a group. Never infer a legacy result's revision from the current definition. Keep encrypted snapshots and raw patches out of responses and logs. Use `BASELINES_TEST_DB` only with a disposable socket-only `baselines_test` database.
- v3.7.0: Exception deadlines require an administrator browser session. Use a read-only snapshot of current policy definitions and current membership. Never run the approval sweep or policy evaluation for this report. Keep expiry independent of evidence freshness and retain prior checks. Use `DEADLINES_TEST_DB` only with a disposable socket-only `deadlines_test` database.
- v3.7.0: Keep audit filters and inclusive timestamp boundaries identical for the list, preview and CSV. Never serialize list rows into the export. Require a current administrator browser session, a matching ordered ID set at the cutoff and a committed audit record before sending the file. Use `AUDIT_TEST_DB` only with a disposable socket-only `audit_test` database.
- v3.7.0: Windows BackupSchedule is opt-in and separate from startup. Keep the task limited to the signed-in account, a private external folder and the verified running healthy local database. No service starts, activation, pruning or saved passwords. Use the simulated scheduler and Docker tests, not real operator installations.
- v3.6.0: Shift handover is for signed-in administrators only. Keep the four reads in one read-only snapshot with section-level failure isolation. Never use the approval inbox or serialize raw objects or DOM into exports. Use `HANDOVER_TEST_DB` only with a disposable socket-only `handover_test` database.
- v3.6.0: Compare two saved versions in one personal runbook series. Even administrators only see their own library. Use explicit safe fields; never substitute current template settings, live devices, commands, validation text or operator values. Use `COMPARISON_TEST_DB` only with a disposable socket-only `comparison_test` database.
- v3.6.0: Scheduler history retains up to 500 decisions per schedule. Keep slot advancement, launch and history atomic. Never derive past misses from a calendar read or periods before recording or during a pause. The recording timestamp is not a proposal setting. Read only authorized metadata, never sweep reviews on history reads. Use `OCCURRENCE_TEST_DB` only with a disposable socket-only `occurrence_test` database.
- v3.6.0: Operations observations are administrator-only, read-only snapshots. Use the same admission precedence as claims, filter before paging and label incomplete evidence. Never run recovery, wake the worker, acquire a worker lock or put resource details in support downloads. Use `BLOCKERS_TEST_DB` only with a disposable socket-only `blockers_test` database.
- v3.5.0: Inbox snoozes use the database clock and one account and occurrence. Read and acknowledgement state stay on the group. Do not treat a routine drift recheck as a new incident. Keep urgent items ineligible, recheck visibility on read and write, and never change delivery, dashboard counts or approval state. Docker adds nullable fields to inbox marks and drift results. Use `SNOOZE_TEST_DB` only with a disposable socket-only `snooze_test` database.
- v3.5.0: Protect meaningful edits in both job forms against accidental navigation. Treat initial job data and preselected targets as clean. Never put commands, spreadsheet data or draft settings in browser storage or history. Plan rollout uses a single in-memory handoff. Never treat preview or a failed submission as a save.
- v3.5.0: Sidebar pins are browser-session preferences per account, not grants. Store at most five ordered page IDs, resolve links only from the permitted destinations and leave fixed links and the page switcher intact. Use `PINS_TEST_DB` only with a disposable socket-only `pins_test` database.
- v3.5.0: First setup is for administrator browser sessions only. Keep evidence reads separate from normal fleet summaries. Store only the personal visibility preference, never inferred progress. Unknown Smart Group status is not a failed step. Use `SETUP_TEST_DB` only with a disposable socket-only `setup_test` database.
- v3.4.0: Device access review requires an administrator browser session. Resolve live device membership and effective operations with the same evaluator as the user access preview. Keep counts, accounts and grant sources out of ordinary device responses. Use only the isolated `governance_test` suite for membership and revocation checks.
- v3.4.0: Recorded firmware inventory is a separate view-only projection. Authorize counts and matching devices in the same snapshot as live group membership. Scoped filters name only groups explicitly granted view. Never expose upgrade runs through this view. Use `FIRMWARE_TEST_DB` only for a disposable socket-only `firmware_test` database.
- v3.4.0: Keep Backups → Coverage behind the same fleet-wide permission as History. Use a single read-only snapshot of current inventory, group memberships and retained backup metadata. Share the inclusive 24-hour rule with Dashboard and count latest failures separately. `COVERAGE_TEST_DB` is for a disposable, socket-only `coverage_test` database only.
- v3.4.0: Compare device imports by normalized host and SSH port, separately enforcing case-sensitive names. Never include passwords in previews, results or audit details. Recheck inside the inventory write lock and never update matching devices. Use `IMPORT_TEST_DB` only with a disposable socket-only `import_test` database.
- v3.3.0: Alert history keeps immutable channel IDs, types and allowlisted outcomes. Never infer delivery from current settings or return free text in diagnostics. Preserve personal inbox visibility. Use `DELIVERY_TEST_DB` only with a disposable socket-only `delivery_test` database and simulated transports.
- v3.3.0: Recurring Scheduler projections use authorized schedules and template jobs, not the runbook change calendar. Count upcoming starts in the viewer’s zone, keep recurrence on the scheduler clock and evaluate windows in their own zones. Only use `CALENDAR_TEST_DB` with a disposable socket-only `calendar_test` database.
- v3.3.0: Single and bulk device removal require an administrator's matching preview. Keep the confirmation atomic with audit and synchronized with device reservations. Only existing FK cascades remove related rows. Use `REMOVAL_TEST_DB` only for an isolated socket-only `removal_test` database.
- v3.3.0: Windows Preflight is a read-only snapshot, not authorization to update. Missing evidence must never yield READY. Keep exact version verification in Check and all maintenance safeguards in Update.
- v3.2.1: Verify the local Docker target before any engine calls or changes. Never switch contexts automatically, assume a familiar context name is local or reveal private target metadata.
- v3.2.0: Keep the Windows Check command read-only. Report bounded startup stages without relaying Docker output or HTTP bodies. Never stop a migrating container because a readiness check timed out. See docs/windows.md.
- v3.2.0: Personal dashboard actions are a read-only, permission-filtered projection. Apply all-target permissions before counts and pagination. Never run the inbox expiry sweep, inspect commands or start work from a dashboard read.
- v3.2.0: Compute monthly change counts and chronological pages using the same authorized local-date selection. Focus links locate the actual page of an authorized request. Do not derive calendar counts from History.
- v3.1.3: A local deadline blocks approval and release immediately but must never change review state. Let the server confirm expiry on the next inbox read.
- v3.1.2: Keep the first decision exclusive before the next render and through the inbox refresh. Simulate slow replies without delaying request recording.
- v3.1.1: Never allow cached inspection data alone to enable approval, release or the final start confirmation during a recheck.
- v3.1.0: Preview only authorized scheduled runbooks, never expose matching information through shared approval records or count hidden schedules. Window estimates are not reservations. The queue controls dispatch. Configuration runbooks are RouterOS-only.
- v3.0.0: Runbooks use reviewed, bounded setting templates only. Revalidate the exact target set and rendered plan on release and dispatch. Never infer topology, replay ambiguous writes or restore devices from a database backup. CHANGE_TEST_DB is only for a disposable local change_test instance. See docs/runbooks.md.
- v2.5.0: Only durable queue claims may start device work. Parent, targets and review or queue entries commit together. Never replay a lost prompt or an ambiguous operation. Check both transport paths. QUEUE_TEST_DB is for a disposable socket-only queue_test database. Keep both Docker Compose databases private and test the same built image before push.
- v2.4.0: Explicit access rows replace legacy operator access. Preserve empty grants on revocation and keep all scoped endpoints fail-closed. Each protected occurrence needs independent approval and requester release. Never write scripts or raw evidence into review audit details. GOVERNANCE_TEST_DB is only for an isolated local governance_test database.
- v2.3.0: Dashboard and inbox queries share authorized issue definitions. Read and acknowledgement state is per account. Keep health collection opt-in, read-only and bounded; do not retain raw device output. Use a disposable local health_test database for HEALTH_TEST_DB integration tests.
- v2.2.0: Smart Groups are shared admin-managed leaves. Personal template launches snapshot settings and reviewed target fingerprints. The coordinator alone finalizes managed jobs in both prompt modes. Preserve batch boundaries and never replay uncertain work. Use ROLLOUT_TEST_DB only with a separate disposable local rollout_test database; integration tests run the startup reaper.
- v2.1.0: grouped navigation, Ctrl/Cmd+K, bookmarkable device overviews, selection handoff and confirmed selective retries. The overview reads saved signals and filters job activity by owner. New retries must use original task snapshots, not group resolution, with an atomic claim and audit event. A connection retry must never replay a command after dispatch.
- v1.8.3 fix: docker-entrypoint.sh defensive migration now CREATE TABLE IF NOT EXISTS for `credential_profiles`, `device_reachability`, `saved_views` (+ their indexes) so drizzle-kit push doesn't hit an interactive rename prompt on upgrade from older releases (the prompt was offering to rename `session` → `credential_profiles`, blocking container start). Push also runs with `</dev/null` so any future prompt fails fast instead of hanging.
- v1.8.2 perf/fix: per-request `getCurrentUser` memoization (Symbol-keyed cache on `req`); CSRF middleware mounted under `/api` instead of globally; new `TRUST_PROXY_HOPS` env var (default 1 dev / 0 prod) for correct `req.ip` behind reverse proxies; credential profile route coerces empty-string integer fields to NULL.
- v1.8.0 hardening: SSH host-key TOFU pinning (`routers.ssh_host_key_fingerprint` + `makeHostKeyVerifier` in `api-server/src/lib/ssh.ts`), per-user terminal RBAC (`users.can_terminal`), CSRF middleware in `api-server/src/app.ts` requiring `X-Requested-With` on /api non-GET routes (frontend `customFetch` sets this automatically), session regenerate on login.
- v1.8.1 follow-ups: TOFU verifier wired into jump-host target connect (`connectViaJumpHost`) and `interactive-session.ts` (was missed in 1.8.0). TOFU persistence is now compare-and-set against `IS NULL`. Per-device terminal POST input switched to `customFetch` so CSRF doesn't 403 it. CSRF exempt path corrected to `/api/healthz`.
- Follows Semantic Versioning: MAJOR.MINOR.PATCH
  - PATCH (x.y.Z): minor fixes and optimizations
  - MINOR (x.Y.0): substantial fixes and minor new features
  - MAJOR (X.0.0): major feature additions or breaking changes
  - Pre-release: tagged as `-b1`, `-b2`, etc. (e.g., `1.1.0-b1`)
- Higher increments reset lower numbers to zero (e.g., `1.0.5` → `1.1.0`)
- All changes documented in `CHANGELOG.md`
- v3.17.0: The dashboard’s Overdue backups list uses the same order as Coverage’s overdue devices, in whole milliseconds, then name and ID, so change both together. Devices that were never backed up come after them by name, marked `neverBackedUp`, because their time is the date they were added. The inbox and every kind except backups, outages and drift stay newest first. The `COVERAGE_TEST_DB` and `HEALTH_TEST_DB` suites cover it.
- v3.17.0: The dashboard’s Outages list is ranked by the saved start of the open outage, then name and ID. `outageStartedAt` is null when the latest check failed but no open outage is saved. Those devices come last by name; never use the check time as a start. The `HEALTH_TEST_DB` suite covers it.
- v3.17.0: The dashboard’s Configuration drift list is ranked by the saved start of the current difference, then name, device ID and baseline ID. `incident_started_at` follows the same rule as `incident_revision`, so change both together. One check run saves one start for every difference it finds, so that devices tie and sort by name, while `checked_at` stays per device because the inbox sorts on it. Null means found before starts were saved; never add a default, a backfill or the check time. The `HEALTH_TEST_DB`, `SNOOZE_TEST_DB` and `BASELINES_TEST_DB` suites cover it.
- v3.17.0: The Configuration Drift page shows the same saved start as `driftStartedAt`, which only `publicResult` derives. History entries archived before the column existed lack the field, so they return null. The web app shows nothing when the field is missing, because an older API has not said that the start is unknown. The `BASELINES_TEST_DB` suite covers it.
- v3.17.0: Drift results outlive the device and its group membership, on purpose. The dashboard count, list and inbox therefore join `driftMembers`, which resolves each baseline’s group with `resolveRouterIds`, like the checks and the Drift page’s counts. Never delete results to hide them, and don’t write a second membership rule in SQL. Results with an unknown revision stay in the dashboard and inbox until the next check, although the Drift page does not count them. The `HEALTH_TEST_DB` suite covers it.
- v3.17.0: Outages and the device page share one stale limit, `isStaleCheck` in the web app’s `lib/utils.ts`. Membership comes from the last saved check, so never word a row as offline now. Keep the limit above the 5-minute check interval of the API’s reachability loop.
- v3.17.0: `lastCheckAt` in the fleet summary and the outages list is the newest saved check of any device, whatever its result. Null means that no check was ever saved and must never look healthy. The field is left out without devices, and an older API does not send it, so the web app says nothing then. The API sends only the time; the web app applies `isStaleCheck`. The `HEALTH_TEST_DB` suite covers it.
- v3.17.0: Coverage returns only `openBackup` (`none`, `waiting`, `running`) from `work_queue`, read in its one snapshot. Waiting uses the worker’s own `waiting` states. Interrupted is `none`. Count only `kind='backup'`; rollout and upgrade steps back up under their own kind. The browser refuses a page without the field, because silence would mean that nothing is waiting. After a start or an unknown outcome the page reads Coverage again, but never after a refusal. The `COVERAGE_TEST_DB` suite covers it.
- Unreleased: History and Coverage start backups only through `useBackupRequest` in the web app’s `hooks/use-backup-request.ts`, which holds the shared wording. Each page keeps its own outcome. In History an unknown outcome closes the Run Backup window, and a refusal keeps it open with its targets. Ignore clicks in a window that is fading out, because a fast reply can close it between the two clicks of a double click. History lists finished attempts only, and an unchanged configuration only moves **Last confirmed**, so the message must also name Coverage.
- Unreleased: The Run Backup window reads `GET /api/backups/open`, which shares `openBackups` and `inventoryMembership` with Coverage, so both pages agree on what is waiting or running. The reply covers the whole fleet with group IDs, and the browser matches it to the targets, so choosing targets needs no request. It only warns and never changes the targets or holds back Start Backup. A failed or incomplete read must say that it can’t tell. Do not read while the window’s own request is out, because its backups would look like earlier ones. The `COVERAGE_TEST_DB` suite also checks the group IDs against `resolveRouterIds`, which decides what a run contacts.
- Unreleased: Backups and firmware upgrades start only through `useSingleRequest` in the web app’s `hooks/use-single-request.ts`, which holds the 4xx rule and the one-request guard. `use-backup-request.ts` and `use-upgrade-request.ts` add the wording and decide which answer confirms a start. A `reviewId` confirms a submission for approval; a run confirms a start only if its device count fits the targets. An unknown outcome sends the administrator to Runs, so a list that failed to load must never say that there are no runs.
- Unreleased: Judge the age of a saved check with `isStaleCheck(checkedAt, serverTime)`, and pass the `serverTime` of the same reply, never the browser’s clock alone. Only an API that does not send it yet falls back to the local clock. A new reply with a check time must send `serverTime` from the API process’s clock, because the reachability loop stamps checks with that clock, not with the database’s. The inbox’s own `serverTime` is the database clock, for snoozes.
- Unreleased: Topology uses the same 15-minute stale limit, but the API decides it, because only the API knows whether an account may see a device’s health. Change `STALE_CHECK_MINUTES` in the web app’s `lib/utils.ts` and in the API’s `lib/orchestration/inventory.ts` together; `topology-health.test.ts` fails when they differ. Change plans pass the age from their runbook and never use this limit.

## Code Style

- All backend source files (routes, libs, DB schemas) have inline comments explaining purpose, logic, and non-obvious design decisions
- Skill file (`.agents/skills/docker-deployment/SKILL.md`) captures project-wide lessons: Docker pitfalls, DB optimization patterns, input validation, frontend performance, logo generation

## Docker

- `Dockerfile` — Multi-stage build (deps → build → production)
- `docker-compose.yml` — App + PostgreSQL with health checks
- `docker-entrypoint.sh` — Auto-runs DB migrations and seeds admin user on startup
- In production (`NODE_ENV=production`), the API server serves the frontend static files from `PUBLIC_DIR`
- Quick start: `docker compose up -d`
