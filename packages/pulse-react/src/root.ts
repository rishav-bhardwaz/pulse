import type { Pulse } from "@rishav-bhardwaz/pulse-core";
import { captureError } from "@rishav-bhardwaz/pulse-errors";

type Info = { componentStack?: string | null };

/**
 * Options for React 19's `createRoot`/`hydrateRoot`. Since React 19, errors
 * caught by a boundary are no longer re-thrown to `window.onerror`, and
 * recoverable errors (hydration mismatches that React patched over by
 * client-rendering) never throw at all. These handlers are the only place
 * to see both.
 *
 *   hydrateRoot(el, <App />, reactRootErrorHandlers(pulse))
 */
export function reactRootErrorHandlers(pulse: Pulse) {
  const stack = (info: Info) => info.componentStack ?? undefined;
  return {
    onCaughtError(error: unknown, info: Info) {
      // React calls this before the boundary's componentDidCatch. Wait for the
      // (synchronous) commit to finish so an <ErrorBoundary> reports first,
      // with its name; this then dedupes to nothing. Other boundaries still report.
      queueMicrotask(() =>
        captureError(pulse, error, { source: "boundary", handled: true, ...opt(stack(info)) }),
      );
    },
    onUncaughtError(error: unknown, info: Info) {
      captureError(pulse, error, { source: "boundary", handled: false, ...opt(stack(info)) });
    },
    onRecoverableError(error: unknown, info: Info) {
      // Usually a hydration mismatch: the page works, but the server render was thrown away.
      const cause = (error as { cause?: unknown }).cause;
      captureError(pulse, cause ?? error, { source: "manual", handled: true, ...opt(stack(info)) });
    },
  };
}

const opt = (componentStack: string | undefined) => (componentStack ? { componentStack } : {});
