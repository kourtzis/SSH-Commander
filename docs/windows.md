# Docker Desktop on Windows

Use Docker Desktop in **Linux containers** mode, Docker Compose v2 with `--wait`, Git and Windows PowerShell 5.1 or PowerShell 7. Start Docker Desktop and wait for its engine to be ready. Keep the checkout and `.env` in a private, non-synced directory. Review the script before running it. These commands use the repository source build, not a prepublished image.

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

## Update and backup

Older source installations without `APP_BIND` retain their existing LAN binding; set `APP_BIND=127.0.0.1` to restrict access to this PC. The source build continues to override old `COOKIE_SECURE` values for HTTP. Set `SOURCE_COOKIE_SECURE=true` only when using HTTPS. Production Compose uses `COOKIE_SECURE=true` for HTTPS. If using Production Compose on a trusted plain-HTTP installation, set `COOKIE_SECURE=false` before starting or login will loop.

Keep the **original folder, Compose project name, `.env` and volume**. Don't set conflicting environment variables in your shell. Drain active work and close terminals before updating. Avoid an imminent scheduled run. Do not run `docker compose down -v`. If you renamed the checkout, recover the original project name before continuing. If your containers were removed but the volume is present, first reattach the original project with its original settings.

```powershell
.\scripts\windows.ps1 Backup
git pull --ff-only
.\scripts\windows.ps1 Update
.\scripts\windows.ps1 Check
```

Update builds a local image tagged with `VERSION`, creates a unique custom-format PostgreSQL dump and checks the running image label and HTTP health. `Backup` creates another dump without rebuilding. The `private-backups` folder is excluded from Git, Docker builds and deployments. The dump is **not encrypted** and does not contain your `.env`. Store an encrypted off-host copy and the matching keys separately. Periodically verify a restore. Restore only trusted dumps.

## Restore safely

```powershell
.\scripts\windows.ps1 Restore -File .\private-backups\YOUR-FILE.dump
```

This creates a **separate database** in the current Postgres volume, restores in a single transaction and checks users and job tables. It does not switch the app, modify the source dump or verify your encryption key. Ensure enough disk space and verify the matching key separately. Each verification leaves a named database for inspection. Remove expendable copies only after review.

**Disaster recovery only:** A switch replaces what everyone sees with the dump, including accounts and permissions. Changes since that backup won't appear. Restrict access, check the image is compatible with the dump, verify the matching `.env`, stop other clients and reconcile unfinished operations first. To activate a verified backup, explicitly run:

```powershell
.\scripts\windows.ps1 Restore -File .\private-backups\YOUR-FILE.dump -Activate -ConfirmRestore SWITCH-DATABASE
```

The script restores a new copy, checks for unfinished work, refuses to activate outstanding change reviews or executions, pauses scheduled runbooks, disables schedules, monitoring, scheduled backups and automatic output retention in the copy, stops the app, backs up the current database and renames it instead of dropping it. It retains `previous_…` and attempts to reverse the rename if the switch fails. A failed health check after the switch does **not** roll back automatically. Keep the app offline until recovery is verified. Inspect users, access, approvals, device identities, encrypted profiles and automation settings before allowing operations again. A database restore is not a router rollback.

## Verification and publishing

`node scripts/check-release.mjs` checks all version markers and changelog dates. The Docker workflow checks Windows PowerShell syntax and runs install, persisted upgrade, isolated restore and image-label checks using PowerShell on a disposable Linux Docker runner. Only an eligible push to `master` can publish the tested image. For a Windows smoke test use a disposable Windows checkout and Docker Desktop, run the commands above, restart Docker Desktop, confirm the retained account and a harmless saved setting, and test the explicit switch only against disposable data. Never use production volumes for this check.
