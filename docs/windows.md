# Docker Desktop on Windows

Use Docker Desktop in **Linux containers** mode, the Docker Compose v2 or newer plugin, Git and Windows PowerShell 5.1 or PowerShell 7. Start Docker Desktop before running the commands. Keep the checkout and `.env` in a private, non-synced directory. Review the scripts before running them. These commands use the repository source build, not a prepublished image.

## Choose the local Docker target

`Install`, `Update`, `Backup`, `Restore`, `Check`, `Preflight` and scheduled database backups are for **this PC**. Before using Docker the helper checks its effective context and endpoint without connecting to the engine. It stops if the selection is remote, unknown, inconsistent or produces a Docker configuration warning. It does not create `.env`, build an image, copy data or switch contexts on a blocked run. After verification, each Docker command uses the same local endpoint even if the saved context changes in another terminal. Schedule Status and Disable do not contact Docker.

If the **Docker target** stage stops:

1. Open a PowerShell session dedicated to local maintenance. Remove conflicting shell overrides such as `DOCKER_HOST` and `DOCKER_CONTEXT` from that session, not your other workspaces. Do not put Docker connection, TLS, builder or extra Compose environment-file settings in the project's `.env`. Keep the original app settings and keys.
2. In Docker Desktop, confirm you intend to use **Linux containers on this PC**. Review `docker context ls` privately. It can show endpoint details; do not paste its output into a support request. If needed, explicitly select the local entry yourself, for example `docker context use desktop-linux` **only if that is your local Desktop context**. This changes the saved selection for other shells, too.
3. Retry `.\scripts\windows.ps1 Check` on an existing installation or `Install` for a fresh checkout. If Docker reports a client configuration warning, resolve it first. Do not bypass the check by renaming a context.

The helper accepts the standard local Docker Engine and Docker Desktop Linux named pipes on Windows. Linux checks support the standard local Docker sockets and the user's Docker Desktop socket. Context names alone do not establish locality. TCP (including localhost and forwarded ports), SSH, network pipes and nonstandard sockets are not accepted. A single host or context override must match the verified local selection. TLS or alternate Compose environment-file overrides make the target uncertain. Install, Update and Preflight also refuse explicit builder overrides.

## Fresh install

In PowerShell, clone your repository using the **Code → HTTPS** URL from GitHub. Replace `YOUR-GITHUB-URL` below. Don't put credentials in the URL.

```powershell
git clone YOUR-GITHUB-URL ssh-commander
cd ssh-commander
.\scripts\windows.ps1 Install -Port 3000
.\scripts\windows.ps1 Check
```

Install generates `.env` only if missing on a new machine. It refuses automatic generation when it detects existing Compose `pgdata` volumes. For a separate installation, prepare a distinct `.env` using `.env.example` and new independent random values. For a previous installation **use its original file**. Never regenerate the credential encryption key. Back up `.env` separately in a secure vault. Do not send `.env`, container logs or dumps in support requests. The local app defaults to `http://localhost:3000`, not a public network interface. PostgreSQL needs no host port. An existing `.env` controls the port, not `-Port`. Keep `SOURCE_COOKIE_SECURE=false` only for local HTTP; use HTTPS and secure cookies when exposed.

First login uses `admin` and the initial password you configured. Otherwise startup generates a password and prints the private file location in the container's seed log. Follow the first-login instructions in the README before recreating that container. There is no universal default password.

## What is startup waiting for?

`Install`, `Update` and `Check` name each stage and show elapsed seconds **since that stage started**. A new `+0s` line means the previous stage finished. Slow stages report progress about every 10 seconds. For example, this database took more than 10 seconds to become healthy:

```text
[Docker target +0s] Check
[Docker Desktop +0s] Check
[Docker Compose +0s] Check
[Configuration +0s] Check
[Database health +0s] Check
[Database health +10s] Still waiting...
[App port +0s] Check
[App health +0s] Check
[Image version +0s] Check
SSH Commander 3.15.0 ready at http://localhost:3000 (database healthy, HTTP healthy, image version verified).
```

