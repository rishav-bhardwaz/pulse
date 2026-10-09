import type { VitalsBudget } from "./config.js";

/** p75 per route and metric, as the collector's report produces it. */
export interface VitalsReport {
  rows: { route: string; metric: string; p75: number; samples: number }[];
}

export interface VitalsResult {
  route: string;
  metric: string;
  p75: number;
  limit: number;
  samples: number;
  failed: boolean;
  /** Too few samples to judge: shown, never failing. */
  lowSample: boolean;
}

export function checkVitals(budget: VitalsBudget, report: VitalsReport): VitalsResult[] {
  const limits: Record<string, number | undefined> = {
    LCP: budget.LCP,
    INP: budget.INP,
    CLS: budget.CLS,
    FCP: budget.FCP,
    TTFB: budget.TTFB,
  };
  return report.rows.flatMap((row) => {
    const limit = limits[row.metric];
    if (limit === undefined) return [];
    const lowSample = row.samples < budget.minSamples;
    return [{ ...row, limit, lowSample, failed: !lowSample && row.p75 > limit }];
  });
}

const fmt = (metric: string, v: number) =>
  metric === "CLS" ? v.toFixed(3) : `${Math.round(v)} ms`;

export function formatVitals(results: VitalsResult[]): { text: string; markdown: string } {
  const failed = results.filter((r) => r.failed);
  const text = results
    .map(
      (r) =>
        `${r.failed ? "✗" : r.lowSample ? "·" : "✓"} ${r.route} ${r.metric} p75 ${fmt(r.metric, r.p75)} (limit ${fmt(r.metric, r.limit)}, n=${r.samples})`,
    )
    .join("\n");
  const markdown = [
    `### ${failed.length ? "❌" : "✅"} Field Web Vitals (p75)`,
    "",
    "| route | metric | p75 | limit | samples | |",
    "|---|---|---:|---:|---:|---|",
    ...[...results]
      .sort((a, b) => Number(b.failed) - Number(a.failed) || a.route.localeCompare(b.route))
      .map(
        (r) =>
          `| \`${r.route}\` | ${r.metric} | ${fmt(r.metric, r.p75)} | ${fmt(r.metric, r.limit)} | ${r.samples} | ${r.failed ? "❌" : r.lowSample ? "low n" : "✅"} |`,
      ),
    "",
  ].join("\n");
  return { text, markdown };
}
