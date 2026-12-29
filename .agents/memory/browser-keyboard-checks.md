---
name: Browser keyboard checks
description: Distinguish hosted keyboard input and simulated DOM order quirks from native-control regressions.
---
Do not add manual Space handlers to native controls on the basis of a missed toggle alone.

**Why:** The hosted Chromium tester has delivered a keydown with empty key and code for Space, followed by a correctly identified keyup. That sequence is inconclusive for native checkbox activation.

**How to apply:** Check the delivered key events and use the project's browser suite with real keyboard presses to distinguish an input delivery issue from an application bug.

Do not infer tab order from a comma-separated selector list in the mounted UI tests.

**Why:** This project's jsdom can return all enabled inputs before all enabled buttons in selector order rather than tree order, even when the first button precedes both inputs.

**How to apply:** Walk descendants in tree order and filter with `matches()` for DOM checks. Use a browser for the actual Tab sequence, especially for native date/time segments.

Check links with query strings by reading their actual `href` attributes.

**Why:** This project's simulated DOM has returned no match for an exact CSS attribute selector containing multiple query parameters even when the anchor had that exact destination.

**How to apply:** Select anchors by region or text first, then assert their full `getAttribute("href")` values, including query parameters.
