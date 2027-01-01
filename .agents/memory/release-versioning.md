---
name: release version markers
description: All the places a SSH Commander version number must be bumped for a release
---

Follow the Versioning checklist in `replit.md` for every roadmap release. Verify the feature first. Include the preview app even if it has no feature changes. Internal library versions are intentionally independent.

**Why:** The root version file has gone stale before. The app and container read different markers and can report different versions to operators.

**How to apply:** Check all release markers and both changelog dates together before completing each milestone. Updating the version is not permission to publish or tag.

## A release on GitHub is not yet a published Docker image

After a release is pushed, read the GitHub build and the newest tag on Docker Hub before saying it is published. Every push to `master` publishes again under the version in the root version file, so later merged work replaces the image of an existing version.

**Why:** on 2027-01-01 Docker Hub was still at 3.2.1, because every build since 2026-12-29 had stopped in the simulated Windows tests. Nobody had noticed.

**How to apply:** PowerShell can take over 20 seconds to start on GitHub's Windows machines, so give those tests long limits. When Docker Hub is several versions behind, also test the database upgrade from the version that is published there.
