---
name: api-zod is orval-generated
description: Where @workspace/api-zod schemas come from and how to add request-body validation
---

`@workspace/api-zod` is NOT hand-written — it is orval-generated from the OpenAPI
spec in `lib/api-spec` (`pnpm --filter @workspace/api-spec run codegen`). Schemas
like `CreateGroupBody`/`AddGroupMemberBody` come from `./generated/api`.

**Rule:** to add request-body validation for a route, either (a) extend the
OpenAPI spec in `lib/api-spec` and regenerate, or (b) for surgical/local cases,
define an inline zod schema in the route file. zod is the catalog version
(4.x since 2027-01-01). `zod` and `zod/v4` are now the same API; keep using
`zod/v4` in route and schema files.

**Why:** hand-adding a name to `@workspace/api-zod` gets blown away on the next
codegen run. T7 (validating POST/PUT /credentials and PUT /groups/:id/move) used
inline zod schemas to avoid touching the codegen pipeline.

**How to apply:** any package that imports `pg` types (e.g. `PoolClient`) needs
`@types/pg` in its OWN devDependencies — it is not inherited from `lib/db`. Also
note `Awaited<ReturnType<typeof pool.connect>>` resolves to `void` because pg's
`connect` is overloaded (the callback overload wins); import `PoolClient` from
`pg` instead.

## Generated request bodies

Prefer a named component schema with a distinct name for a new JSON request body.

**Why:** An inline object can produce the same exported name for Orval's request type and its Zod parser. Generation succeeds but the combined package then fails with TS2308.

**How to apply:** Reference the named component from the operation and check the shared library build after regenerating.

## Mixed path and query parameters

For new filtered reads, prefer a query-only selection if the resource identifier and paging filters would otherwise mix path and query parameters.

**Why:** This Orval configuration can name both the path parser and the generated query type `OperationIdParams`, causing TS2308 in the shared barrel even though generation succeeded.

**How to apply:** Keep published paths stable. Check the shared build for name collisions after introducing either kind of parameter on a route that already has the other.

## Wire timestamps and generated validators

Do not combine the generated Zod objects with `zod/v4` fields via `.extend()`.
**Why:** The generator maps date-time to `Date`, while the wire carries strings. Converting to JS dates can silently lose microsecond boundaries.
**How to apply:** Validate a precision-sensitive timestamp as an offset-bearing string in a single strict v4 schema and bind the validated string directly to PostgreSQL. Use generated response validators for Date-valued outputs.

## A failed generation empties the generated folders

**Why:** Orval cleans its output folders before it validates the spec. One YAML mistake, such as an unquoted comma inside `{ description: … }`, shows up as hundreds of deleted files.

**How to apply:** Read the validation error, fix the spec and generate again. The files come back; don't restore them by hand. Then check that the diff holds only the intended contract change.

## Whole numbers and generator upgrades

A field the spec calls `integer` must hold a whole number, in requests and in every reply the server parses. Declare averages, percentages and anything calculated as `number`.

**Why:** since the generator upgrade on 2027-01-01 it writes `zod.int()` instead of `zod.number()`. A decimal in a parsed reply now fails the whole request.

**How to apply:** after a generator or zod upgrade, load the old and new generated files side by side, turn each schema into JSON Schema and compare them. Thousands of changed lines came down to this one rule. Set the React Query version in the generator config, because the client package does not install it and the generator would write hooks for an older one.
