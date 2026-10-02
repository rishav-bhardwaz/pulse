import type { FlagProvider } from "./client.js";

/** The part of posthog-js used here. */
export interface PostHogLike {
  getFeatureFlag(key: string): string | boolean | undefined;
  featureFlags?: { getFlags?(): string[] };
  onFeatureFlags(callback: () => void): unknown;
}

/**
 * posthog-js as a provider. Bootstrap PostHog itself with the same server
 * values (`bootstrap.featureFlags`) so both agree from the first paint.
 */
export function posthogProvider(posthog: PostHogLike, flags: readonly string[]): FlagProvider {
  return {
    values() {
      const out: Record<string, string | boolean | undefined> = {};
      for (const flag of flags) out[flag] = posthog.getFeatureFlag(flag);
      return out;
    },
    subscribe(listener) {
      const off = posthog.onFeatureFlags(listener);
      return typeof off === "function" ? (off as () => void) : () => {};
    },
  };
}
