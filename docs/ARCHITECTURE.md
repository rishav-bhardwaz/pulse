# Architecture

```
 browser                                             server
 ───────                                             ──────
 vitals ─┐                                           collector (Request → Response)
 errors ─┤  pulse.track(event)                         validate (zod, bounded)
 skew   ─┼─► queue ─► batch ≤ 60 kB ─► fetch ─────────► CORS, bots, rate limit
 flags  ─┘          │                  (keepalive)      clock-skew correction
                    └─ page hidden ──► sendBeacon ─────► enrich (device, country)
                                       text/plain         sink ─► Postgres / logs / yours
```

## The client (`pulse-core`)

**When to send.** On an interval, when a batch fills, and when the page is
hidden. "Hidden" (`visibilitychange` → `hidden`, plus `pagehide`) is the last
moment a page is guaranteed to run - on mobile, a tab that is switched away
from may never run again. `unload` and `beforeunload` are not used: they
fire unreliably on mobile and disable the back/forward cache.

**How to send.** `fetch` with `keepalive` while the page lives, `sendBeacon`
while it is going away. Both share a 64 KiB in-flight budget per page, so
batches are cut at 60 kB. The body is `text/plain`, a CORS-safelisted type:
a cross-origin collector costs no preflight - and a preflight is exactly the
request that does not complete during unload.

**When the collector is down.** Batches are kept, in order, and retried with
backoff; the queue is bounded and drops the oldest, counting what it dropped
so the loss is visible. A 4xx other than 408/429 means the batch itself is
bad and is not retried. An event too large to ever fit is dropped rather than
wedging the queue.

**Sampling.** By a hash of the session id, so a sampled session is complete
rather than a random scatter of events, and nested across kinds: at 25% for
vitals and 100% for errors, every vitals session also has its errors.

**Page views.** Each hard load and each soft navigation is a page view with
its own id and a route _template_ (`/orders/[id]`), never a raw URL - URLs
carry ids and tokens, and per-URL dashboards have a row per order.

## Vitals (`pulse-vitals`)

web-vitals 6 with attribution, reduced to small flat records. Two problems
it solves beyond collecting numbers:

- **Late metrics.** CLS and INP are final only when the page is hidden, often
  after the SPA has moved on. Reporting them under the current route blames
  the wrong page. Hard-load metrics belong to the first page view; soft
  navigation metrics carry their navigation URL, which maps back to the page
  view that started there.
- **The cause of slow interactions.** An INP of 480 ms says little. Its
  sub-parts (input delay, processing, presentation) and the Long Animation
  Frame script that overlapped it (`BUTTON#pay.onclick` in `cart-[hash].js`)
  say what to fix. Long frames nobody clicked during - hydration, timers,
  third-party tags - are reported per page view as well, worst first.

## Errors (`pulse-errors`)

**Fingerprints** group occurrences of one bug. They must survive what changes
between deploys and browsers and nothing else:

| varies, so excluded                                            | kept                                               |
| -------------------------------------------------------------- | -------------------------------------------------- |
| line and column numbers                                        | error type                                         |
| content hashes (hex and base64url) and build ids in file names | normalised message (numbers, ids, URLs replaced)   |
| minified function names (`Ke`, `t$1`)                          | top 5 frames: file path, unminified function names |
| CDN vs app origin                                              |                                                    |

Stack formats of V8, SpiderMonkey and JavaScriptCore parse to the same frames,
so one bug in Chrome and Safari is one group. Symbolication against source
maps belongs on the server; the client fingerprint is deliberately coarse
enough to be right without it.

**Volume.** A failing render loop can throw thousands of times a second. Per
fingerprint, one event per window is sent and the rest are counted; counts are
flushed when the page is hidden. One error object seen by several handlers
(boundary, root callback, window) is reported once.

**Privacy.** Breadcrumbs describe elements by tag, id, classes or an explicit
`data-pulse` label - never their text, which is where names and amounts live.
Fetch breadcrumbs keep method, path and status, never queries or bodies.

## Deploy skew (`pulse-skew`)

A deploy replaces hashed chunks. Tabs opened before it still reference the old
ones; the next lazy route they load 404s, and their API calls may expect the
previous contract. Three signals, cheapest first:

1. a deployment-id header on same-origin responses (free; `withPulse` sets it);
2. the version endpoint, checked when the tab becomes visible and on a
   jittered interval;
3. a chunk load error - from `window`, from Vite's `vite:preloadError`, or
   caught by a React boundary and reported through pulse.

Once stale, the next same-origin link click becomes a full page load (handled
on `document` in the capture phase, before the router), and a programmatic
navigation reloads at its new URL. A chunk error reloads immediately - the
app is already broken. A guard in sessionStorage allows one reload per target
deployment per ten minutes, so a broken new build cannot cause a reload loop.

Platforms with built-in skew protection (keeping old deployments' assets
reachable) reduce how often recovery is needed; pulse's detection still tells
you how many sessions ran stale builds and for how long.

## Flags (`pulse-flags`)

Flicker comes from rendering a default and then the real value. pulse avoids
it by making the server's answer final: rollouts bucket by a hash of flag and
subject that the server and the browser compute identically, the server
evaluates flags for the request and inlines them (escaped) into the HTML, and
the client reads that bootstrap before its first render.

Precedence: QA override › bootstrap › provider › rollout › default; an invalid
value from any source falls through. A value read on a page view stays fixed
until the next navigation (unless `live`), so the UI never changes under the
user. `get` logs an exposure once per variant per session; `peek` does not.

## Collector (`pulse-collector`)

A public, unauthenticated endpoint, so every bound is explicit: body size,
array lengths, string lengths, attribution keys. Times are corrected by the
difference between the server's receive time and the client's `sentAt`, then
events older than 24 h or in the future are dropped. Bots and headless
browsers are accepted and ignored (204), so they do not retry.

The Postgres sink stores one row per event: indexed columns for filtering and
grouping, the rest as jsonb. A BRIN index on time stays small at any size
because rows arrive in time order; partition by month at a few hundred million
rows. `vitalsReport` computes p75 with `percentile_cont`, per route and device
class - the 75th percentile is what Core Web Vitals are judged on, and the
mean hides the users having a bad time.

## Testing

Unit tests run in happy-dom. The behaviours that only exist in a browser -
Event Timing, Long Animation Frames, layout shifts, beacons, failing dynamic
imports, a deploy between two clicks - are tested with Playwright in Chromium
against `examples/shop`, built twice as two deployments and served by a test
server that can switch between them.
