---
name: mikro-manager fetch() BASE_URL slash gotcha
description: Recurring class of bug where fetch URLs in the web app break depending on whether baseUrl keeps or strips its trailing slash.
---

# BASE_URL slash gotcha in mikro-manager fetch calls

`import.meta.env.BASE_URL` always ends in a slash (`/` in dev, `/<slug>/` in prod). The codebase
uses TWO inconsistent local conventions, sometimes in the same file/scope:

- `const baseUrl = import.meta.env.BASE_URL || "/";` (slash kept) → must write `` `${baseUrl}api/...` ``
- `const baseUrl = (import.meta.env.BASE_URL || "/").replace(/\/$/, "");` (slash stripped) → must
  write `` `${baseUrl}/api/...` ``

Mixing them silently breaks requests:
- stripped baseUrl + `api/...` → dev produces a **relative** URL (`api/...`, resolved against the
  current page path) and prod produces `/<slug>api/...` (missing slash). Both 404.
- slash-kept baseUrl + `/api/...` → `//api/...` (protocol-relative) in dev.

**Why:** `pages/jobs/detail.tsx` defines the stripped form at component scope but some inner
handlers re-declare the slash-kept form locally — easy to grab the wrong one. The parked-task
bulk buttons (`respond-all`, `abort-all`) were broken this way while per-device + interactive
respond happened to be correct.

**How to apply:** prefer a single shared helper (e.g. `apiUrl(path)`), and when editing fetch
calls in mikro-manager, check which `baseUrl` variant is actually in scope before adding/removing
the leading slash. Grep `${baseUrl}api/` vs `${baseUrl}/api/` to spot mismatches.

## Free text in the address

**Why:** Wouter's `useSearch` runs `decodeURI` before the page parses the query, so text is decoded twice. A search for `50%2B` comes back as `50+`, although ordinary words pass.

**How to apply:** Read user-typed text from the raw address, with `useSearch` from `wouter/use-browser-location` or `window.location.search`. Numbers and fixed option names are safe either way. Test with a percent sign followed by two hex digits.

## New tabs

**Why:** The installed Wouter `Link` intercepts unmodified clicks even with `target="_blank"`. A link can have the expected href and target in the DOM yet discard the current page and its in-memory work.

**How to apply:** When another tab must open, use a native anchor with the app base prefix and `rel="noopener noreferrer"`. Keep normal same-tab navigation on Wouter.
