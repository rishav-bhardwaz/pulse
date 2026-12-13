import type { Sink, StoredEvent } from "./collector.js";

/** A node-postgres pool or client, or anything with the same `query`. */
export interface Queryable {
  query<R = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: R[] }>;
}

function ident(schema: string): string {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema))
    throw new TypeError(`invalid schema name "${schema}"`);
  return `"${schema}"`;
}

/**
 * One wide table: the columns dashboards filter and group by, and the rest of
 * each event as jsonb. A BRIN index on time stays tiny however many rows
 * arrive, because rows arrive in time order; partition by month once the
 * table passes a few hundred million rows.
 */
export function pulseSchemaSql(schema = "pulse"): string[] {
  const s = ident(schema);
  return [
    `CREATE SCHEMA IF NOT EXISTS ${s}`,
    `CREATE TABLE IF NOT EXISTS ${s}.events (
       id           bigserial PRIMARY KEY,
       received_at  timestamptz NOT NULL,
       ts           timestamptz NOT NULL,
       app          text NOT NULL,
       release      text NOT NULL,
       deployment   text,
       session      text NOT NULL,
       page_id      text NOT NULL,
       route        text NOT NULL,
       kind         text NOT NULL,
       name         text,
       value        double precision,
       rating       text,
       browser      text NOT NULL,
       os           text NOT NULL,
       device       text NOT NULL,
       country      text,
       data         jsonb NOT NULL
     )`,
    `CREATE INDEX IF NOT EXISTS events_ts_brin ON ${s}.events USING brin (ts)`,
    `CREATE INDEX IF NOT EXISTS events_vitals ON ${s}.events (app, name, route, ts) WHERE kind = 'vital'`,
    `CREATE INDEX IF NOT EXISTS events_errors ON ${s}.events (app, (data->>'fingerprint'), ts) WHERE kind = 'error'`,
  ];
}

export async function migratePulse(db: Queryable, schema = "pulse"): Promise<void> {
  for (const statement of pulseSchemaSql(schema)) await db.query(statement);
}

/** The indexed columns for an event; everything else goes in `data`. */
function columns(e: StoredEvent): {
  name: string | null;
  value: number | null;
  rating: string | null;
} {
  switch (e.kind) {
    case "vital":
      return { name: e.name, value: e.value, rating: e.rating };
    case "error":
      return { name: e.type, value: e.count, rating: null };
    case "exposure":
      return { name: e.flag, value: null, rating: e.variant };
    case "skew":
      return { name: e.action, value: null, rating: null };
    case "custom":
      return { name: e.name, value: null, rating: null };
  }
}

/** Inserts each batch in one statement. */
export function postgresSink(db: Queryable, schema = "pulse"): Sink {
  const s = ident(schema);
  const sql = `INSERT INTO ${s}.events
      (received_at, ts, app, release, deployment, session, page_id, route, kind, name, value, rating,
       browser, os, device, country, data)
    SELECT * FROM unnest(
      $1::timestamptz[], $2::timestamptz[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[],
      $8::text[], $9::text[], $10::text[], $11::float8[], $12::text[], $13::text[], $14::text[],
      $15::text[], $16::text[], $17::jsonb[])`;
  return {
    async write(events) {
      const cols: unknown[][] = Array.from({ length: 17 }, () => []);
      for (const e of events) {
        const c = columns(e);
        const {
          ts,
          clientTs,
          receivedAt,
          app,
          release,
          deployment,
          session,
          pageId,
          route,
          kind,
          client,
          country,
          ...rest
        } = e;
        const row = [
          new Date(receivedAt).toISOString(),
          new Date(ts).toISOString(),
          app,
          release,
          deployment,
          session,
          pageId,
          route,
          kind,
          c.name,
          c.value,
          c.rating,
          client.browser,
          client.os,
          client.device,
          country,
          JSON.stringify({ ...rest, clientTs }),
        ];
        for (const [i, v] of row.entries()) cols[i]!.push(v);
      }
      await db.query(sql, cols);
    },
  };
}

export interface ReportOptions {
  app: string;
  since: Date;
  /** Exclusive end. Omitted: no end - everything since `since`, including events stamped this millisecond. */
  until?: Date;
  device?: "mobile" | "tablet" | "desktop";
  schema?: string;
}

/** p75 per route and metric - the input to `pulse-budgets vitals`. */
export async function vitalsReport(db: Queryable, o: ReportOptions) {
  const s = ident(o.schema ?? "pulse");
  const { rows } = await db.query<{ route: string; metric: string; p75: number; samples: number }>(
    `SELECT route, name AS metric,
            percentile_cont(0.75) WITHIN GROUP (ORDER BY value) AS p75,
            count(*)::int AS samples
       FROM ${s}.events
      WHERE kind = 'vital' AND app = $1 AND ts >= $2 AND ($3::timestamptz IS NULL OR ts < $3) AND ($4::text IS NULL OR device = $4)
      GROUP BY route, name
      ORDER BY route, name`,
    [o.app, o.since, o.until ?? null, o.device ?? null],
  );
  return { rows: rows.map((r) => ({ ...r, p75: Number(r.p75) })) };
}

/** Errors grouped by fingerprint: occurrences, sessions affected, releases seen in. */
export async function errorsReport(db: Queryable, o: ReportOptions & { limit?: number }) {
  const s = ident(o.schema ?? "pulse");
  const { rows } = await db.query<{
    fingerprint: string;
    type: string;
    message: string;
    occurrences: number;
    sessions: number;
    releases: string[];
    first_seen: Date;
    last_seen: Date;
  }>(
    `SELECT data->>'fingerprint' AS fingerprint,
            min(name) AS type,
            min(data->>'message') AS message,
            sum(value)::int AS occurrences,
            count(DISTINCT session)::int AS sessions,
            array_agg(DISTINCT release ORDER BY release) AS releases,
            min(ts) AS first_seen,
            max(ts) AS last_seen
       FROM ${s}.events
      WHERE kind = 'error' AND app = $1 AND ts >= $2 AND ($3::timestamptz IS NULL OR ts < $3)
      GROUP BY 1
      ORDER BY sessions DESC, occurrences DESC
      LIMIT $4`,
    [o.app, o.since, o.until ?? null, o.limit ?? 50],
  );
  return rows;
}
