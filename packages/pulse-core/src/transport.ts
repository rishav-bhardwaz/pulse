export interface SendOptions {
  /** The page is being hidden or unloaded: only a beacon is sure to get out. */
  unloading: boolean;
}

/** Resolves true when the batch is settled (sent, or not worth retrying). */
export interface Transport {
  send(body: string, options: SendOptions): Promise<boolean>;
}

export interface BeaconTransportOptions {
  fetch?: typeof fetch;
  sendBeacon?: (url: string, data: BodyInit) => boolean;
}

/** keepalive requests share a 64 KiB budget per page; stay under it. */
export const KEEPALIVE_LIMIT = 60_000;

/**
 * Sends with `fetch` while the page is alive and `sendBeacon` when it is
 * going away. The body is `text/plain`, a CORS-safelisted type, so a
 * cross-origin collector costs no preflight - and a preflight is exactly what
 * does not complete during unload.
 */
export function beaconTransport(endpoint: string, options: BeaconTransportOptions = {}): Transport {
  const doFetch = options.fetch ?? globalThis.fetch?.bind(globalThis);
  const beacon =
    options.sendBeacon ??
    (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function"
      ? navigator.sendBeacon.bind(navigator)
      : undefined);

  return {
    async send(body, { unloading }) {
      const size = byteLength(body);
      if (unloading && beacon && size <= KEEPALIVE_LIMIT) {
        if (beacon(endpoint, new Blob([body], { type: "text/plain;charset=UTF-8" }))) return true;
      }
      if (!doFetch) return false;
      try {
        const response = await doFetch(endpoint, {
          method: "POST",
          body,
          headers: { "content-type": "text/plain;charset=UTF-8" },
          keepalive: size <= KEEPALIVE_LIMIT,
          credentials: "omit",
        });
        if (response.ok) return true;
        // A 4xx other than timeout/rate-limit means the batch itself is bad:
        // sending it again would fail the same way.
        const s = response.status;
        return s >= 400 && s < 500 && s !== 408 && s !== 429;
      } catch {
        return false;
      }
    },
  };
}

const encoder = new TextEncoder();
export function byteLength(text: string): number {
  return encoder.encode(text).length;
}
