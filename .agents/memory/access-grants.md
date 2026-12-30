---
name: Access grants outlive devices
description: Why a limited account can hold permissions while it has no devices
---

Do not treat an account's list of permissions as proof that it has devices.

**Why:** deleting a device removes its records but leaves the direct grants that name it. The account's effective permission list does not check that the device still exists, so it stays non-empty while the assigned device list is empty. A completion review on 2026-12-31 caught an empty-state message that relied on the permission list alone.

**How to apply:** for any "nothing assigned" state, use the device list the server returned as well. Give tests a fixture with permissions and no devices, not only one where both are empty.
