# Navigation browser checks

From the repository root with Node 22 and pnpm 10:

```sh
pnpm install --frozen-lockfile
pnpm --filter @workspace/mikro-manager exec playwright install chromium
pnpm --filter @workspace/mikro-manager test:navigation
```

The runner starts its own loopback-only Vite server on port 4183. Leave that port free. Add `--project=phone` to the last command to isolate the drawer checks. Tablet and desktop deliberately skip the drawer-only tests. On Linux, use `install --with-deps chromium` if browser system libraries are missing.

The tests use isolated admin and operator API fixtures, not real sessions. They exercise the navigation UI, not backend authorization or SSH connections. GitHub Actions runs the checks on relevant pull requests or through **Navigation browser checks → Run workflow**.
