process.env.PULSE_TEST_PG_URL ??= "postgres://pulse:pulse@localhost:55434/pulse";

// A DOM for unit tests, keeping Bun's own fetch, Request, Response and
// Headers: the collector tests need the real ones, not happy-dom's.
import { GlobalRegistrator } from "@happy-dom/global-registrator";

const keep = {
  fetch: globalThis.fetch,
  Request: globalThis.Request,
  Response: globalThis.Response,
  Headers: globalThis.Headers,
  ReadableStream: globalThis.ReadableStream,
  TextEncoder: globalThis.TextEncoder,
  TextDecoder: globalThis.TextDecoder,
  crypto: globalThis.crypto,
};
GlobalRegistrator.register({ url: "https://app.example.test/" });
Object.assign(globalThis, keep);
