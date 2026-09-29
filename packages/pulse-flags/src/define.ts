import { hash01 } from "@rishav-bhardwaz/pulse-core";

export interface FlagDefinition<V extends string = string> {
  variants: readonly V[];
  default: V;
  /**
   * Built-in rollout: weight per variant (summing to 100), assigned by a
   * hash of flag and subject - the same answer on the server and in the browser.
   */
  rollout?: Partial<Record<V, number>>;
  description?: string;
}

export type FlagDefinitions = Record<string, FlagDefinition>;
export type VariantOf<D extends FlagDefinitions, K extends keyof D> = D[K]["variants"][number];
export type FlagValues<D extends FlagDefinitions> = { [K in keyof D]: VariantOf<D, K> };

/** Declare flags once, shared by server and client code, with literal variant types. */
export function defineFlags<const D extends FlagDefinitions>(definitions: D): D {
  for (const [name, def] of Object.entries(definitions)) {
    if (!def.variants.includes(def.default))
      throw new TypeError(`flag ${name}: default "${def.default}" is not a variant`);
    if (def.rollout) {
      const total = Object.values(def.rollout).reduce<number>((a, b) => a + (b ?? 0), 0);
      if (Math.abs(total - 100) > 1e-9)
        throw new TypeError(`flag ${name}: rollout weights sum to ${total}, not 100`);
    }
  }
  return definitions;
}

/**
 * Deterministic bucketing. Hashing flag and subject together keeps buckets
 * independent across flags: being in the first 10% of one flag says nothing
 * about another. Raising a rollout from 10% to 20% keeps the first 10% in.
 */
export function bucket<V extends string>(flag: string, subject: string, def: FlagDefinition<V>): V {
  if (!def.rollout) return def.default;
  const point = hash01(`${flag}:${subject}`) * 100;
  let edge = 0;
  for (const variant of def.variants) {
    edge += def.rollout[variant] ?? 0;
    if (point < edge) return variant;
  }
  return def.default;
}

/** Evaluate every flag for a subject - on the server, to bootstrap the page. */
export function evaluateFlags<D extends FlagDefinitions>(
  definitions: D,
  subject: string,
  overrides: Partial<Record<keyof D, string>> = {},
): FlagValues<D> {
  const values = {} as Record<string, string>;
  for (const [name, def] of Object.entries(definitions)) {
    const forced = overrides[name as keyof D];
    values[name] = forced && def.variants.includes(forced) ? forced : bucket(name, subject, def);
  }
  return values as FlagValues<D>;
}

/**
 * Bootstrap values as an inline script body, safe to put in HTML: `<`, `>`
 * and `&` are escaped so a variant can never close the script tag.
 */
export function bootstrapScript(
  values: Record<string, string>,
  globalName = "__PULSE_FLAGS__",
): string {
  const json = JSON.stringify(values)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
  return `window[${JSON.stringify(globalName)}]=${json};`;
}
