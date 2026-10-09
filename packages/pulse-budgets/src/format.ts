import type { Row } from "./check.js";
import { formatDelta, formatSize } from "./size.js";

/** A table for a pull request comment: what changed, what is over. */
export function markdown(rows: Row[], empty: string[] = []): string {
  const failed = rows.some((r) => r.violations.length > 0) || empty.length > 0;
  const lines = [
    `### ${failed ? "❌" : "✅"} Performance budgets`,
    "",
    "| budget | file | gzip | Δ gzip | brotli | limit | |",
    "|---|---|---:|---:|---:|---:|---|",
  ];
  const sorted = [...rows].sort(
    (a, b) =>
      b.violations.length - a.violations.length ||
      Math.abs(b.sizes.gzip - (b.baseline?.gzip ?? b.sizes.gzip)) -
        Math.abs(a.sizes.gzip - (a.baseline?.gzip ?? a.sizes.gzip)),
  );
  for (const r of sorted) {
    const delta = r.baseline ? formatDelta(r.sizes.gzip - r.baseline.gzip) : "new";
    const limits = r.violations.map((v) => `${v.metric} ≤ ${formatSize(v.limit)}`).join(", ");
    lines.push(
      `| ${r.budget} | ${r.file ? `\`${r.file}\`` : "total"} | ${formatSize(r.sizes.gzip)} | ${delta} | ${formatSize(r.sizes.brotli)} | ${limits || "–"} | ${r.violations.length ? "❌" : "✅"} |`,
    );
  }
  for (const name of empty) lines.push(`| ${name} | no files matched | | | | | ❌ |`);
  return `${lines.join("\n")}\n`;
}

export function text(rows: Row[], empty: string[] = []): string {
  const out: string[] = [];
  for (const r of rows) {
    const label = r.file ? `${r.budget} ${r.file}` : r.budget;
    const delta = r.baseline ? ` (${formatDelta(r.sizes.gzip - r.baseline.gzip)})` : "";
    out.push(
      `${r.violations.length ? "✗" : "✓"} ${label}: ${formatSize(r.sizes.gzip)} gzip${delta}`,
    );
    for (const v of r.violations) {
      out.push(`    ${v.metric} ${formatSize(v.actual)} > ${formatSize(v.limit)}`);
    }
  }
  for (const name of empty) out.push(`✗ ${name}: no files matched`);
  return out.join("\n");
}
