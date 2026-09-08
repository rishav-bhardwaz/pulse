import type { Sink, StoredEvent } from "./collector.js";

/** Keeps events in memory - for tests and local development. */
export class MemorySink implements Sink {
  readonly events: StoredEvent[] = [];
  async write(events: StoredEvent[]): Promise<void> {
    this.events.push(...events);
  }
}

/** One JSON line per event on stdout - for log-based pipelines. */
export function jsonLinesSink(
  write: (line: string) => void = (l) => process.stdout.write(`${l}\n`),
): Sink {
  return {
    async write(events) {
      for (const e of events) write(JSON.stringify(e));
    },
  };
}

/** Write to several sinks; fails if any fails, so the client retries. */
export function fanOut(...sinks: Sink[]): Sink {
  return {
    async write(events) {
      await Promise.all(sinks.map((s) => s.write(events)));
    },
  };
}
