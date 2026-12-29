# Navigation browser checks

From the repository root with Node 22 and pnpm 10:

```sh
pnpm install --frozen-lockfile
pnpm --filter @workspace/mikro-manager exec playwright install chromium firefox webkit
pnpm --filter @workspace/mikro-manager test:navigation
```

The runner starts its own loopback-only Vite server on port 4183. Leave that port free. On Linux, use `install --with-deps chromium firefox webkit` if browser system libraries are missing.

Each engine runs at phone (390×844), tablet (768×1024) and desktop (1440×900) sizes. Phones test both tapping the menu and opening it with the keyboard. At 768px and above, the sidebar stays open even on a touchscreen, so only the drawer-specific checks are skipped. WebKit covers Safari's browser engine, not the Safari app or a physical iPhone.

To check just the touch-sized WebKit project, append `--project=webkit-phone` to the test command. The corresponding Firefox project is `firefox-phone`; Chromium keeps the original `phone`, `tablet` and `desktop` names.

The tests use isolated admin and operator API fixtures, not real sessions. They exercise the navigation UI, not backend authorization or SSH connections. GitHub Actions runs the checks on relevant pull requests or through **Navigation browser checks → Run workflow**.
