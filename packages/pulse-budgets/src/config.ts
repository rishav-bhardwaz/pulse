import { readFileSync } from "node:fs";
import { z } from "zod";
import { parseSize } from "./size.js";

const size = z.union([z.string(), z.number()]).transform((v, ctx) => {
  try {
    return parseSize(v);
  } catch (error) {
    ctx.addIssue({ code: "custom", message: (error as Error).message });
    return z.NEVER;
  }
});

export const budgetSchema = z
  .object({
    name: z.string().min(1),
    /** Globs relative to the config file's directory. */
    files: z.array(z.string()).min(1),
    /** Limit each matching file on its own, instead of their total. */
    each: z.boolean().default(false),
    raw: size.optional(),
    gzip: size.optional(),
    brotli: size.optional(),
    /** Fail when this grows by more than this much against the baseline, whatever the limit. */
    maxIncrease: size.optional(),
  })
  .refine(
    (b) => b.raw ?? b.gzip ?? b.brotli ?? b.maxIncrease,
    "a budget needs raw, gzip, brotli or maxIncrease",
  );

export const vitalsBudgetSchema = z.object({
  /** p75 limits; default to Google's "good" thresholds. */
  LCP: z.number().positive().default(2_500),
  INP: z.number().positive().default(200),
  CLS: z.number().positive().default(0.1),
  FCP: z.number().positive().optional(),
  TTFB: z.number().positive().optional(),
  /** Routes with fewer samples are reported but never fail the check. */
  minSamples: z.number().int().positive().default(50),
});

export const configSchema = z.object({
  budgets: z.array(budgetSchema).default([]),
  vitals: vitalsBudgetSchema.optional(),
});

export type Budget = z.infer<typeof budgetSchema>;
export type VitalsBudget = z.infer<typeof vitalsBudgetSchema>;
export type Config = z.infer<typeof configSchema>;

export function loadConfig(path: string): Config {
  const parsed = configSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!parsed.success) {
    throw new Error(
      `invalid ${path}:\n${parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n")}`,
    );
  }
  return parsed.data;
}
