# 4. Recover from skew on the next navigation, at once after a chunk error

Date: 2026-09-26 · Status: accepted

## Context

Reloading as soon as a new deployment is detected loses form input and
scroll position. Never reloading leaves users on a build whose chunks are gone.

## Decision

Mark the tab stale; turn its next navigation into a full page load, which the
user perceives as a slightly slower navigation. Reload immediately only when a
chunk has already failed. Guard: one reload per target deployment per ten
minutes.

## Consequences

- Users are moved to the new build at a moment they chose to leave the page.
- A broken deploy cannot cause a reload loop; the suppressed reload is reported.
