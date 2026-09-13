import type {
  Attribution,
  PageView,
  Pulse,
  PulsePlugin,
  VitalEvent,
} from "@rishav-bhardwaz/pulse-core";
import type {
  CLSMetricWithAttribution,
  FCPMetricWithAttribution,
  INPMetricWithAttribution,
  LCPMetricWithAttribution,
  MetricWithAttribution,
  TTFBMetricWithAttribution,
} from "web-vitals/attribution";
import { type LoafOptions, observeLongAnimationFrames } from "./loaf.js";
import { round, sanitizeUrl } from "./url.js";

type On<M> = (
  callback: (metric: M) => void,
  options?: { reportAllChanges?: boolean; reportSoftNavs?: boolean },
) => void;

/** The web-vitals functions; injectable for tests and alternative builds. */
export interface VitalsSource {
  onLCP: On<LCPMetricWithAttribution>;
  onINP: On<INPMetricWithAttribution>;
  onCLS: On<CLSMetricWithAttribution>;
  onFCP: On<FCPMetricWithAttribution>;
  onTTFB: On<TTFBMetricWithAttribution>;
}

export interface VitalsOptions {
  /** Report metrics for client-side navigations too (where the browser supports it). Default true. */
  softNavigations?: boolean;
  /** Report every change, not just final values. Default false; for debugging. */
  reportAllChanges?: boolean;
  /** Long Animation Frame reporting; false to disable. */
  longAnimationFrames?: LoafOptions | false;
  source?: VitalsSource;
}

/** The fields worth keeping from each metric's attribution: small, flat, no PII. */
export function attributionOf(metric: MetricWithAttribution): Attribution {
  switch (metric.name) {
    case "LCP": {
      const a = metric.attribution;
      return {
        target: a.target ?? null,
        url: sanitizeUrl(a.url),
        timeToFirstByte: round(a.timeToFirstByte),
        resourceLoadDelay: round(a.resourceLoadDelay),
        resourceLoadDuration: round(a.resourceLoadDuration),
        elementRenderDelay: round(a.elementRenderDelay),
      };
    }
    case "INP": {
      const a = metric.attribution;
      const script = a.longestScript;
      return {
        target: a.interactionTarget ?? null,
        interactionType: a.interactionType ?? null,
        inputDelay: round(a.inputDelay),
        processingDuration: round(a.processingDuration),
        presentationDelay: round(a.presentationDelay),
        loadState: a.loadState,
        scriptUrl: sanitizeUrl(script?.entry.sourceURL),
        scriptInvoker: script?.entry.invoker?.slice(0, 200) ?? null,
        scriptSubpart: script?.subpart ?? null,
        scriptDuration: round(script?.intersectingDuration),
        totalScriptDuration: round(a.totalScriptDuration),
        totalStyleAndLayoutDuration: round(a.totalStyleAndLayoutDuration),
      };
    }
    case "CLS": {
      const a = metric.attribution;
      return {
        target: a.largestShiftTarget ?? null,
        largestShiftValue: round(a.largestShiftValue),
        largestShiftTime: round(a.largestShiftTime),
        loadState: a.loadState ?? null,
      };
    }
    case "FCP": {
      const a = metric.attribution;
      return {
        timeToFirstByte: round(a.timeToFirstByte),
        firstByteToFCP: round(a.firstByteToFCP),
        loadState: a.loadState,
      };
    }
    case "TTFB": {
      const a = metric.attribution;
      return {
        waitingDuration: round(a.waitingDuration),
        cacheDuration: round(a.cacheDuration),
        dnsDuration: round(a.dnsDuration),
        connectionDuration: round(a.connectionDuration),
        requestDuration: round(a.requestDuration),
      };
    }
  }
}

/**
 * Which page view a metric belongs to. CLS and INP are final only when the
 * page is hidden - often after the app has navigated on - so the current
 * route is the wrong answer. Hard-load metrics belong to the first page view;
 * soft-navigation metrics to the page view entered at their URL.
 */
export class PageViews {
  readonly #first: PageView;
  readonly #byPath = new Map<string, PageView>();

  constructor(pulse: Pulse) {
    this.#first = pulse.page;
    this.#byPath.set(this.#first.path, this.#first);
    pulse.onNavigate((page) => {
      this.#byPath.set(page.path, page);
      if (this.#byPath.size > 100) this.#byPath.delete(this.#byPath.keys().next().value!);
    });
  }

  of(metric: Pick<MetricWithAttribution, "navigationType" | "navigationURL">): PageView {
    if (metric.navigationType !== "soft-navigation" || !metric.navigationURL) return this.#first;
    try {
      return this.#byPath.get(new URL(metric.navigationURL).pathname) ?? this.#first;
    } catch {
      return this.#first;
    }
  }
}

export function vitals(options: VitalsOptions = {}): PulsePlugin {
  return {
    name: "vitals",
    setup(pulse) {
      if (!pulse.sampled("vital")) return undefined;
      const pages = new PageViews(pulse);
      const report = (metric: MetricWithAttribution) => {
        const page = pages.of(metric);
        pulse.track({
          kind: "vital",
          name: metric.name,
          value:
            metric.name === "CLS"
              ? Math.round(metric.value * 10_000) / 10_000
              : Math.round(metric.value),
          rating: metric.rating,
          id: metric.id,
          navigationType: metric.navigationType,
          attribution: attributionOf(metric),
          route: page.route,
          pageId: page.pageId,
        });
      };
      const opts = {
        reportAllChanges: options.reportAllChanges ?? false,
        reportSoftNavs: options.softNavigations ?? true,
      };
      const start = (source: VitalsSource) => {
        source.onTTFB(report, opts);
        source.onFCP(report, opts);
        source.onLCP(report, opts);
        source.onINP(report, opts);
        source.onCLS(report, opts);
      };
      if (options.source) start(options.source);
      else void import("web-vitals/attribution").then(start);

      const stopLoaf =
        options.longAnimationFrames === false
          ? () => {}
          : observeLongAnimationFrames(pulse, options.longAnimationFrames);
      // web-vitals has no unsubscribe; its listeners are cheap and page-lifetime.
      return stopLoaf;
    },
  };
}
