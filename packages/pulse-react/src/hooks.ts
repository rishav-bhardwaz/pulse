import type { EventInput } from "@rishav-bhardwaz/pulse-core";
import type { FlagDefinitions, Flags, VariantOf } from "@rishav-bhardwaz/pulse-flags";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useFlagsClient, usePulse } from "./context.js";

/**
 * A flag's variant, re-rendering when it changes. Reading it here is an
 * exposure: call it in the component that renders the variant.
 */
export function useFlag<D extends FlagDefinitions, K extends keyof D & string>(
  flag: K,
  fallback?: VariantOf<D, K>,
): VariantOf<D, K> {
  const flags = useFlagsClient() as Flags<D> | null;
  const subscribe = useCallback((cb: () => void) => flags?.subscribe(cb) ?? (() => {}), [flags]);
  const read = () => (flags ? flags.get(flag) : (fallback as VariantOf<D, K>));
  return useSyncExternalStore(subscribe, read, read);
}

/** Tell pulse the current route template, from whatever router the app uses. */
export function useRouteTemplate(template: string | null | undefined): void {
  const pulse = usePulse();
  useEffect(() => {
    if (pulse && template) pulse.navigate(template);
  }, [pulse, template]);
}

/** A stable `track` that is a no-op without a client. */
export function useTrack(): (event: EventInput) => void {
  const pulse = usePulse();
  return useCallback((event: EventInput) => pulse?.track(event), [pulse]);
}
