/**
 * The wire format between the browser and the collector. Additive changes
 * only within a major version: the collector must accept what any 1.x client
 * sends.
 */
export type Rating = "good" | "needs-improvement" | "poor";
export type Attribution = Record<string, string | number | boolean | null>;

interface Base {
  /** Client clock, epoch ms. The collector corrects it for clock skew. */
  ts: number;
  /** One id per page view: a hard load or a soft (client-side) navigation. */
  pageId: string;
  /** Route template, not the URL: `/orders/[id]`, never `/orders/8812`. */
  route: string;
}

export interface VitalEvent extends Base {
  kind: "vital";
  name: "LCP" | "INP" | "CLS" | "FCP" | "TTFB";
  value: number;
  rating: Rating;
  /** web-vitals metric id: several reports of one metric share it. */
  id: string;
  navigationType: string;
  attribution?: Attribution;
}

export interface StackFrame {
  file: string;
  fn: string;
  line: number;
  col: number;
}

export interface Breadcrumb {
  ts: number;
  type: "click" | "navigation" | "fetch" | "console" | "custom";
  message: string;
  data?: Attribution;
}

export interface ErrorEvent extends Base {
  kind: "error";
  /** Groups occurrences of the same bug across users and releases. */
  fingerprint: string;
  type: string;
  message: string;
  frames: StackFrame[];
  source: "window" | "promise" | "boundary" | "manual";
  handled: boolean;
  /** Occurrences folded into this event by client-side rate limiting. */
  count: number;
  breadcrumbs: Breadcrumb[];
  componentStack?: string;
}

export interface ExposureEvent extends Base {
  kind: "exposure";
  flag: string;
  variant: string;
}

export interface SkewEvent extends Base {
  kind: "skew";
  action: "detected" | "reload" | "chunk_error" | "reload_suppressed";
  from: string;
  to?: string;
  detail?: string;
}

export interface CustomEvent extends Base {
  kind: "custom";
  name: string;
  props?: Attribution;
}

export type PulseEvent = VitalEvent | ErrorEvent | ExposureEvent | SkewEvent | CustomEvent;
export type EventKind = PulseEvent["kind"];

export interface Batch {
  v: 1;
  app: string;
  release: string;
  /** The deployment this page was served by, for skew analysis. */
  deployment?: string;
  session: string;
  /** Client clock when sent; with the server's receive time it gives the skew. */
  sentAt: number;
  /** Events this client discarded (queue full, unsendable) since the last batch. */
  dropped?: number;
  events: PulseEvent[];
}

/**
 * What callers pass to `track`: the client fills in ts, pageId and route.
 * Plugins reporting for an earlier page view (late CLS, INP) pass them.
 */
export type EventInput<E extends PulseEvent = PulseEvent> = E extends PulseEvent
  ? Omit<E, "ts" | "pageId" | "route"> & Partial<Pick<E, "ts" | "route" | "pageId">>
  : never;
