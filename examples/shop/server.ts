/**
 * Serves the shop like a CDN plus an app server would, with two builds
 * (dpl_a, dpl_b) and a test-only switch to "deploy" between them. After a
 * deploy only the new build's assets exist - the situation skew protection
 * is for.
 */
import { join } from "node:path";
import { createCollector, MemorySink } from "@rishav-bhardwaz/pulse-collector";
import { bootstrapScript, evaluateFlags } from "@rishav-bhardwaz/pulse-flags";
import { DEPLOYMENT_HEADER, versionHandler } from "@rishav-bhardwaz/pulse-skew";
import { FLAGS } from "./src/flags.ts";

const root = join(import.meta.dir, "dist");
let current = process.env.DEPLOYMENT ?? "dpl_a";
const sink = new MemorySink();
const collect = createCollector({ sink, dropBots: false, rateLimitPerMinute: 0 });

const server = Bun.serve({
  port: Number(process.env.PORT ?? 4173),
  async fetch(request) {
    const url = new URL(request.url);
    const headers = { [DEPLOYMENT_HEADER]: current };

    if (url.pathname === "/api/pulse") return collect(request);
    if (url.pathname === "/api/version") return versionHandler(current)(request);
    if (url.pathname === "/__test/events") return Response.json(sink.events);
    if (url.pathname === "/__test/reset") {
      sink.events.length = 0;
      current = url.searchParams.get("deployment") ?? "dpl_a";
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/__test/deploy") {
      current = url.searchParams.get("deployment") ?? "dpl_b";
      return new Response(null, { status: 204 });
    }

    const file = Bun.file(join(root, current, url.pathname));
    if (url.pathname !== "/" && (await file.exists())) {
      return new Response(file, {
        headers: { ...headers, "cache-control": "public, max-age=31536000, immutable" },
      });
    }
    if (url.pathname.startsWith("/assets/")) return new Response("gone", { status: 404, headers });

    // The HTML: flags evaluated for this visitor, so the first render is final.
    const uid =
      /(?:^|;\s*)uid=([^;]+)/.exec(request.headers.get("cookie") ?? "")?.[1] ?? "anonymous";
    const html = (await Bun.file(join(root, current, "index.html")).text()).replace(
      "<!--pulse-flags-->",
      `<script>${bootstrapScript(evaluateFlags(FLAGS, uid))}</script>`,
    );
    return new Response(html, {
      headers: {
        ...headers,
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  },
});
console.log(`shop on http://localhost:${server.port} serving ${current}`);
