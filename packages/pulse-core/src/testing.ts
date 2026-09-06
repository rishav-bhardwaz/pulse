import type { Batch } from "./events.js";
import type { SendOptions, Transport } from "./transport.js";

/** Records batches instead of sending them. `fail` makes sends unsettled. */
export class MemoryTransport implements Transport {
  readonly batches: (Batch & { unloading: boolean })[] = [];
  fail = false;

  async send(body: string, { unloading }: SendOptions): Promise<boolean> {
    if (this.fail) return false;
    this.batches.push({ ...(JSON.parse(body) as Batch), unloading });
    return true;
  }

  get events() {
    return this.batches.flatMap((b) => b.events);
  }
}
