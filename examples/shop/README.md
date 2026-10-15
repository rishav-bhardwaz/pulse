# Example: shop

Vite + React 19 with every pulse plugin, built as two deployments (`dpl_a`,
`dpl_b`) and served by [`server.ts`](server.ts), which can "deploy" between
them - after a deploy only the new build's assets exist, as after a CDN purge.

```bash
bun run build      # dist/dpl_a and dist/dpl_b
bun run start      # http://localhost:4173
bunx playwright test
```

Trying it by hand, with the server running:

1. Open http://localhost:4173, click **Add to cart** (slow on purpose) and
   **Show recommendations** (a widget that crashes; the rest of the page
   lives on), then switch to another tab - pulse sends when the page is hidden.
2. Open http://localhost:4173/__test/events: LCP, INP (pointing at the
   slow button), CLS, the recommendations widget's error with its fingerprint,
   and the checkout flag exposure.
3. "Deploy": open http://localhost:4173/__test/deploy?deployment=dpl_b in
   another tab, come back and click **Settings** - a full page load onto the
   new build (the build marker at the bottom changes).
4. Force a flag variant with `?pulse-flags=checkout:one-page`.

| spec             | proves                                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `vitals.spec.ts` | LCP/INP/CLS/FCP/TTFB arrive with attribution; INP names the blocking script via LoAF; metrics keep their route template |
| `errors.spec.ts` | boundary fallback, one report with component stack and breadcrumbs; same fingerprint across deployments                 |
| `skew.spec.ts`   | after a deploy the next navigation is a full load onto the new build; a deleted chunk recovers with one reload          |
| `flags.spec.ts`  | the server-chosen variant is the only one ever rendered; QA overrides log no exposure                                   |