**To check again without changing anything**, run `.\scripts\windows.ps1 Check` from the original checkout. It reads the configuration, service state, published port, local `/api/healthz` response and running image label. It never builds, starts or stops services, writes `.env`, makes a backup or repairs data. Failure returns a nonzero exit code. The script does not print private settings, Docker output, HTTP bodies or container logs.

### If a stage fails

Use the last stage and message to choose the next step. Limits apply to the **whole stage**, including a Docker command that stops responding. A timeout ends the local wait, not the running containers. Before another Install or Update, check Docker Desktop for work still in progress. Never remove the volume or regenerate keys to fix a delay.

| Stage | Limit | What to check |
| --- | --- | --- |
| Docker target | 15 s | [Choose a verified local context](#choose-the-local-docker-target). Clear conflicting overrides and resolve Docker client warnings. |
| Docker Desktop | 60 s | Start Desktop, select Linux containers and confirm the intended Docker context. A missing CLI or Windows engine is reported separately. |
| Docker Compose | 15 s | Enable or update the Compose plugin. A working Docker engine alone is not enough. |
| Configuration | 30 s | Use the original checkout, project name and `.env`. If the database container is missing, confirm the project and original volume before doing anything else. |
| Port availability / App port | 15 s each | Free the configured port if busy. If the published port differs, compare the app mapping in Desktop with `APP_PORT` and check for a shell override. Do not widen the binding. |
| Image build | 30 min | Check disk space and network access to the package and image registries. A failed build does not replace the running app. |
| Database start | 5 min | The first PostgreSQL image download can take time. Check network access and Docker Desktop resources. |
| Database health | 90 s | **Starting** can mean initialization or recovery; let it finish. **Unhealthy** means Docker's PostgreSQL check is failing; check disk space and container status. A stopped database is reported separately. |
| Maintenance checks / Pre-update backup | 60 s / 30 min | Let active work finish. Check database access and space for a verified dump before retrying. Do not rely on a partial dump. |
| App start | 2 min | Check the app and database containers and any port conflict. The service may have started even if the Docker command timed out. |
| App health | 3 min | Startup runs migrations and seeding **before** HTTP responds. Leave the app running and retry `Check`. If it keeps failing, check container status, resources and the loopback port. |
| Image version | 15 s | A healthy app can still be the wrong version. A mismatch fails immediately. Confirm `VERSION` in this checkout and schedule `Update` after draining work. |

Install and Update include extra stages not shown by Check. A standalone `Backup` or `Restore` does not impose a startup deadline on copying data or switching databases. These timings describe the **local Docker Desktop installation**, not a hosted database.

## Check update readiness

From the original GitHub checkout, run this **read-only** check before committing to downtime. It does not pull code, change configuration, build images, start or stop services, copy files, create a dump, write to PostgreSQL or launch Update.

```powershell
.\scripts\windows.ps1 Preflight
$LASTEXITCODE
```

Read the checklist and the final result. For automation, run the script with `powershell.exe -NoProfile -File .\scripts\windows.ps1 Preflight` or `pwsh -NoProfile -File .\scripts\windows.ps1 Preflight` and use the process exit code.

| Result | Exit | Next step |
| --- | --- | --- |
| **READY** | 0 | No blockers observed. Read warnings, confirm backup and key custody, and check for imminent scheduled work. Start Update separately when ready. |
| **BLOCKED** | 1 | A prerequisite failed, work is active, or estimated space is insufficient. Resolve the blocker and retry. Early failures leave later checks unknown. |
| **UNKNOWN** | 2 | Required evidence could not be confirmed. Do not assume it is safe. Investigate the indicated check and retry. |

A blocker takes priority over missing evidence. `[WARN]` is advisory: a different running version is expected after pulling a release, and a recent file does not establish that it can be restored. `Check` remains strict about the version **after** Update.

**What the checks can tell you:**

- **Project and services:** Preflight uses the [same target and health checks](#if-a-stage-fails) as Check. It allows 15 seconds for source prerequisites: required files and setting names, the original Compose working folder and file reported by both containers, and a volume at PostgreSQL's data directory. Missing or mismatched project evidence stops the check. This does not prove key correctness or volume contents.
- **Backup evidence (10 seconds):** Looks for a nonempty, non-linked `.dump` in `private-backups` whose last modification time is within the past 24 hours. Old, future-dated, empty or missing files are not evidence. File age alone proves neither origin nor integrity. Run `Backup` separately if necessary and periodically [verify a restore](#restore-safely).
- **Backup space (15 seconds):** Estimates one dump as 125% of the current PostgreSQL database size plus 64 MiB, rounded up. Compares this estimate separately with free space on the local destination drive and the database container's temporary filesystem. This is not a reservation, a write-access test or a guarantee: storage may be shared, compression varies and the image build needs additional space. Unmeasurable storage is unknown.
- **Active operations (15 seconds):** Checks running batches and upgrades, active queue work including terminals, and changes in checking, backup, execution or verification. Missing tables on older releases or unreadable status are unknown, not zero. Results are a snapshot; queued or scheduled work can start later. Update retains its own checks.

## Update and backup

Older source installations without `APP_BIND` retain their existing LAN binding; set `APP_BIND=127.0.0.1` to restrict access to this PC. The source build continues to override old `COOKIE_SECURE` values for HTTP. Set `SOURCE_COOKIE_SECURE=true` only when using HTTPS. Production Compose uses `COOKIE_SECURE=true` for HTTPS. If using Production Compose on a trusted plain-HTTP installation, set `COOKIE_SECURE=false` before starting or login will loop.

Keep the **original folder, Compose project name, `.env` and volume**. Don't set conflicting environment variables in your shell. Drain active work and close terminals before updating. Avoid an imminent scheduled run. Do not run `docker compose down -v`. If you renamed the checkout, recover the original project name before continuing. If your containers were removed but the volume is present, first reattach the original project with its original settings.

Run one step at a time. Stop on any error. Back up and pull the source first:

```powershell
.\scripts\windows.ps1 Backup
git pull --ff-only
.\scripts\windows.ps1 Preflight
```

Review the [readiness result](#check-update-readiness) before proceeding. Only after **READY**, and during the intended maintenance window:

```powershell
.\scripts\windows.ps1 Update
.\scripts\windows.ps1 Check
```

Update builds a local image tagged with `VERSION`, creates a unique custom-format PostgreSQL dump and checks the running image label and HTTP health. `Backup` creates another dump without rebuilding. The `private-backups` folder is excluded from Git, Docker builds and deployments. The dump is **not encrypted** and does not contain your `.env`. Store an encrypted off-host copy and the matching keys separately. Periodically verify a restore. Restore only trusted dumps.

## Schedule database backups

This is optional for an **existing GitHub source installation on Windows**. It protects the PostgreSQL database containing users, jobs and app settings. The app's device backups do not do that. Install and Update never register a Windows task. Keep doing the separate [manual backup before updates](#update-and-backup); Preflight checks `private-backups`, not this external folder.

Use the original private checkout and the same signed-in Windows account that operates Docker Desktop. Run PowerShell normally, **not as SYSTEM**. The account needs access to Docker, its private local application data, the checkout and Task Scheduler. The task runs Windows PowerShell 5.1 without profiles or prompts, at limited privileges, using the existing interactive logon. No password is saved and no execution policy is bypassed. Use only a trusted checkout that other users cannot modify. Review changes before pulling updates: future runs execute the script from this folder.

**Before enabling:** check `Get-ExecutionPolicy -List` and `Get-ExecutionPolicy` in a fresh, normal **Windows PowerShell 5.1** window opened from Start. Its effective policy must allow these trusted scripts. A successful test in PowerShell 7 or with a process-only exception does **not** establish this. If 5.1 is Restricted or requires signed scripts that you don't have, stop and consult your administrator. Do not bypass policy. Use the same Windows account for every step. The helper compares the registered account's Windows security identifier, not just its display name. An ambiguous account is refused.

1. Choose a quiet daily **local** time (`HH:mm`, 24-hour clock). The trigger uses local wall time, not a fixed UTC offset, so the selected hour stays the same across seasonal time changes. Check the proposed destination and permissions; Preview does not register a task, create a folder or dump the database.

   ```powershell
   .\scripts\windows.ps1 BackupSchedule -Mode Preview -At 02:00
   ```

2. Run a real test backup **before enabling**. This creates the private folder as needed and a new dump, without registering or changing a task.

   ```powershell
   .\scripts\windows.ps1 BackupSchedule -Mode Test
   .\scripts\windows.ps1 BackupSchedule -Mode Status
   ```

3. Check the completed file privately and [verify a separate restore](#restore-safely). Use the trusted external `.dump` path with `Restore -File`, **without `-Activate`**. A test backup never starts a restore. Only when ready, opt in:

   ```powershell
   .\scripts\windows.ps1 BackupSchedule -Mode Enable -At 02:00
   .\scripts\windows.ps1 BackupSchedule -Mode Status
   ```

4. Check Status after the first scheduled time and regularly thereafter. To stop future runs, including before moving the checkout, changing the time or doing maintenance:

   ```powershell
   .\scripts\windows.ps1 BackupSchedule -Mode Disable
   ```

   Disable leaves the task disabled, keeps every file and lets any current run finish. Wait for it to finish before maintenance. To change the time, disable first, preview the new time, then enable it. A different or modified task using the same name is not overwritten. Status and Disable work without Docker running.

**Storage and keys.** Preview shows the folder under `%LOCALAPPDATA%` with an installation-specific suffix. Paste that location into File Explorer on this PC. The folder must be outside the checkout on fixed local storage, without junctions, links or sync. The helper creates it with inheritance off and access restricted to the current account and SYSTEM. It refuses unexpected permissions rather than rewriting them. It never uploads or prunes files. Monitor free space and keep encrypted off-host copies. **Dumps are unencrypted and do not include `.env`.** Keep the matching original `.env` separately in a secure vault. Without the original credential encryption key, restoring PostgreSQL will not recover usable stored device credentials.

**When it runs.** The PC must be awake, the account signed in, the task permitted by Windows power settings, Docker Desktop available in Linux mode, and the existing `db` healthy. There is no wake, catch-up or automatic retry. Avoid times that the local clock skips or repeats. The task does not need the app container to be running. It never starts services or changes the active database. It verifies the local Docker target, source project, volume, required setting names and space on both drives. A test and scheduled run share a per-checkout lock. Task Scheduler ignores a second instance and limits each run to 40 minutes.

**Evidence and failures.** A run stages a unique PostgreSQL custom-format dump in the verified container, reads its contents list and payload without restoring, then compares the local copy against the container's SHA-256 checksum. The archive stage is limited to 30 minutes, plus a short cleanup window. Only a verified copy is renamed to `.dump`; never restore a `.dump.partial`. Status distinguishes the last scheduled result from the latest completed file timestamp (UTC, including Test). File times are evidence, not proof that the backup still works. Status does not print personal paths, keys or dump contents. Check for missed runs even after a success.

| Exit | Meaning |
| --- | --- |
| 0 | Requested action succeeded. Only Test or the scheduled Run creates a dump. |
| 1 | Invalid options or unexpected failure. |
| 2 | Another run holds the lock or the lock is unavailable. |
| 3 | Check private storage, permissions and space on both the PC and Docker Desktop. |
| 4 | Check Docker context, project ownership, original settings and existing database health. |
| 5 | Dump, archive check, copy or cleanup failed. Keep previous backups. |
| 6 | Check task ownership, registration, account and time. `Run` is reserved for the enabled task. |

For an unconfirmed result, check Windows Task Scheduler privately. Never send task arguments, paths, `.env`, database files or raw logs in a support request.

## Restore safely

```powershell
.\scripts\windows.ps1 Restore -File .\private-backups\YOUR-FILE.dump
```

This creates a **separate database** in the current Postgres volume, restores in a single transaction and checks users and job tables. It does not switch the app, modify the source dump or verify your encryption key. Ensure enough disk space and verify the matching key separately. Each verification leaves a named database for inspection. Remove expendable copies only after review.

**Disaster recovery only:** A switch replaces what everyone sees with the dump, including accounts and permissions. Changes since that backup won't appear. Restrict access, check the image is compatible with the dump, verify the matching `.env`, stop other clients and reconcile unfinished operations first. To activate a verified backup, explicitly run:

```powershell
.\scripts\windows.ps1 Restore -File .\private-backups\YOUR-FILE.dump -Activate -ConfirmRestore SWITCH-DATABASE
```

The script restores a new copy, checks for unfinished work, refuses to activate outstanding change reviews or executions, pauses scheduled runbooks and disables schedules, monitoring, scheduled backups and automatic output retention **in the copy only**. It records both PostgreSQL database IDs, stops the app, backs up the current database and renames it instead of dropping it. On success, the script confirms `mikromanager` is the restored copy before starting the app and checking health and version. It keeps the original as `previous_…`.

### If activation fails

A failed switch returns a nonzero exit code **even if the original database is back in service**. The verified `restore_…` message alone does not mean the switch succeeded.

| Message | What to do |
| --- | --- |
| Pre-switch backup or original database rename failed | The script does not try to promote the copy. If it confirms the original ID at `mikromanager`, it requests an app restart. Run `Check` before resuming work. Do not rely on a partial backup. |
| Restored database rename failed | The script tries to rename `previous_…` back to `mikromanager` once. It requests a restart only after confirming the original ID. Run `Check` if the original was confirmed. The original's automation settings still apply. |
| Rollback failed, or the active database cannot be confirmed | **Keep the app stopped.** Do not retry activation or start the app. Preserve the volume, dumps and original `.env`. Give the reported database names to your database administrator to identify the original and restored copies and verify which one is named `mikromanager` before restarting. `Check` alone cannot establish database identity. |

A failed health check **after** the switch does not roll back automatically. Keep access restricted until recovery is verified. Inspect users, access, approvals, device identities, encrypted profiles and automation settings before allowing operations again. A database restore is not a router rollback.

## Verification and publishing

`node scripts/check-release.mjs` checks all version markers and changelog dates. With Node.js 24, run `node scripts/test/windows-startup.mjs (Get-Process -Id $PID).Path` in PowerShell to simulate Docker and HTTP responses in a temporary directory. Run `node scripts/test/windows-backup.mjs (Get-Process -Id $PID).Path` for simulated Task Scheduler and backup checks. The tests shorten the waits in a private copy and do not need Docker or your `.env`. Use only simulation to rehearse activation, including backup, rename and rollback failures.

The Docker workflow checks Windows PowerShell syntax and runs simulations on Windows PowerShell 5.1 and PowerShell 7. Both also check real folder permissions and register, inspect, disable, reschedule and remove a uniquely named help-only task on a disposable Windows runner. No real backup task is registered. A disposable Linux Docker runner then checks install, persisted upgrade, isolated restore and image labels. Only an eligible push to `master` can publish the tested image. For a Windows smoke test use a disposable Windows checkout and Docker Desktop, run Install, Update and isolated Restore **without activation**, restart Docker Desktop and confirm the retained account and a harmless saved setting. Never use production volumes for this check.
