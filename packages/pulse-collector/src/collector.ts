import type { Batch, PulseEvent } from "@rishav-bhardwaz/pulse-core";
import { RateLimiter } from "./rate-limit.js";
import { batchSchema } from "./schema.js";
import { type Client, isBot, parseClient } from "./user-agent.js";

/** An event as stored: the batch context flattened onto it. */
export type StoredEvent = PulseEvent & {
  app: string;
  release: string;
  deployment: string | null;
  session: string;
  /** The client's timestamp, as sent. `ts` is corrected for clock skew. */
  clientTs: number;
  receivedAt: number;
  client: Client;
  country: string | null;
};

export interface Sink {
  write(events: StoredEvent[]): Promise<void>;
}

export interface CollectorOptions {
  sink: Sink;
  /** Origins allowed to send. Default: any. */
  allowedOrigins?: readonly (string | RegExp)[];
  /** Apps accepted. Default: any. */
  apps?: readonly string[];
  maxBodyBytes?: number;
  /** Requests per minute per client IP. Default 120; 0 disables. */
  rateLimitPerMinute?: number;
  /** Drop crawlers, headless browsers and monitors. Default true. */
  dropBots?: boolean;
  /** Events older than this (after skew correction) are dropped. Default 24h. */
  maxEventAgeMs?: number;
  now?: () => number;
  onError?: (error: unknown) => void;
}

const COUNTRY_HEADERS = [
  "cf-ipcountry",
  "x-vercel-ip-country",
  "cloudfront-viewer-country",
  "x-country",
];

/**
 * A Web-standard handler: `(Request) => Promise<Response>`. Mount it in a
 * Next.js route handler, Bun.serve, Hono, Deno, or Node via an adapter.
 */
export function createCollector(
  options: CollectorOptions,
): (request: Request) => Promise<Response> {
  const maxBody = options.maxBodyBytes ?? 64 * 1024;
  const now = options.now ?? Date.now;
  const maxAge = options.maxEventAgeMs ?? 24 * 3_600_000;
  const limiter =
    options.rateLimitPerMinute === 0 ? null : new RateLimiter(options.rateLimitPerMinute ?? 120);
  const dropBots = options.dropBots ?? true;

  const originAllowed = (origin: string | null) =>
    !options.allowedOrigins ||
    (origin !== null &&
      options.allowedOrigins.some((o) => (typeof o === "string" ? o === origin : o.test(origin))));

  return async (request) => {
    const origin = request.headers.get("origin");
    const cors: Record<string, string> =
      origin && originAllowed(origin)
        ? {
            "access-control-allow-origin": origin,
            vary: "origin",
            "access-control-max-age": "86400",
          }
        : {};
    const reply = (status: number, body?: string) =>
      new Response(body ?? null, {
        status,
        headers: { ...cors, ...(body ? { "content-type": "text/plain" } : {}) },
      });

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          "access-control-allow-methods": "POST",
          "access-control-allow-headers": "content-type",
        },
      });
    }
    if (request.method !== "POST") return reply(405);
    if (origin && !originAllowed(origin)) return reply(403);

    const ua = request.headers.get("user-agent") ?? "";
    if (dropBots && isBot(ua)) return reply(204); // accepted and ignored: nothing for a bot to retry

    const ip = (
      request.headers.get("x-forwarded-for")?.split(",")[0] ??
      request.headers.get("x-real-ip") ??
      ""
    ).trim();
    if (limiter && !limiter.take(ip || "unknown")) return reply(429);

    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > maxBody) return reply(413);
    const text = await readCapped(request, maxBody);
    if (text === null) return reply(413);

    let batch: Batch;
    try {
      const parsed = batchSchema.safeParse(JSON.parse(text));
      if (!parsed.success)
        return reply(400, `invalid batch: ${parsed.error.issues.length} issue(s)`);
      batch = parsed.data as Batch;
    } catch {
      return reply(400, "invalid JSON");
    }
    if (options.apps && !options.apps.includes(batch.app)) return reply(403);

    const receivedAt = now();
    // The client's clock can be hours off. Its own sentAt measures by how much.
    const skew = receivedAt - batch.sentAt;
    const client = parseClient(ua, {
      mobile: request.headers.get("sec-ch-ua-mobile"),
      platform: request.headers.get("sec-ch-ua-platform"),
    });
    const country =
      COUNTRY_HEADERS.map((h) => request.headers.get(h)).find(
        (v): v is string => !!v && v !== "XX",
      ) ?? null;

    const events: StoredEvent[] = [];
    for (const event of batch.events) {
      const ts = event.ts + skew;
      if (receivedAt - ts > maxAge || ts - receivedAt > 60_000) continue;
      events.push({
        ...event,
        ts,
        clientTs: event.ts,
        receivedAt,
        app: batch.app,
        release: batch.release,
        deployment: batch.deployment ?? null,
        session: batch.session,
        client,
        country,
      });
    }
    if (events.length === 0) return reply(204);
    try {
      await options.sink.write(events);
    } catch (error) {
      options.onError?.(error);
      return reply(503); // the client keeps the batch and retries
    }
    return reply(204);
  };
}

async function readCapped(request: Request, max: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
