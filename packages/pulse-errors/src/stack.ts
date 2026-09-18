import type { StackFrame } from "@rishav-bhardwaz/pulse-core";

// V8:              "    at fn (https://x/app.js:10:5)", "    at https://x/app.js:10:5", "at async fn (...)"
// SpiderMonkey/JSC: "fn@https://x/app.js:10:5", "@https://x/app.js:10:5"
const V8 =
  /^\s*at (?:async )?(?:(.+?) \()?((?:[a-z-]+:\/\/|\/|webpack-internal:).*?|<anonymous>):(\d+):(\d+)\)?\s*$/i;
const GECKO = /^\s*(.*?)@(.*?):(\d+):(\d+)\s*$/;

/** Parse a stack trace into frames, innermost first. Unparseable lines are skipped. */
export function parseStack(stack: string | undefined, max = 30): StackFrame[] {
  if (!stack) return [];
  const frames: StackFrame[] = [];
  for (const line of stack.split("\n")) {
    const m = V8.exec(line) ?? GECKO.exec(line);
    if (!m) continue;
    frames.push({
      fn: (m[1] || "?").replace(/^Object\.|^Module\./, "").slice(0, 200),
      file: m[2]!.slice(0, 500),
      line: Number(m[3]),
      col: Number(m[4]),
    });
    if (frames.length >= max) break;
  }
  return frames;
}

const EXTENSION = /^(chrome|moz|safari(-web)?|ms-browser)-extension:\/\//;
export const isExtensionFrame = (f: StackFrame) => EXTENSION.test(f.file);
