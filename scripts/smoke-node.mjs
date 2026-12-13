// The server-side packages ship compiled JavaScript for Node: load them there
// - no Bun, no TypeScript - and push one beacon through the collector.
import { pathToFileURL } from "node:url";

const pkg = (name, file = "index.js") =>
  import(pathToFileURL(new URL(`../packages/${name}/dist/${file}`, import.meta.url).pathname).href);

const { createCollector, MemorySink } = await pkg("pulse-collector");
const { evaluateFlags, defineFlags } = await pkg("pulse-flags");
const { versionHandler } = await pkg("pulse-skew");
const { parseSize } = await pkg("pulse-budgets");
await pkg("pulse-next");
// The single package: the root and the subpaths that need no framework.
const single = await pkg("pulse");
for (const file of ["collector.js", "budgets.js", "testing.js"]) await pkg("pulse", file);
if (
  single.createPulse === undefined ||
  single.defineFlags !== (await pkg("pulse-flags")).defineFlags
)
  throw new Error("single package");

const sink = new MemorySink();
const collect = createCollector({ sink });
const now = Date.now();
const res = await collect(
  new Request("https://collect.test/", {
    method: "POST",
    headers: { "user-agent": "Mozilla/5.0 (Macintosh) Version/26.1 Safari/605.1.15" },
    body: JSON.stringify({
      v: 1,
      app: "smoke",
      release: "1",
      session: "s",
      sentAt: now,
      events: [{ kind: "custom", name: "ping", ts: now, pageId: "p", route: "/" }],
    }),
  }),
);
if (res.status !== 204 || sink.events.length !== 1) throw new Error(`collector: ${res.status}`);
const flags = evaluateFlags(defineFlags({ x: { variants: ["a", "b"], default: "a" } }), "u");
if (flags.x !== "a") throw new Error("flags");
if ((await versionHandler("d")(new Request("https://a/")).json()).deployment !== "d")
  throw new Error("skew");
if (parseSize("1 kB") !== 1000) throw new Error("budgets");
console.log(
  `node ${process.version}: collector, flags, skew, budgets, next and the single package load and work`,
);
