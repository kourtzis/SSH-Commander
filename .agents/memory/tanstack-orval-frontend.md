---
name: TanStack v5 + orval hook gotchas
description: keepPreviousData removal and orval's explicit-queryKey requirement when passing query options
---

## TanStack Query v5
`keepPreviousData: true` was removed in v5. Equivalent behavior: `placeholderData: (prev) => prev`.

## orval-generated hooks
When passing a custom query-options object to a generated hook, you MUST also pass the generated
`queryKey` explicitly (import the matching `getGet...QueryKey(params)` helper).

**Why:** orval only injects the key automatically when you pass no options object; omitting it is a
type error, and hand-writing a key would silently break cache identity with the rest of the app.

## Server-adjusted page numbers
Only navigate to a server-adjusted page based on a fresh response.

**Why:** TanStack caches the answer under the *requested* page even when the server returned a different one. A cached redirect can make Next bounce indefinitely after a list shrinks and grows again.

**How to apply:** Discard inactive adjusted pages or force a fresh read before acting on the returned page. Test shrinking a filtered list, refilling it, then selecting Next within the normal cache lifetime.

## CSV download types
**Why:** A generated binary response type promises a Blob but the shared fetch wrapper infers text from `text/csv` and can strip the UTF-8 BOM.
**How to apply:** Pass the explicit blob response option through the generated request and test the bytes that reach the download link, not only the return type.

## Pages that compare saved times with the clock
Generated hooks must redraw after every refresh, even when the answer is identical. The generator config sets `notifyOnChangeProps: "all"` for this; keep it through generator upgrades.

**Why:** older generated hooks copied every result field, which made React Query redraw on each refresh. On 2027-01-01 a newer generator stopped doing that. A page left open would never have said that device checks had stopped, because each refresh returned the same data.

**How to apply:** for a warning that depends on the age of a saved time, test it with the page left open and an unchanged reply. A test that only opens the page misses this.
