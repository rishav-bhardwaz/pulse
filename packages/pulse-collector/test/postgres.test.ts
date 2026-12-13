import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { Pulse } from "@riszzav/pulse-core";
import pg from "pg";
import { createCollector } from "../src/collector.ts";
import { errorsReport, migratePulse, postgresSink, vitalsReport } from "../src/postgres.ts";

const url = process.env.PULSE_TEST_PG_URL!;
const available = await new pg.Client({ connectionString: url, connectionTimeoutMillis: 1_500 })
  .connect()
  .then(async (c) => {
    await c.end();
    return true;
  })
  .catch(() => {
    console.warn(`[pulse] Postgres not reachable at ${url} - run \`bun run infra:up\``);
    return false;
  });

describe.skipIf(!available)("postgres sink", () => {
  const schema = `t_${randomBytes(4).toString("hex")}`;
  const pool = new pg.Pool({ connectionString: url });
  beforeAll(() => migratePulse(pool, schema));
  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool.end();
  });

  const UA = {
    mobile:
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/160.0 Mobile Safari/537.36",
    desktop:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_6) AppleWebKit/605.1.15 Version/26.1 Safari/605.1.15",
  };

  /** Real clients, a real collector, a real table. */
  async function session(
    ua: string,
    release: string,
    report: (p: Pulse) => void,
    collectorNow?: () => number,
  ) {
    const collect = createCollector({
      sink: postgresSink(pool, schema),
      rateLimitPerMinute: 0,
      ...(collectorNow ? { now: collectorNow } : {}),
    });
    const pulse = new Pulse({
      app: "shop",
      release,
      route: "/checkout",
      transport: {
        send: async (body) =>
          (
            await collect(
              new Request("https://c/", { method: "POST", body, headers: { "user-agent": ua } }),
            )
          ).status === 204,
      },
    });
    report(pulse);
    await pulse.destroy();
    sessionStorage.clear();
  }

  test("p75 per route and device, from many sessions", async () => {
    for (let i = 0; i < 40; i++) {
      await session(i % 2 ? UA.mobile : UA.desktop, "1.0.0", (p) => {
        p.track({
          kind: "vital",
          name: "INP",
          value: (i % 2 ? 300 : 100) + i,
          rating: "poor",
          id: `v${i}`,
          navigationType: "navigate",
        });
        p.track({
          kind: "vital",
          name: "LCP",
          value: 2_000 + i * 10,
          rating: "good",
          id: `l${i}`,
          navigationType: "navigate",
        });
      });
    }
    const since = new Date(Date.now() - 60_000);
    const all = await vitalsReport(pool, { app: "shop", since, schema });
    expect(all.rows.map((r) => [r.route, r.metric, r.samples])).toEqual([
      ["/checkout", "INP", 40],
      ["/checkout", "LCP", 40],
    ]);
    const mobile = await vitalsReport(pool, { app: "shop", since, schema, device: "mobile" });
    const desktop = await vitalsReport(pool, { app: "shop", since, schema, device: "desktop" });
    const inp = (r: typeof all) => r.rows.find((x) => x.metric === "INP")!.p75;
    expect(inp(mobile)).toBeGreaterThan(300);
    expect(inp(desktop)).toBeLessThan(150);
  });

  test("errors grouped by fingerprint across sessions and releases", async () => {
    for (const [release, n] of [
      ["1.0.0", 3],
      ["1.1.0", 2],
    ] as const) {
      for (let i = 0; i < n; i++) {
        await session(UA.desktop, release, (p) =>
          p.track({
            kind: "error",
            fingerprint: "a1b2c3d4e5f60718",
            type: "TypeError",
            message: "cart.items is undefined",
            frames: [],
            source: "window",
            handled: false,
            count: 4,
            breadcrumbs: [],
          }),
        );
      }
    }
    const [top] = await errorsReport(pool, {
      app: "shop",
      since: new Date(Date.now() - 60_000),
      schema,
    });
    expect(top).toMatchObject({
      fingerprint: "a1b2c3d4e5f60718",
      type: "TypeError",
      occurrences: 20,
      sessions: 5,
      releases: ["1.0.0", "1.1.0"],
    });
  });

  test("reports without `until` include the newest events, even from a collector clock slightly ahead", async () => {
    // A collector on another machine stamps events by its own clock; 30s ahead
    // is within tolerance. A report run right after must still count them.
    await session(
      UA.desktop,
      "1.2.0",
      (p) => {
        p.track({
          kind: "vital",
          name: "TTFB",
          value: 123,
          rating: "good",
          id: "t1",
          navigationType: "navigate",
        });
        p.track({
          kind: "error",
          fingerprint: "f0f0f0f0f0f0f0f0",
          type: "Error",
          message: "from the future",
          count: 1,
          frames: [],
          source: "window",
          handled: false,
          breadcrumbs: [],
        });
      },
      () => Date.now() + 30_000,
    );
    const since = new Date(Date.now() - 60_000);
    const errors = await errorsReport(pool, { app: "shop", since, schema });
    expect(errors.map((e) => e.fingerprint)).toContain("f0f0f0f0f0f0f0f0");
    const vitals = await vitalsReport(pool, { app: "shop", since, schema });
    expect(vitals.rows.find((r) => r.metric === "TTFB")?.samples).toBe(1);
  });

  test("the rest of the event is kept as jsonb", async () => {
    const { rows } = await pool.query(
      `SELECT data FROM "${schema}".events WHERE kind = 'vital' LIMIT 1`,
    );
    expect(rows[0].data).toMatchObject({
      id: expect.any(String),
      navigationType: "navigate",
      clientTs: expect.any(Number),
    });
  });
});
