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
