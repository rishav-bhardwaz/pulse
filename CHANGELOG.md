# Changelog

## 0.1.0

- `@rishav-bhardwaz/pulse-core`: the wire format; a batching client that sends
  with `fetch` while the page lives and `sendBeacon` when it is hidden
  (`text/plain`, so no CORS preflight); byte-limited batches, bounded retry
  queue, session-sticky nested sampling, `beforeSend` scrubbing, plugins.
- `@rishav-bhardwaz/pulse-collector`: a Web-standard handler with zod
  validation and size bounds, CORS allow-list, clock-skew correction, bot
  filtering, per-IP rate limits and coarse client/country enrichment.
