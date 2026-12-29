---
name: Drift comparison usability
description: Why value masking should preserve useful setting context without changing incident identity.
---
Keep the viewer’s redacted comparison separate from the evidence that determines whether two device findings are the same incident.

**Why:** Line numbers alone refer to normalized, filtered exports that operators cannot inspect in the drift view. Counts alone don’t tell them which setting to fix. Changing the comparison evidence just to add display context can also reset an administrator’s acknowledgement or snooze.

**How to apply:** Preserve recognizable sections and setting names with values hidden. Check a case where the section header is outside the patch context and verify an existing reminder survives an unchanged result across an upgrade.
