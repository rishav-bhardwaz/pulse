import { hash01, type StackFrame } from "@rishav-bhardwaz/pulse-core";

/**
 * Messages with their variable parts replaced, so "Cannot read properties of
 * undefined (reading 'id')" from every user groups as one bug, and "Order
 * 8812 not found" and "Order 9921 not found" do too.
 */
export function normalizeMessage(message: string): string {
  return message
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/\b0x[0-9a-f]+\b/gi, "<hex>")
    .replace(/\b[0-9a-f]{12,}\b/gi, "<hex>")
    .replace(/\d+(\.\d+)?/g, "<n>")
    .replace(/(["'`])(?:(?!\1).){25,}\1/g, "<str>")
    .slice(0, 300);
}

/**
 * A file path without what changes per build: the origin (CDN vs app
 * domain), the query, and content hashes in chunk names
 * (`page-3f2a9c1b.js`, `chunk.8c1d2e.mjs`, `_next/static/<buildId>/`).
 */
export function normalizeFile(file: string): string {
  let path = file;
  try {
    path = new URL(file).pathname;
  } catch {
    // relative or <anonymous>: keep as is
  }
  return path
    .split("?")[0]!
    .replace(/\/_next\/static\/[^/]+\/(?=_buildManifest|_ssgManifest)/, "/_next/static/<build>/")
    .replace(/([.-])([A-Za-z0-9_]{6,})(?=\.(m?js|css)$)/, (m, sep: string, part: string) =>
      looksLikeHash(part) ? `${sep}<hash>` : m,
    )
    .replace(/\/[0-9a-f]{16,}(?=\/)/gi, "/<hash>");
}

/**
 * Content hashes: hex from webpack (`3f2a9c1b`), base64url from Rollup and
 * Vite (`CzP3C3xb`). A real name like `settings` or `checkout_v2` has no
 * mixed case, so a segment counts as a hash if it has a digit and is not all
 * lowercase-word-like, or mixes upper and lower case.
 */
export function looksLikeHash(part: string): boolean {
  const digits = /\d/.test(part);
  const mixed = /[a-z]/.test(part) && /[A-Z]/.test(part);
  const hex = /^[0-9a-f]+$/i.test(part) && digits;
  return hex || mixed || (digits && /[A-Za-z]/.test(part) && !/^[a-z]+_?v?\d{1,3}$/.test(part));
}

/** Minified names (`a`, `Ke`, `t$1`) change every build and must not split a group. */
const isMeaningful = (fn: string) =>
  fn.length > 3 && fn !== "?" && !/^[a-zA-Z_$]{1,2}\$?\d*$/.test(fn);

/**
 * Stable across builds and deploys: error type, normalised message, and the
 * top in-app frames by normalised file and (unminified) function name - never
 * line or column numbers, which move with every change to the file.
 */
export function fingerprint(type: string, message: string, frames: StackFrame[]): string {
  const top = frames
    .slice(0, 5)
    .map((f) => `${normalizeFile(f.file)}#${isMeaningful(f.fn) ? f.fn : ""}`)
    .join("|");
  const key = `${type}\n${normalizeMessage(message)}\n${top}`;
  // Two independent 32-bit hashes: 64 bits, so distinct bugs do not collide.
  const a = Math.floor(hash01(key) * 0x1_0000_0000);
  const b = Math.floor(hash01(`pulse:${key}`) * 0x1_0000_0000);
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}
