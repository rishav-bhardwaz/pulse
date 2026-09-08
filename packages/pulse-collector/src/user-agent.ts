export interface Client {
  browser: "chrome" | "safari" | "firefox" | "edge" | "samsung" | "other";
  os: "android" | "ios" | "windows" | "macos" | "linux" | "chromeos" | "other";
  device: "mobile" | "tablet" | "desktop";
}

/**
 * Coarse on purpose: three low-cardinality dimensions are what performance
 * dashboards slice by, and they need no UA database to keep current.
 * Client hints win over the UA string when the browser sends them.
 */
export function parseClient(
  ua: string,
  hints: { mobile?: string | null; platform?: string | null } = {},
): Client {
  const browser: Client["browser"] = /Edg\//.test(ua)
    ? "edge"
    : /SamsungBrowser/.test(ua)
      ? "samsung"
      : /Firefox\/|FxiOS/.test(ua)
        ? "firefox"
        : /Chrome\/|CriOS/.test(ua)
          ? "chrome"
          : /Safari\//.test(ua)
            ? "safari"
            : "other";
  const platform = hints.platform?.replaceAll('"', "").toLowerCase();
  const os: Client["os"] =
    platform === "android" || /Android/.test(ua)
      ? "android"
      : /iPhone|iPad|iPod/.test(ua)
        ? "ios"
        : platform === "windows" || /Windows/.test(ua)
          ? "windows"
          : /CrOS/.test(ua)
            ? "chromeos"
            : platform === "macos" || /Mac OS X|Macintosh/.test(ua)
              ? "macos"
              : /Linux/.test(ua)
                ? "linux"
                : "other";
  const device: Client["device"] =
    /iPad|Tablet/.test(ua) || (os === "android" && !/Mobile/.test(ua))
      ? "tablet"
      : hints.mobile === "?1" || /Mobi|iPhone/.test(ua)
        ? "mobile"
        : "desktop";
  return { browser, os, device };
}

const BOT =
  /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|monitor|pingdom|curl|wget/i;
export const isBot = (ua: string) => ua === "" || BOT.test(ua);
