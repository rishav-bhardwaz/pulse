import { globSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

export interface Sizes {
  raw: number;
  gzip: number;
  brotli: number;
}

/** Sizes as a CDN serves them: gzip level 9, brotli quality 11. */
export function measure(content: Buffer): Sizes {
  return {
    raw: content.length,
    gzip: gzipSync(content, { level: 9 }).length,
    brotli: brotliCompressSync(content, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } })
      .length,
  };
}

export function matchFiles(globs: readonly string[], cwd: string): string[] {
  const files = new Set<string>();
  for (const pattern of globs) {
    for (const f of globSync(pattern, { cwd })) files.add(relative(cwd, resolve(cwd, f)));
  }
  return [...files].sort();
}

export function measureFiles(files: readonly string[], cwd: string): Map<string, Sizes> {
  const cache = new Map<string, Sizes>();
  for (const f of files) cache.set(f, measure(readFileSync(resolve(cwd, f))));
  return cache;
}

export const sum = (sizes: Iterable<Sizes>): Sizes => {
  const total = { raw: 0, gzip: 0, brotli: 0 };
  for (const s of sizes) {
    total.raw += s.raw;
    total.gzip += s.gzip;
    total.brotli += s.brotli;
  }
  return total;
};
