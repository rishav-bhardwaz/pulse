const UNITS: Record<string, number> = {
  b: 1,
  kb: 1_000,
  kib: 1_024,
  mb: 1_000_000,
  mib: 1_048_576,
};

/** "170 kB", "1.5MB", "200KiB", 4096 -> bytes. kB is 1000 bytes, as bundlers report it. */
export function parseSize(input: string | number): number {
  if (typeof input === "number") return input;
  const m = /^\s*([\d.]+)\s*([a-z]*)\s*$/i.exec(input);
  const unit = UNITS[(m?.[2] || "b").toLowerCase()];
  if (!m || unit === undefined || Number.isNaN(Number(m[1])))
    throw new Error(`'${input}' is not a size like 170 kB`);
  return Math.round(Number(m[1]) * unit);
}

export function formatSize(bytes: number): string {
  if (Math.abs(bytes) < 1_000) return `${bytes} B`;
  if (Math.abs(bytes) < 1_000_000) return `${(bytes / 1_000).toFixed(1)} kB`;
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}

export function formatDelta(bytes: number): string {
  if (bytes === 0) return "±0";
  return `${bytes > 0 ? "+" : "−"}${formatSize(Math.abs(bytes))}`;
}
