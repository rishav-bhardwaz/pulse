import { DEPLOYMENT_HEADER } from "@rishav-bhardwaz/pulse-skew";

interface Header {
  key: string;
  value: string;
}
interface HeaderRule {
  source: string;
  headers: Header[];
}
/** The parts of NextConfig this touches; structural so any Next 15/16 config fits. */
export interface NextConfigLike {
  deploymentId?: string;
  env?: Record<string, string | undefined>;
  headers?: () => Promise<HeaderRule[]>;
  [key: string]: unknown;
}

export interface WithPulseOptions {
  /** Default: the platform's deployment id, else the commit sha, else the build time. */
  deploymentId?: string;
  release?: string;
  env?: Record<string, string | undefined>;
}

/** The id of this build, from whatever the platform provides. */
export function resolveDeploymentId(env: Record<string, string | undefined> = process.env): string {
  return (
    env.PULSE_DEPLOYMENT_ID ??
    env.VERCEL_DEPLOYMENT_ID ??
    env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ??
    env.GITHUB_SHA?.slice(0, 12) ??
    env.COMMIT_SHA?.slice(0, 12) ??
    `build-${Date.now().toString(36)}`
  );
}

/**
 * Turns on Next's own skew protection (`deploymentId`: assets and RSC
 * requests carry `?dpl=`, so a platform that keeps old deployments can serve
 * old clients their own files) and adds what pulse needs on top: the id in
 * the client bundle and on every response, so a tab learns it is stale from
 * any request it makes.
 */
export type WithPulse<C> = Omit<C, "deploymentId" | "env" | "headers"> & {
  deploymentId: string;
  env: Record<string, string | undefined>;
  headers: () => Promise<HeaderRule[]>;
};

export function withPulse<C extends NextConfigLike>(
  config: C,
  options: WithPulseOptions = {},
): WithPulse<C> {
  const env = options.env ?? process.env;
  const deploymentId = config.deploymentId ?? options.deploymentId ?? resolveDeploymentId(env);
  const release = options.release ?? env.npm_package_version ?? deploymentId;
  const userHeaders = config.headers;
  return {
    ...config,
    deploymentId,
    env: {
      ...config.env,
      NEXT_PUBLIC_PULSE_DEPLOYMENT: deploymentId,
      NEXT_PUBLIC_PULSE_RELEASE: release,
    },
    async headers() {
      const rules = (await userHeaders?.()) ?? [];
      return [
        ...rules,
        { source: "/:path*", headers: [{ key: DEPLOYMENT_HEADER, value: deploymentId }] },
      ];
    },
  };
}
