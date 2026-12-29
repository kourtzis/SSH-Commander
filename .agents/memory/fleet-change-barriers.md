---
name: Fleet change barriers
description: How to preserve safety when operations finish out of order or restart.
---
Treat a failed preparation as a durable stop shared by the whole rollout, not as a cancellation of the rows presently waiting.

**Why:** Other devices may still be preparing in parallel. A late success can otherwise requeue a change after the coordinator has already skipped all waiting devices. A repeated pre-check after an explicit operator retry, on the other hand, must not collide with the completed capture from an earlier attempt.

**How to apply:** Exercise both failure and stale-owner recovery with a second preparation still active. Preserve the first stop through finalization, including the interrupted disposition. Use a stable attempt identity across automatic sweeps and allow a new one only for explicit retries of read-only work.

Treat an operator pause as a scheduling hold, not a permission revocation.

**Why:** A claim can race a pause before any transport starts. Rejecting authorization on pause makes a recoverable hold look like a permanent failed rollout, while replay after device I/O is unsafe.

**How to apply:** Check both sides of the admission boundary. A paused unstarted ticket must free its slot. An admitted attempt must still validate permissions, review and expiry, without interpreting pause alone as lost permission.


For timing warnings, compare each scheduled request's pinned device set with the newly resolved proposal. Use one hour as the displayed planning estimate when no window is defined, not as a dispatch limit.

**Why:** Runbooks have no duration. Approval and queue delays are unknown, and silently re-resolving a saved request's Smart Groups would misrepresent the original scope.

**How to apply:** Keep forecasts advisory and viewer-specific. Never copy another operator's calendar evidence into a persisted proposal or a delegated review.
