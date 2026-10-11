import type { Budget, Config } from "./config.js";
import { matchFiles, measureFiles, type Sizes, sum } from "./measure.js";

/** Hashed file names change every build; strip the hash to match a file across builds. */
export function stableName(file: string): string {
  return file.replace(
    /([.-])([A-Za-z0-9_]{6,})(?=\.(m?js|css)$)/,
    (m, sep: string, part: string) => (looksLikeHash(part) ? `${sep}[hash]` : m),
  );
}

/** Hex (webpack) or base64url (Rollup, Vite) content hashes - not names like `settings`. */
export function looksLikeHash(part: string): boolean {
  const digits = /\d/.test(part);
  const mixed = /[a-z]/.test(part) && /[A-Z]/.test(part);
  const hex = /^[0-9a-f]+$/i.test(part) && digits;
  return hex || mixed || (digits && /[A-Za-z]/.test(part) && !/^[a-z]+_?v?\d{1,3}$/.test(part));
}

export interface Measurement {
  budget: string;
  /** The file, for `each` budgets; null for a total. */
  file: string | null;
  sizes: Sizes;
}

export interface Report {
  version: 1;
  measurements: Measurement[];
}

export interface Violation {
  budget: string;
  file: string | null;
  metric: keyof Sizes | "increase";
  actual: number;
  limit: number;
}

export interface Row extends Measurement {
  baseline: Sizes | null;
  violations: Violation[];
}

const METRICS = ["raw", "gzip", "brotli"] as const;

export function collect(config: Config, cwd: string): { report: Report; empty: string[] } {
  const measurements: Measurement[] = [];
  const empty: string[] = [];
  for (const budget of config.budgets) {
    const files = matchFiles(budget.files, cwd);
    if (files.length === 0) {
      empty.push(budget.name); // a typo in a glob must not pass silently
      continue;
    }
    const sizes = measureFiles(files, cwd);
    if (budget.each) {
      for (const [file, s] of sizes)
        measurements.push({ budget: budget.name, file: stableName(file), sizes: s });
    } else {
      measurements.push({ budget: budget.name, file: null, sizes: sum(sizes.values()) });
    }
  }
  return { report: { version: 1, measurements }, empty };
}

export function evaluate(config: Config, report: Report, baseline?: Report): Row[] {
  const budgets = new Map<string, Budget>(config.budgets.map((b) => [b.name, b]));
  const key = (m: Measurement) => `${m.budget}\u0000${m.file ?? ""}`;
  const base = new Map((baseline?.measurements ?? []).map((m) => [key(m), m.sizes]));
  return report.measurements.map((m) => {
    const budget = budgets.get(m.budget)!;
    const violations: Violation[] = [];
    for (const metric of METRICS) {
      const limit = budget[metric];
      if (limit !== undefined && m.sizes[metric] > limit) {
        violations.push({ budget: m.budget, file: m.file, metric, actual: m.sizes[metric], limit });
      }
    }
    const before = base.get(key(m)) ?? null;
    if (budget.maxIncrease !== undefined && before) {
      const grew = m.sizes.gzip - before.gzip;
      if (grew > budget.maxIncrease) {
        violations.push({
          budget: m.budget,
          file: m.file,
          metric: "increase",
          actual: grew,
          limit: budget.maxIncrease,
        });
      }
    }
    return { ...m, baseline: before, violations };
  });
}
