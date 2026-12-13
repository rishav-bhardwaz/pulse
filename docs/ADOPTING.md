# Adopting pulse in an existing app

Roll out in this order; each step is useful on its own.

## 1. Collector first

Add the collector route and a sink. Start with `jsonLinesSink()` if your logs
already go somewhere queryable, or `postgresSink` with `migratePulse`. Set
`allowedOrigins` to your app's origins and `apps` to the app names you expect.

## 2. Errors

Add `errors()` and, for React, `reactRootErrorHandlers(pulse)` on
`createRoot`/`hydrateRoot` plus an `<ErrorBoundary>` around each independent
region (page, sidebar, widgets) with a `name`. Run it next to your existing
error tool for a week and compare groups: if one bug shows as many
fingerprints, check that your chunk names are hashed the usual way.

Add `crossorigin="anonymous"` to scripts served from another origin (a CDN);
without it the browser reports their errors as an opaque "Script error." that
nobody can act on, and pulse drops them.

## 3. Vitals

Add `vitals()` with a sample rate (`sampleRate: { vital: 0.1 }` is plenty for
busy apps). Report route templates: `PulseNextRoute` for the App Router,
`useRouteTemplate` for other routers. Look at p75 per route and device class;
open the INP attribution of the worst route first.

## 4. Skew protection

Deploy `withPulse` (or set a deployment-id response header yourself) and the
version route, then add `skew()`. Start with `reload: "never"` for a few days
to see how many sessions go stale and how often chunks fail; switch to the
default once you trust the numbers.

## 5. Flags

Move one flag at a time: define it with `defineFlags`, evaluate it on the
server with `flagBootstrap`, read it with the `useFlag` from
`createFlagHooks(FLAGS)` - flag names and variants are then type-checked. If a provider such as
PostHog stays the source of truth, use `posthogProvider` and bootstrap
PostHog with the same values.

## 6. Budgets

Add `pulse.budgets.json` with today's sizes as limits, run `pulse-budgets
size` in CI, and store its `--out` report from `main` as the baseline for pull
requests. Tighten limits as work lands. Once the collector has a few weeks of
data, add `pulse-budgets vitals` against a nightly report.

## Privacy checklist

- [ ] `beforeSend` scrubs anything app-specific (custom event props)
- [ ] no raw URLs in custom events - use route templates
- [ ] `data-pulse` labels on elements whose classes reveal data
- [ ] collector logs and retention match your privacy policy
