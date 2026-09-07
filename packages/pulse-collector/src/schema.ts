import { z } from "zod";

// Bounds on every string and array: the collector is an unauthenticated
// public endpoint, so the schema is also the storage-abuse limit.
const str = (max: number) => z.string().max(max);
const attribution = z
  .record(str(64), z.union([str(500), z.number(), z.boolean(), z.null()]))
  .refine((r) => Object.keys(r).length <= 40, "too many attribution keys");

const base = {
  ts: z.number().finite(),
  pageId: str(64),
  route: str(300),
};

export const vitalSchema = z.object({
  ...base,
  kind: z.literal("vital"),
  name: z.enum(["LCP", "INP", "CLS", "FCP", "TTFB"]),
  value: z.number().finite().nonnegative(),
  rating: z.enum(["good", "needs-improvement", "poor"]),
  id: str(100),
  navigationType: str(40),
  attribution: attribution.optional(),
});

const frame = z.object({
  file: str(500),
  fn: str(200),
  line: z.number().int(),
  col: z.number().int(),
});
const breadcrumb = z.object({
  ts: z.number(),
  type: z.enum(["click", "navigation", "fetch", "console", "custom"]),
  message: str(500),
  data: attribution.optional(),
});

export const errorSchema = z.object({
  ...base,
  kind: z.literal("error"),
  fingerprint: str(64),
  type: str(200),
  message: str(2_000),
  frames: z.array(frame).max(50),
  source: z.enum(["window", "promise", "boundary", "manual"]),
  handled: z.boolean(),
  count: z.number().int().positive().max(1_000_000),
  breadcrumbs: z.array(breadcrumb).max(50),
  componentStack: str(5_000).optional(),
});

export const exposureSchema = z.object({
  ...base,
  kind: z.literal("exposure"),
  flag: str(100),
  variant: str(100),
});

export const skewSchema = z.object({
  ...base,
  kind: z.literal("skew"),
  action: z.enum(["detected", "reload", "chunk_error", "reload_suppressed"]),
  from: str(100),
  to: str(100).optional(),
  detail: str(1_000).optional(),
});

export const customSchema = z.object({
  ...base,
  kind: z.literal("custom"),
  name: str(100),
  props: attribution.optional(),
});

export const eventSchema = z.discriminatedUnion("kind", [
  vitalSchema,
  errorSchema,
  exposureSchema,
  skewSchema,
  customSchema,
]);

export const batchSchema = z.object({
  v: z.literal(1),
  app: str(100),
  release: str(100),
  deployment: str(100).optional(),
  session: str(64),
  sentAt: z.number().finite(),
  dropped: z.number().int().nonnegative().optional(),
  events: z.array(eventSchema).min(1).max(500),
});
