# pulse

[![npm](https://img.shields.io/npm/v/@riszzav/pulse?label=%40riszzav%2Fpulse)](https://www.npmjs.com/package/@riszzav/pulse)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A frontend runtime platform: **real-user performance, errors, deploy-skew
protection and feature flags** for web apps, reported to a collector you own.

```ts
import { createPulse, errors, flagsPlugin, skew, vitals } from "@riszzav/pulse";

const pulse = createPulse({
  app: "shop",
  release: "4.12.0",
  deployment: process.env.NEXT_PUBLIC_PULSE_DEPLOYMENT,
  endpoint: "/api/pulse",
  sampleRate: { vital: 0.25, error: 1 },
  plugins: [
    vitals(), // LCP, INP, CLS, FCP, TTFB + attribution, LoAF
    errors(), // stable fingerprints, breadcrumbs, rate limits
    skew({ deployment, versionUrl: "/api/pulse/version" }), // stale tabs reload safely
    flagsPlugin(flags), // exposures, once per session
  ],
});
```

## What it does

|                         |                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Field Web Vitals**    | LCP, INP, CLS, FCP and TTFB from real sessions, with the _why_: LCP sub-parts, INP input delay / processing / presentation, the script that blocked the interaction (Long Animation Frames), the element that shifted. Soft navigations included, and every metric is attributed to the route it happened on, not the route current when it was sent. |
| **Errors**              | Uncaught errors, rejections, failed script loads, React boundaries and React 19 root callbacks (including hydration mismatches). Fingerprints that stay the same across deploys, browsers and users. Breadcrumbs that never read page text. A render loop throwing 10,000 times becomes a few events with counts.                                     |
| **Deploy skew**         | A tab opened before a deploy runs the old build: its lazy chunks are gone and its API calls may not match. pulse learns of the new deployment (response header, version endpoint), turns the next navigation into a full page load, and recovers from a missing chunk with a single, loop-guarded reload.                                             |
| **Feature flags**       | Typed flags with deterministic rollouts that the server and browser compute identically - SSR renders the final variant, no flicker. Values hold still within a page view. One exposure event per variant per session, so experiment analysis counts only users who saw a variant. QA overrides via URL.                                              |
| **Budgets in CI**       | `pulse-budgets size` fails a PR whose bundles exceed limits or grow past an allowance against `main`, with a PR-comment table. `pulse-budgets vitals` fails on field p75 regressions per route.                                                                                                                                                       |
| **A collector you own** | A Web-standard handler (Next.js route, Bun, Hono, Node) with validation, CORS, clock-skew correction, bot filtering and rate limits; a Postgres sink with p75 and error reports.                                                                                                                                                                      |

## Install

```bash
bun add @riszzav/pulse      # or: npm install @riszzav/pulse
```

| import                                              |                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------ |
| `@riszzav/pulse`                                    | client, `vitals()`, `errors()`, `skew()`, flags                    |
| `@riszzav/pulse/react`                              | `PulseProvider`, `ErrorBoundary`, `createFlagHooks`, root handlers |
| `@riszzav/pulse/next`, `@riszzav/pulse/next/client` | `withPulse`, collector and version routes, `PulseNextRoute`        |
| `@riszzav/pulse/collector`                          | ingestion handler, Postgres sink, reports                          |
| `@riszzav/pulse/budgets`                            | budgets API; the `pulse-budgets` CLI comes with the package        |
| `@riszzav/pulse/testing`                            | `MemoryTransport`                                                  |

Each part is also published on its own, as below -
[all packages on npm](https://www.npmjs.com/~riszzav).

## Packages

| package                                       |                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------- |
| [`pulse-core`](packages/pulse-core)           | the client: batching, `sendBeacon` on hide, sampling, sessions, the wire format |
| [`pulse-vitals`](packages/pulse-vitals)       | Web Vitals with attribution, soft navigations, Long Animation Frames            |
| [`pulse-errors`](packages/pulse-errors)       | capture, stack parsing, fingerprints, breadcrumbs                               |
| [`pulse-skew`](packages/pulse-skew)           | deploy skew detection and recovery                                              |
| [`pulse-flags`](packages/pulse-flags)         | flags, rollouts, bootstrap, exposures, PostHog provider                         |
| [`pulse-react`](packages/pulse-react)         | provider, `ErrorBoundary`, React 19 root handlers, typed `useFlag`              |
| [`pulse-next`](packages/pulse-next)           | `withPulse`, route templates, collector and version routes                      |
| [`pulse-collector`](packages/pulse-collector) | ingestion handler, Postgres sink, reports                                       |
| [`pulse-budgets`](packages/pulse-budgets)     | bundle-size and field-vitals budgets for CI                                     |

The browser packages (core, vitals, errors, skew, flags) add 7.9 kB gzip to
an app; web-vitals' attribution build (5.5 kB) is loaded lazily, after the
page is interactive.

## Next.js in five minutes

```ts
// next.config.ts
export default withPulse({
  /* your config */
});
```

```ts
// app/api/pulse/route.ts
export const { POST, OPTIONS } = pulseCollectorRoute({ sink: postgresSink(pool) });
// app/api/pulse/version/route.ts
export const { GET, dynamic } = pulseVersionRoute();
```

```tsx
// app/pulse.tsx ("use client"), rendered in the root layout
const deployment = process.env.NEXT_PUBLIC_PULSE_DEPLOYMENT!;
const pulse =
  typeof window === "undefined"
    ? null
    : createPulse({
        /* as above */
      });

export function Pulse({ children }: { children: React.ReactNode }) {
  return (
    <PulseProvider pulse={pulse} flags={flags}>
      <PulseNextRoute />
      <ErrorBoundary name="app" fallback={<ErrorPage />}>
        {children}
      </ErrorBoundary>
    </PulseProvider>
  );
}
```

```yaml
# .github/workflows/ci.yml
- run: bunx pulse-budgets size --baseline base-report.json --out report.json --markdown budgets.md
```

A complete app - Vite + React 19, two deployments, a test server that
"deploys" - is in [`examples/shop`](examples/shop), with Playwright tests
that prove each feature in a real browser.

## Stability

pulse follows semantic versioning from 1.0. Covered:

- **The public API** - every export of every entry point, pinned by
  [`test/api.test.ts`](test/api.test.ts).
- **The wire format** (`Batch` and the event types). Additive changes only
  within 1.x: a 1.x collector accepts what any 1.x client sends, so clients
  cached in users' browsers keep working through collector upgrades.
- **The Postgres table**: columns are only added within 1.x.

Not covered: attribution keys reported by browsers (they follow what browsers
expose), log and error message text, and anything not exported.

## Docs

- [Architecture](docs/ARCHITECTURE.md) - how each piece works and why
- [Adopting pulse](docs/ADOPTING.md) - rolling it out to an existing app
- [Decision records](docs/adr)
- [Changelog](CHANGELOG.md)

## Development

```bash
bun install
bun run infra:up    # Postgres for the collector sink tests
bun run check       # lint, typecheck, unit tests (happy-dom)
bun run test:e2e    # build the example twice and run Playwright in Chromium
```

Requires Bun 1.3+ and Docker; the server-side packages also run on Node 22+.
`test:e2e` downloads Playwright's Chromium on first run. On a fresh Linux
machine it may also need the browser's system libraries:
`cd examples/shop && sudo bunx playwright install-deps chromium`.

To try the example by hand - see vitals, errors, a deploy and flags in the
browser - run `bun run build && bun run start` in [`examples/shop`](examples/shop).
