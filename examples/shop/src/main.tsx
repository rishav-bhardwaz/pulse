import { createPulse } from "@rishav-bhardwaz/pulse-core";
import { errors } from "@rishav-bhardwaz/pulse-errors";
import { createFlags, flagsPlugin } from "@rishav-bhardwaz/pulse-flags";
import { PulseProvider, reactRootErrorHandlers } from "@rishav-bhardwaz/pulse-react";
import { skew } from "@rishav-bhardwaz/pulse-skew";
import { vitals } from "@rishav-bhardwaz/pulse-vitals";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { FLAGS } from "./flags.ts";
import { templateFor } from "./router.tsx";

declare global {
  interface Window {
    __PULSE_FLAGS__?: Record<string, string>;
    __pulse?: unknown;
  }
}

const deployment = import.meta.env.VITE_DEPLOYMENT ?? "dev";
const flags = createFlags({ definitions: FLAGS, bootstrap: window.__PULSE_FLAGS__ ?? {} });
const pulse = createPulse({
  app: "shop",
  release: "1.0.0",
  deployment,
  endpoint: "/api/pulse",
  route: templateFor(location.pathname),
  flushIntervalMs: 1_000,
  plugins: [
    vitals({ longAnimationFrames: { thresholdMs: 100 } }),
    errors(),
    skew({ deployment, versionUrl: "/api/version", pollIntervalMs: 0 }),
    flagsPlugin(flags as never),
  ],
});
window.__pulse = pulse; // the e2e tests flush through it

createRoot(document.getElementById("root")!, reactRootErrorHandlers(pulse)).render(
  <PulseProvider pulse={pulse} flags={flags}>
    <App />
  </PulseProvider>,
);
