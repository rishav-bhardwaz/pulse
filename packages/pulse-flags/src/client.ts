import type { Pulse, PulsePlugin } from "@rishav-bhardwaz/pulse-core";
import { bucket, type FlagDefinitions, type FlagValues, type VariantOf } from "./define.js";
import { readOverrides } from "./overrides.js";

/** A remote flag service (PostHog, LaunchDarkly, your API), described structurally. */
export interface FlagProvider {
  /** Current values; may be empty until loaded. */
  values(): Record<string, string | boolean | undefined>;
  /** Called when values change. Returns an unsubscribe. */
  subscribe?(listener: () => void): () => void;
}

export interface FlagsOptions<D extends FlagDefinitions> {
  definitions: D;
  /** Values evaluated on the server for this request - no flash of the default. */
  bootstrap?: Partial<Record<keyof D, string>>;
  /** Subject for the built-in rollout (user id, else an anonymous id). */
  subject?: string;
  provider?: FlagProvider;
  /**
   * Pick up provider changes mid-page. Default false: a value read on a page
   * view stays fixed until the next navigation, so the UI never changes under
   * the user and an exposure always matches what they saw.
   */
  live?: boolean;
  storage?: Storage;
  url?: string;
}

type Source = "override" | "bootstrap" | "provider" | "rollout" | "default";

export class Flags<D extends FlagDefinitions> {
  readonly #o: FlagsOptions<D>;
  readonly #overrides: Record<string, string>;
  #pulse: Pulse | null = null;
  #frozen = new Map<string, { variant: string; source: Source }>();
  #exposed = new Set<string>();
  #listeners = new Set<() => void>();

  constructor(options: FlagsOptions<D>) {
    this.#o = options;
    this.#overrides = readOverrides(
      options.url ?? (typeof location === "undefined" ? "" : location.href),
      options.storage ?? safeStorage(),
    );
    options.provider?.subscribe?.(() => {
      if (this.#o.live) this.#frozen.clear();
      for (const l of this.#listeners) l();
    });
  }

  attach(pulse: Pulse): () => void {
    this.#pulse = pulse;
    // A new page view may show new values; already-exposed variants stay deduped.
    return pulse.onNavigate(() => this.#frozen.clear());
  }

  /** Read a flag. Logs an exposure the first time this session sees this variant. */
  get<K extends keyof D & string>(flag: K): VariantOf<D, K> {
    const { variant, source } = this.#resolve(flag);
    if (source !== "override") this.#expose(flag, variant);
    return variant as VariantOf<D, K>;
  }

  /** Read without logging an exposure: for code that does not change what the user sees. */
  peek<K extends keyof D & string>(flag: K): VariantOf<D, K> {
    return this.#resolve(flag).variant as VariantOf<D, K>;
  }

  /** Where a value came from - for a debug panel. */
  explain<K extends keyof D & string>(flag: K): { variant: VariantOf<D, K>; source: Source } {
    return this.#resolve(flag) as { variant: VariantOf<D, K>; source: Source };
  }

  all(): FlagValues<D> {
    const values = {} as Record<string, string>;
    for (const name of Object.keys(this.#o.definitions)) values[name] = this.#resolve(name).variant;
    return values as FlagValues<D>;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #resolve(flag: string): { variant: string; source: Source } {
    const frozen = this.#frozen.get(flag);
    if (frozen) return frozen;
    const def = this.#o.definitions[flag];
    if (!def) throw new Error(`unknown flag "${flag}"`);
    const valid = (v: unknown): v is string => typeof v === "string" && def.variants.includes(v);
    const fromProvider = normalize(this.#o.provider?.values()[flag]);
    const result: { variant: string; source: Source } = valid(this.#overrides[flag])
      ? { variant: this.#overrides[flag]!, source: "override" }
      : valid(this.#o.bootstrap?.[flag as keyof D])
        ? { variant: this.#o.bootstrap![flag as keyof D]!, source: "bootstrap" }
        : valid(fromProvider)
          ? { variant: fromProvider, source: "provider" }
          : def.rollout && this.#o.subject
            ? { variant: bucket(flag, this.#o.subject, def), source: "rollout" }
            : { variant: def.default, source: "default" };
    this.#frozen.set(flag, result);
    return result;
  }

  #expose(flag: string, variant: string): void {
    const key = `${flag}:${variant}`;
    if (this.#exposed.has(key) || !this.#pulse) return;
    this.#exposed.add(key);
    this.#pulse.track({ kind: "exposure", flag, variant });
  }
}

/** PostHog-style booleans become the conventional "on"/"off" variants. */
function normalize(value: string | boolean | undefined): string | undefined {
  if (value === true) return "on";
  if (value === false) return "off";
  return value;
}

function safeStorage(): Storage | undefined {
  try {
    return sessionStorage;
  } catch {
    return undefined;
  }
}

export function createFlags<const D extends FlagDefinitions>(options: FlagsOptions<D>): Flags<D> {
  return new Flags(options);
}

/** Plugin form: attaches exposure logging to a pulse client. */
export function flagsPlugin<D extends FlagDefinitions>(flags: Flags<D>): PulsePlugin {
  return { name: "flags", setup: (pulse) => flags.attach(pulse) };
}
