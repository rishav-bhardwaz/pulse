/**
 * The public API, frozen at 1.0. Removing or renaming anything in this
 * snapshot is a breaking change and needs a major release. Update with
 * `bun test test/api.test.ts --update-snapshots` only on purpose.
 */
import { expect, test } from "bun:test";

const entryPoints: Record<string, () => Promise<Record<string, unknown>>> = {
  "pulse-core": () => import("../packages/pulse-core/src/index.ts"),
  "pulse-core/testing": () => import("../packages/pulse-core/src/testing.ts"),
  "pulse-vitals": () => import("../packages/pulse-vitals/src/index.ts"),
  "pulse-errors": () => import("../packages/pulse-errors/src/index.ts"),
  "pulse-skew": () => import("../packages/pulse-skew/src/index.ts"),
  "pulse-flags": () => import("../packages/pulse-flags/src/index.ts"),
  "pulse-react": () => import("../packages/pulse-react/src/index.ts"),
  "pulse-next": () => import("../packages/pulse-next/src/index.ts"),
  "pulse-collector": () => import("../packages/pulse-collector/src/index.ts"),
  "pulse-budgets": () => import("../packages/pulse-budgets/src/index.ts"),
};

for (const [name, load] of Object.entries(entryPoints)) {
  test(`public API: ${name}`, async () => {
    const mod = await load();
    expect(
      Object.keys(mod)
        .sort()
        .map((key) => `${key}: ${typeof mod[key]}`),
    ).toMatchSnapshot();
  });
}

// The single package re-exports the parts unchanged: same names, same values.
const single: Record<string, [string, string[]]> = {
  ".": [
    "../packages/pulse/src/index.ts",
    ["core", "vitals", "errors", "skew", "flags"].map((p) => `../packages/pulse-${p}/src/index.ts`),
  ],
  "./testing": ["../packages/pulse/src/testing.ts", ["../packages/pulse-core/src/testing.ts"]],
  "./next/client": [
    "../packages/pulse/src/next-client.ts",
    ["../packages/pulse-next/src/client.tsx"],
  ],
  ...Object.fromEntries(
    ["react", "next", "collector", "budgets"].map((part) => [
      `./${part}`,
      [`../packages/pulse/src/${part}.ts`, [`../packages/pulse-${part}/src/index.ts`]],
    ]),
  ),
};

for (const [subpath, [entry, parts]] of Object.entries(single)) {
  test(`@riszzav/pulse${subpath.slice(1)} re-exports its parts exactly`, async () => {
    const a = (await import(entry)) as Record<string, unknown>;
    const b: Record<string, unknown> = Object.assign(
      {},
      ...(await Promise.all(parts.map((p) => import(p)))),
    );
    expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
    for (const key of Object.keys(b)) expect(a[key]).toBe(b[key]);
  });
}
