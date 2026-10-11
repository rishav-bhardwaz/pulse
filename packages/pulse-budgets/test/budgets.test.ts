import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collect, evaluate, stableName } from "../src/check.ts";
import { main } from "../src/cli.ts";
import { configSchema } from "../src/config.ts";
import { markdown } from "../src/format.ts";
import { formatSize, parseSize } from "../src/size.ts";
import { checkVitals } from "../src/vitals.ts";

/** A pretend build: JS that compresses like JS (repetitive, not random). */
function js(kb: number, seed: string) {
  let out = "";
  for (let i = 0; out.length < kb * 1_000; i++)
    out += `function ${seed}${i}(a,b){return a.items.map(x=>x.id+b+${i}).filter(Boolean)}\n`;
  return out;
}

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "pulse-budgets-"));
  mkdirSync(join(dir, "dist/assets"), { recursive: true });
  writeFileSync(join(dir, "dist/assets/index-3f2a9c1b.js"), js(300, "main"));
  writeFileSync(join(dir, "dist/assets/Settings-77aa00bb.js"), js(40, "settings"));
  writeFileSync(join(dir, "dist/assets/index-9c8d7e6f.css"), ".a{color:red}\n".repeat(2_000));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const config = (budgets: unknown[], vitals?: unknown) =>
  configSchema.parse({ budgets, ...(vitals ? { vitals } : {}) });

describe("sizes", () => {
  test("parse and format", () => {
    expect(parseSize("170 kB")).toBe(170_000);
    expect(parseSize("1.5MB")).toBe(1_500_000);
    expect(parseSize("2 KiB")).toBe(2_048);
    expect(parseSize(512)).toBe(512);
    expect(() => parseSize("big")).toThrow("not a size");
    expect(formatSize(171_234)).toBe("171.2 kB");
  });

  test("content hashes are stripped to match files across builds", () => {
    expect(stableName("dist/assets/index-3f2a9c1b.js")).toBe("dist/assets/index-[hash].js");
    expect(stableName("dist/assets/Settings-BAENCxho.js")).toBe("dist/assets/Settings-[hash].js");
    expect(stableName("dist/assets/vendor-settings.js")).toBe("dist/assets/vendor-settings.js");
    expect(stableName("_next/static/chunks/app/page.a1b2c3d4e5.js")).toBe(
      "_next/static/chunks/app/page.[hash].js",
    );
  });
});

describe("size budgets", () => {
  test("totals and per-file limits, measured compressed", () => {
    const c = config([
      { name: "js", files: ["dist/**/*.js"], gzip: "5 kB" },
      { name: "chunks", files: ["dist/assets/*.js"], each: true, gzip: "4 kB" },
      { name: "css", files: ["dist/**/*.css"], brotli: "1 kB" },
    ]);
    const { report, empty } = collect(c, dir);
    expect(empty).toEqual([]);
    const rows = evaluate(c, report);
    const js = rows.find((r) => r.budget === "js")!;
    expect(js.sizes.raw).toBeGreaterThan(300_000);
    expect(js.sizes.gzip).toBeLessThan(js.sizes.raw / 5);
    expect(js.sizes.brotli).toBeLessThanOrEqual(js.sizes.gzip);
    expect(rows.filter((r) => r.budget === "chunks").map((r) => r.file)).toEqual([
      "dist/assets/Settings-[hash].js",
      "dist/assets/index-[hash].js",
    ]);
    expect(rows.find((r) => r.budget === "css")!.violations).toEqual([]);
  });

  test("a growth limit against the base branch catches what absolute limits miss", () => {
    const c = config([{ name: "js", files: ["dist/**/*.js"], gzip: "1 MB", maxIncrease: "1 kB" }]);
    const now = collect(c, dir).report;
    const base = structuredClone(now);
    base.measurements[0]!.sizes.gzip -= 5_000;
    const [row] = evaluate(c, now, base);
    expect(row!.violations).toEqual([
      expect.objectContaining({ metric: "increase", actual: 5_000, limit: 1_000 }),
    ]);
    expect(markdown([row!])).toContain("+5.0 kB");
  });

  test("a glob that matches nothing fails instead of passing silently", () => {
    const { empty } = collect(
      config([{ name: "typo", files: ["dsit/**/*.js"], gzip: "1 kB" }]),
      dir,
    );
    expect(empty).toEqual(["typo"]);
  });

  test("the config must say what to limit", () => {
    expect(() => config([{ name: "x", files: ["*.js"] }])).toThrow(
      "needs raw, gzip, brotli or maxIncrease",
    );
  });
});

describe("vitals budgets", () => {
  test("p75 per route against limits; low-sample routes never fail", () => {
    const results = checkVitals(configSchema.parse({ vitals: { minSamples: 100 } }).vitals!, {
      rows: [
        { route: "/checkout", metric: "INP", p75: 340, samples: 900 },
        { route: "/checkout", metric: "LCP", p75: 2_100, samples: 900 },
        { route: "/admin/rare", metric: "LCP", p75: 9_000, samples: 12 },
        { route: "/", metric: "CLS", p75: 0.02, samples: 5_000 },
      ],
    });
    expect(results.map((r) => [r.route, r.metric, r.failed, r.lowSample])).toEqual([
      ["/checkout", "INP", true, false],
      ["/checkout", "LCP", false, false],
      ["/admin/rare", "LCP", false, true],
      ["/", "CLS", false, false],
    ]);
  });
});

test("cli: size writes a report and a PR comment, exits 1 when over", async () => {
  writeFileSync(
    join(dir, "pulse.budgets.json"),
    JSON.stringify({
      budgets: [{ name: "initial js", files: ["dist/assets/index-*.js"], gzip: "2 kB" }],
    }),
  );
  const lines: string[] = [];
  const code = await main(
    [
      "size",
      "--config",
      join(dir, "pulse.budgets.json"),
      "--out",
      join(dir, "r.json"),
      "--markdown",
      join(dir, "c.md"),
    ],
    (l) => lines.push(l),
    (l) => lines.push(l),
  );
  expect(code).toBe(1);
  expect(lines.join("\n")).toContain("✗ initial js");
  expect(readFileSync(join(dir, "c.md"), "utf8")).toContain("❌ Performance budgets");
  expect(JSON.parse(readFileSync(join(dir, "r.json"), "utf8")).version).toBe(1);
  expect(
    await main(
      [],
      () => {},
      () => {},
    ),
  ).toBe(2);
});
