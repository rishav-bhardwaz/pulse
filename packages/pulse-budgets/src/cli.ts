import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { collect, evaluate, type Report } from "./check.js";
import { loadConfig } from "./config.js";
import { markdown, text } from "./format.js";
import { checkVitals, formatVitals, type VitalsReport } from "./vitals.js";

const USAGE = `pulse-budgets - performance budgets for CI

usage:
  pulse-budgets size   [--config pulse.budgets.json] [--baseline base.json] [--out report.json] [--markdown comment.md]
  pulse-budgets vitals [--config pulse.budgets.json] --report p75.json [--markdown comment.md]

size:   measures the files each budget names and fails if any is over its limit
        or grew past maxIncrease against --baseline (the report from the base branch).
vitals: fails if a route's field p75 (from the collector) is over the vitals budget.
`;

export async function main(
  argv: string[],
  out = console.log,
  err = console.error,
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      config: { type: "string", default: "pulse.budgets.json" },
      baseline: { type: "string" },
      out: { type: "string" },
      markdown: { type: "string" },
      report: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const command = positionals[0];
  if (values.help || !command) {
    out(USAGE);
    return values.help ? 0 : 2;
  }
  let config: ReturnType<typeof loadConfig>;
  try {
    config = loadConfig(values.config);
  } catch (error) {
    err((error as Error).message);
    return 2;
  }

  if (command === "size") {
    const cwd = dirname(resolve(values.config));
    const { report, empty } = collect(config, cwd);
    const baseline =
      values.baseline && existsSync(values.baseline)
        ? (JSON.parse(readFileSync(values.baseline, "utf8")) as Report)
        : undefined;
    const rows = evaluate(config, report, baseline);
    if (values.out) writeFileSync(values.out, JSON.stringify(report, null, 2));
    if (values.markdown) writeFileSync(values.markdown, markdown(rows, empty));
    out(text(rows, empty));
    return rows.some((r) => r.violations.length) || empty.length ? 1 : 0;
  }
  if (command === "vitals") {
    if (!config.vitals || !values.report) {
      err("vitals needs a `vitals` section in the config and --report");
      return 2;
    }
    const report = JSON.parse(readFileSync(values.report, "utf8")) as VitalsReport;
    const result = checkVitals(config.vitals, report);
    const formatted = formatVitals(result);
    if (values.markdown) writeFileSync(values.markdown, formatted.markdown);
    out(formatted.text);
    return result.some((r) => r.failed) ? 1 : 0;
  }
  err(`unknown command '${command}'\n\n${USAGE}`);
  return 2;
}
