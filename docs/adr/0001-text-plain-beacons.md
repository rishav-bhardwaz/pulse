# 1. Beacons are text/plain, sent with sendBeacon on hide

Date: 2026-09-03 · Status: accepted

## Context

Analytics sent at the end of a page's life are the most valuable (CLS, INP,
final error counts) and the easiest to lose. A JSON `fetch` to another origin
needs a CORS preflight, and the preflight does not survive the page going away.

## Decision

Send `text/plain` bodies - a CORS-safelisted type with no preflight - by
`fetch` with `keepalive` while the page lives and by `sendBeacon` from
`visibilitychange`/`pagehide`. Never use `unload`/`beforeunload`.

## Consequences

- The collector parses JSON from a text body.
- Batches stay under 60 kB to fit the shared keepalive budget.
- Pages stay eligible for the back/forward cache.
