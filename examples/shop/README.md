# Example: shop

Vite + React 19 with every pulse plugin, built as two deployments (`dpl_a`,
`dpl_b`) and served by [`server.ts`](server.ts), which can "deploy" between
them - after a deploy only the new build's assets exist, as after a CDN purge.

```bash
bun run build      # dist/dpl_a and dist/dpl_b
bun run start      # http://localhost:4173
bunx playwright test
```

| spec             | proves                                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `vitals.spec.ts` | LCP/INP/CLS/FCP/TTFB arrive with attribution; INP names the blocking script via LoAF; metrics keep their route template |
| `errors.spec.ts` | boundary fallback, one report with component stack and breadcrumbs; same fingerprint across deployments                 |
| `skew.spec.ts`   | after a deploy the next navigation is a full load onto the new build; a deleted chunk recovers with one reload          |
| `flags.spec.ts`  | the server-chosen variant is the only one ever rendered; QA overrides log no exposure                                   |
