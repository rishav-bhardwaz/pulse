import type { Pulse } from "@rishav-bhardwaz/pulse-core";
import type { FlagDefinitions, Flags } from "@rishav-bhardwaz/pulse-flags";
import { createContext, type ReactNode, useContext } from "react";

interface PulseContextValue {
  pulse: Pulse | null;
  flags: Flags<FlagDefinitions> | null;
}

const PulseContext = createContext<PulseContextValue>({ pulse: null, flags: null });

export function PulseProvider<D extends FlagDefinitions>(props: {
  pulse: Pulse | null;
  flags?: Flags<D>;
  children: ReactNode;
}) {
  const value = {
    pulse: props.pulse,
    flags: (props.flags ?? null) as Flags<FlagDefinitions> | null,
  };
  return <PulseContext.Provider value={value}>{props.children}</PulseContext.Provider>;
}

/** The pulse client, or null (server render, or telemetry disabled). */
export function usePulse(): Pulse | null {
  return useContext(PulseContext).pulse;
}

export function useFlagsClient(): Flags<FlagDefinitions> | null {
  return useContext(PulseContext).flags;
}
