export { Breadcrumbs, describeElement, type InstrumentOptions, instrument } from "./breadcrumbs.js";
export { fingerprint, looksLikeHash, normalizeFile, normalizeMessage } from "./fingerprint.js";
export { isExtensionFrame, parseStack } from "./stack.js";
export {
  type CaptureOptions,
  captureError,
  DEFAULT_IGNORE,
  type ErrorsOptions,
  ErrorTracker,
  errors,
  errorTracker,
} from "./tracker.js";
