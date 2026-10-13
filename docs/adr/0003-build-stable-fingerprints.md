# 3. Fingerprints exclude everything a build changes

Date: 2026-09-19 · Status: accepted

## Decision

Fingerprint = hash(type, normalised message, top five frames by normalised
file and unminified function name). No line or column numbers, no content
hashes (hex or base64url), no build ids, no origins, no minified names.

## Consequences

- One bug is one group across deploys, browsers and CDNs; the e2e suite checks
  the same bug in two builds yields the same fingerprint.
- Two different bugs in one minified function with the same message can share
  a group. Server-side symbolication can split them later; the reverse
  (merging groups split by line numbers) is much harder.
