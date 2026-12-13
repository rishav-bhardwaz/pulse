# Changelog

## 1.2.1 - 2026-12-13

- `pulse-collector`: `vitalsReport` and `errorsReport` without `until` no
  longer drop the newest events. The end defaulted to "now" with an exclusive
  bound, so events stamped in the same millisecond - or by a collector whose
  clock runs slightly ahead - were left out (found by an intermittent CI
  failure).

## 1.2.0 - 2026-12-13

- `@riszzav/pulse`: the whole platform in one install. Client, vitals,
  errors, skew and flags at the root; `react`, `next`, `next/client`,
  `collector`, `budgets` and `testing` as subpaths; the `pulse-budgets` CLI
  included. Each part is still published on its own.
- `react` and `next` are optional peers, so npm installs them only if the app
  depends on them.
- Packages are published to npm under `@riszzav`.

## 1.1.0 - 2026-12-13

- `pulse-react`: `createFlagHooks(FLAGS)` returns `useFlag` and `useFlags`
  bound to your definitions - `useFlag("checkout")` is typed
  `"classic" | "one-page"`, a misspelt flag or variant fails to compile, and
  without a flags client it returns the flag's own default. The generic
  `useFlag` is unchanged.
- `pulse-flags`: `flagsPlugin` is generic, so a typed `Flags` client is
  accepted without a cast.

## 1.0.0 - 2026-10-15

First stable release. The public API, the wire format and the Postgres table
are covered by semantic versioning (see the README's Stability section);
`test/api.test.ts` pins every entry point.

- CI runs the compiled server-side packages on Node 22 and 24.

## 0.9.0

- Docs: README, architecture, adoption guide, decision records, package and
  example readmes.

## 0.8.0

- `pulse-collector`: `postgresSink` (one statement per batch, BRIN-indexed
  time, partial indexes for vitals and errors), `vitalsReport` (p75 per route,
  per device class) and `errorsReport` (by fingerprint: occurrences, sessions,
  releases).
- `pulse-skew`: chunk load errors caught by React error boundaries now trigger
  recovery too; one failure seen by several handlers recovers once.
- `pulse-errors`, `pulse-budgets`: Rollup/Vite base64url content hashes are
  recognised, so fingerprints and budget rows stay stable across deploys
  (found by the new end-to-end suite).
- `examples/shop`: Vite + React 19 app using every plugin, served as two
  deployments; Playwright tests in Chromium for vitals and LoAF attribution,
  error boundaries and fingerprints across deploys, skew recovery, and
  flicker-free flags.

## 0.7.0

- `@riszzav/pulse-budgets`: `pulse-budgets size` measures build output
  as a CDN serves it (gzip 9, brotli 11), per file or in total, fails on
  limits and on growth against the base branch's report, matches hashed
  chunks across builds, and writes a PR-comment table. `pulse-budgets vitals`
  fails when a route's field p75 is over budget, ignoring routes with too few
  samples to judge.

## 0.6.0

- `@riszzav/pulse-react`: `PulseProvider`, `ErrorBoundary` (reset by
  button or `resetKeys`, named boundaries, component stacks),
  `reactRootErrorHandlers` for React 19's `onCaughtError`, `onUncaughtError`
  and `onRecoverableError` (hydration mismatches), `useFlag`,
  `useRouteTemplate`, `useTrack`.
- `@riszzav/pulse-next`: `withPulse` (Next's `deploymentId`, the id in
  the client bundle and on every response), `PulseNextRoute` (App Router
  params to route templates), `pulseCollectorRoute`, `pulseVersionRoute`,
  `flagBootstrap`.

## 0.5.0

- `@riszzav/pulse-flags`: typed flag definitions; deterministic rollout
  buckets that the server and the browser compute identically, so SSR can
  bootstrap the page with no flash of the default; an escaped bootstrap script;
  values fixed for the length of a page view; one exposure event per variant
  per session (never for `peek` or QA overrides); `?pulse-flags=` overrides;
  a PostHog provider.

## 0.4.0

- `@riszzav/pulse-skew`: deploy skew protection. Learns of a newer
  deployment from a response header or a version endpoint (on focus and on a
  jittered interval), then turns the next in-app navigation into a full page
  load. Chunk load errors (webpack, Vite, Chromium, Firefox, Safari) reload at
  once. A per-deployment guard prevents reload loops; every step is reported.

## 0.3.0

- `@riszzav/pulse-errors`: uncaught errors, unhandled rejections and
  failed script loads; V8 and Gecko/WebKit stack parsing; fingerprints stable
  across deploys and browsers (normalised messages, hash-free file paths, no
  line numbers or minified names); breadcrumbs that never read element text;
  noise filters; per-fingerprint rate limiting with occurrence counts.

## 0.2.0

- `@riszzav/pulse-vitals`: LCP, INP, CLS, FCP and TTFB from web-vitals 6
  with attribution (LCP sub-parts, INP sub-parts and longest script, largest
  shift), soft navigations, and metrics attributed to the page view they
  happened on rather than the route current when they were reported.
- Long Animation Frames: the worst frames per page view with the script,
  invoker and forced layout responsible.
- `pulse-core`: `pulse.page`, `pulse.onNavigate`; events may carry an earlier
  page view's `pageId`.

## 0.1.0

- `@riszzav/pulse-core`: the wire format; a batching client that sends
  with `fetch` while the page lives and `sendBeacon` when it is hidden
  (`text/plain`, so no CORS preflight); byte-limited batches, bounded retry
  queue, session-sticky nested sampling, `beforeSend` scrubbing, plugins.
- `@riszzav/pulse-collector`: a Web-standard handler with zod
  validation and size bounds, CORS allow-list, clock-skew correction, bot
  filtering, per-IP rate limits and coarse client/country enrichment.
