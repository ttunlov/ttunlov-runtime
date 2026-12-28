/**
 * `ttunlov:io/logger`: Structured and plaintext logging built on pluggable
 * Web `WritableStream` sinks (`createConsoleSink`, `createFileSink`, or custom
 * streams), CLI-aligned ANSI coloring, hierarchical `scope()`, `group()` /
 * `groupEnd()`, and runtime-changeable log level and output format.
 *
 * @module
 */
export {
  formatLogJSONL,
  formatLogText,
  LOG_FORMAT,
  LOG_LEVEL,
} from "ttunlov:io/_logger/formatters";
export type {
  EmittedLogLevel,
  FormatLogTextOptions,
  LogEntry,
  LogFormat,
  LogLevel,
  LogRecord,
  LogSink,
} from "ttunlov:io/_logger/formatters";
export { createLogger } from "ttunlov:io/_logger/logger";
export type { Logger, LoggerOptions } from "ttunlov:io/_logger/logger";
export { createConsoleSink, createFileSink } from "ttunlov:io/_logger/sinks";
export type { ConsoleSinkOptions, FileSinkOptions } from "ttunlov:io/_logger/sinks";
