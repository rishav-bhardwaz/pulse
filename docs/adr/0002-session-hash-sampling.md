# 2. Sample by session hash, nested across kinds

Date: 2026-09-06 · Status: accepted

## Decision

`sampled(kind) = hash(session) < rate[kind]`. One hash for all kinds.

## Consequences

- A sampled session is complete: its vitals, errors and exposures can be
  joined. Random per-event sampling would leave fragments.
- Lower rates are subsets of higher ones: every session sampled for vitals at
  10% is among those sampled for errors at 100%.
- Rates can change per kind without re-randomising who is in.
