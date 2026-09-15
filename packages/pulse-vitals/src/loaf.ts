import type { Pulse } from "@rishav-bhardwaz/pulse-core";
import { round, sanitizeUrl } from "./url.js";

/** The parts of the Long Animation Frames API we read (not yet in TS's DOM lib). */
export interface ScriptTiming {
  duration: number;
  invoker: string;
  invokerType: string;
  sourceURL: string;
  sourceFunctionName: string;
  forcedStyleAndLayoutDuration: number;
}
export interface LongAnimationFrame {
  startTime: number;
  duration: number;
  blockingDuration: number;
  renderStart: number;
  styleAndLayoutStart: number;
  scripts: ScriptTiming[];
}

export interface LoafOptions {
  /** Report frames at least this long (ms). Default 200. */
  thresholdMs?: number;
  /** At most this many per page view - the worst ones. Default 5. */
  maxPerPage?: number;
}

/** The script that cost the frame the most time, by source. */
export function worstScript(frame: LongAnimationFrame): ScriptTiming | undefined {
  return [...frame.scripts].sort((a, b) => b.duration - a.duration)[0];
}

export function loafProps(frame: LongAnimationFrame) {
  const script = worstScript(frame);
  return {
    duration: round(frame.duration),
    blockingDuration: round(frame.blockingDuration),
    styleAndLayout: round(frame.startTime + frame.duration - frame.styleAndLayoutStart),
    scripts: frame.scripts.length,
    scriptUrl: sanitizeUrl(script?.sourceURL),
    scriptFunction: script?.sourceFunctionName || null,
    scriptInvoker: script?.invoker?.slice(0, 200) || null,
    scriptInvokerType: script?.invokerType || null,
    scriptDuration: round(script?.duration),
    forcedLayout: round(script?.forcedStyleAndLayoutDuration),
  };
}

/**
 * INP tells you an interaction was slow; long animation frames tell you which
 * script made it so, including frames no one clicked during (hydration,
 * timers, third-party tags). Keeps the worst few per page view and reports
 * them when the page view ends.
 */
export function observeLongAnimationFrames(pulse: Pulse, options: LoafOptions = {}): () => void {
  const threshold = options.thresholdMs ?? 200;
  const maxPerPage = options.maxPerPage ?? 5;
  if (
    typeof PerformanceObserver === "undefined" ||
    !PerformanceObserver.supportedEntryTypes?.includes("long-animation-frame")
  ) {
    return () => {};
  }
  let worst: LongAnimationFrame[] = [];
  let page = { route: pulse.route, pageId: pulse.pageId };

  const report = () => {
    for (const frame of worst) {
      pulse.track({
        kind: "custom",
        name: "long-animation-frame",
        props: loafProps(frame),
        route: page.route,
      });
    }
    worst = [];
  };
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as unknown as LongAnimationFrame[]) {
      if (entry.duration < threshold) continue;
      worst.push(entry);
      worst.sort((a, b) => b.duration - a.duration);
      worst.length = Math.min(worst.length, maxPerPage);
    }
  });
  observer.observe({ type: "long-animation-frame", buffered: true });

  const onHidden = () => {
    if (document.visibilityState === "hidden") report();
  };
  document.addEventListener("visibilitychange", onHidden);
  const offNavigate = pulse.onNavigate((next) => {
    report();
    page = { route: next.route, pageId: next.pageId };
  });
  return () => {
    observer.disconnect();
    document.removeEventListener("visibilitychange", onHidden);
    offNavigate();
  };
}
