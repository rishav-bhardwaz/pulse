# 5. The server's flag values are final

Date: 2026-10-01 · Status: accepted

## Decision

Rollouts are deterministic (hash of flag and subject) and identical on server
and client. The server evaluates flags per request and inlines them; the
client treats bootstrap values as authoritative for the page view.

## Consequences

- No flash of the default variant, verified in Chromium by recording every
  value the element ever shows.
- A provider update applies from the next navigation, not mid-page (opt in
  with `live`).
- Exposure is logged when a variant is read for rendering, so experiment
  populations contain only users who saw a variant.
