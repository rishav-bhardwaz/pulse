import { type CollectorOptions, createCollector } from "@rishav-bhardwaz/pulse-collector";
import { bootstrapScript, evaluateFlags, type FlagDefinitions } from "@rishav-bhardwaz/pulse-flags";
import { versionHandler } from "@rishav-bhardwaz/pulse-skew";
import { resolveDeploymentId } from "./config.js";

/**
 * `app/api/pulse/route.ts`:
 *
 *   export const { POST, OPTIONS } = pulseCollectorRoute({ sink })
 */
export function pulseCollectorRoute(options: CollectorOptions) {
  const handler = createCollector(options);
  return { POST: handler, OPTIONS: handler };
}

/** `app/api/pulse/version/route.ts`: `export const { GET, dynamic } = pulseVersionRoute()` */
export function pulseVersionRoute(
  deployment = process.env.NEXT_PUBLIC_PULSE_DEPLOYMENT ?? resolveDeploymentId(),
) {
  const handler = versionHandler(deployment);
  return { GET: handler, dynamic: "force-dynamic" as const };
}

/**
 * Evaluate flags for this request on the server and return the inline script
 * that hands them to the browser - render it in the root layout's <head>:
 *
 *   <script dangerouslySetInnerHTML={{ __html: flagBootstrap(FLAGS, userId) }} />
 */
export function flagBootstrap<D extends FlagDefinitions>(
  definitions: D,
  subject: string,
  overrides?: Partial<Record<keyof D, string>>,
): string {
  return bootstrapScript(evaluateFlags(definitions, subject, overrides) as Record<string, string>);
}
