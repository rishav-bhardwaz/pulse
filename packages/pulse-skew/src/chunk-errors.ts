/**
 * The ways bundlers and browsers say "that lazily loaded file is gone" -
 * almost always because a deploy replaced the hashed chunk this tab expected.
 */
const PATTERNS = [
  /Loading chunk [\w/.-]+ failed/i, // webpack
  /Loading CSS chunk [\w/.-]+ failed/i, // webpack mini-css
  /Failed to fetch dynamically imported module/i, // Chromium
  /error loading dynamically imported module/i, // Firefox
  /Importing a module script failed/i, // Safari
  /Unable to preload CSS/i, // Vite
];

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name = (error as { name?: unknown }).name;
  if (name === "ChunkLoadError") return true;
  const message =
    typeof error === "string" ? error : String((error as { message?: unknown }).message ?? "");
  return PATTERNS.some((p) => p.test(message));
}
