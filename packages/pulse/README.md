# @riszzav/pulse

The whole of [pulse](https://github.com/rishav-bhardwaz/pulse) in one install.

```bash
bun add @riszzav/pulse
```

| import                       | what                                                               | needs                      |
| ---------------------------- | ------------------------------------------------------------------ | -------------------------- |
| `@riszzav/pulse`             | client, `vitals()`, `errors()`, `skew()`, flags                    | -                          |
| `@riszzav/pulse/react`       | `PulseProvider`, `ErrorBoundary`, `createFlagHooks`, root handlers | `react`                    |
| `@riszzav/pulse/next`        | `withPulse`, collector and version routes, `flagBootstrap`         | `next`, `react`            |
| `@riszzav/pulse/next/client` | `PulseNextRoute` (route templates for the App Router)              | `next`, `react`            |
| `@riszzav/pulse/collector`   | ingestion handler, Postgres sink, reports                          | `pg` for the Postgres sink |
| `@riszzav/pulse/budgets`     | bundle-size and field-vitals budgets                               | -                          |
| `@riszzav/pulse/testing`     | `MemoryTransport` for tests                                        | -                          |

```ts
import { createPulse, errors, flagsPlugin, skew, vitals } from "@riszzav/pulse";
import { createFlagHooks, PulseProvider } from "@riszzav/pulse/react";
import { withPulse } from "@riszzav/pulse/next";
```

The `pulse-budgets` CLI is included. Each part is also published on its own
(`@riszzav/pulse-core`, `@riszzav/pulse-react`, ...).
