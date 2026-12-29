---
name: release version markers
description: All the places a SSH Commander version number must be bumped for a release
---

Follow the Versioning checklist in `replit.md` for every roadmap release. Verify the feature first. Include the preview app even if it has no feature changes. Internal library versions are intentionally independent.

**Why:** The root version file has gone stale before. The app and container read different markers and can report different versions to operators.

**How to apply:** Check all release markers and both changelog dates together before completing each milestone. Updating the version is not permission to publish or tag.
