/**
 * Log severity/format constants, record types, and plaintext/JSONL formatters for `ttunlov:io/logger`.
 *
 * @module ttunlov:io/_logger/formatters
 * @internal
 */
import { coerceToString } from "ttunlov:shared/_values/guards";
import { createStyler } from "ttunlov:text/ansi";

/**
 * Supported log severity levels ordered from most verbose (`trace`) to
 * disabled (`silent`).
 *
 * @example
 * ```ts
 * import { LOG_LEVEL } from "ttunlov:io/logger";
 *
 * const level = LOG_LEVEL.info;
 * ```
 */
export const LOG_LEVEL: {
  readonly debug: "debug";
  readonly error: "error";
  readonly info: "info";
  readonly silent: "silent";
  readonly trace: "trace";
  readonly warn: "warn";
} = {
  debug: "debug",
  error: "error",
  info: "info",
  silent: "silent",
  trace: "trace",
  warn: "warn",
} as const;

/**
 * Union of supported log severity levels derived from `LOG_LEVEL`.
 *
 * @example
 * ```ts
 * import { LOG_LEVEL, type LogLevel } from "ttunlov:io/logger";
 *
 * const minimumLevel: LogLevel = LOG_LEVEL.warn;
 * ```
 */
export type LogLevel = (typeof LOG_LEVEL)[keyof typeof LOG_LEVEL];

/**
 * Supported logger output formats (`text` for human-readable plaintext,
 * `jsonl` for newline-delimited JSON Lines).
 *
 * @example
 * ```ts
 * import { LOG_FORMAT } from "ttunlov:io/logger";
 *
 * const format = LOG_FORMAT.jsonl;
 * ```
 */
export const LOG_FORMAT: {
  readonly jsonl: "jsonl";
  readonly text: "text";
} = {
  jsonl: "jsonl",
  text: "text",
} as const;

/**
 * Union of supported output formats derived from `LOG_FORMAT`.
 *
 * @example
 * ```ts
 * import { LOG_FORMAT, type LogFormat } from "ttunlov:io/logger";
 *
 * const format: LogFormat = LOG_FORMAT.text;
 * ```
 */
export type LogFormat = (typeof LOG_FORMAT)[keyof typeof LOG_FORMAT];

/**
 * Active severity level attached to an emitted `LogRecord` (excludes `silent`).
 *
 * @example
 * ```ts
 * import { LOG_LEVEL, type EmittedLogLevel } from "ttunlov:io/logger";
 *
 * const emitted: EmittedLogLevel = LOG_LEVEL.error;
 * ```
 */
export type EmittedLogLevel = Exclude<LogLevel, "silent">;

/**
 * Structured representation of a single emitted log event.
 *
 * @example
 * ```ts
 * import type { LogRecord } from "ttunlov:io/logger";
 *
 * function isErrorRecord(record: LogRecord): boolean {
 *   return record.level === "error";
 * }
 * ```
 */
export interface LogRecord {
  /** Raw arguments passed to the logging method. */
  readonly arguments: readonly unknown[];
  /** Active `group()` indentation depth (`0` when ungrouped). */
  readonly groupDepth: number;
  /** Severity level of this entry. */
  readonly level: EmittedLogLevel;
  /** Space-joined string rendering of `arguments`. */
  readonly message: string;
  /** Hierarchical scope label (for example `"http:auth"`), or `undefined`. */
  readonly scope: string | undefined;
  /** UTC emission instant captured from `Temporal.Now.instant()`. */
  readonly timestamp: Readonly<Temporal.Instant>;
}

/**
 * Envelope delivered to every `LogSink` (`WritableStream<LogEntry>`).
 *
 * @example
 * ```ts
 * import type { LogEntry } from "ttunlov:io/logger";
 *
 * const sink = new WritableStream<LogEntry>({
 *   write(entry) {
 *     void entry.formatted;
 *   },
 * });
 * ```
 */
export interface LogEntry {
  /** Active `LogFormat` on the logger when this entry was emitted. */
  readonly format: LogFormat;
  /** Uncolored pre-formatted line matching `format` (plaintext or JSONL). */
  readonly formatted: string;
  /** Underlying structured `LogRecord`. */
  readonly record: LogRecord;
  /** `true` when `createLogger({ autoFlush: true })` overrides sink buffering. */
  readonly shouldFlush: boolean;
}

/**
 * Pluggable destination stream receiving emitted `LogEntry` items.
 *
 * @example
 * ```ts
 * import type { LogEntry, LogSink } from "ttunlov:io/logger";
 *
 * const memorySink: LogSink = new WritableStream<LogEntry>({
 *   write() {},
 * });
 * ```
 */
export type LogSink = WritableStream<LogEntry>;

/**
 * Formatting options for `formatLogText()`.
 *
 * @example
 * ```ts
 * import type { FormatLogTextOptions } from "ttunlov:io/logger";
 *
 * const options: FormatLogTextOptions = { color: true, timestamps: false };
 * ```
 */
export interface FormatLogTextOptions {
  /**
   * Enable or disable ANSI styling.
   *
   * @default `false`
   */
  readonly color?: boolean;
  /**
   * Include UTC timestamp prefix.
   *
   * @default `true`
   */
  readonly timestamps?: boolean;
}

export const LOG_LEVEL_RANK: Readonly<Record<LogLevel, number>> = {
  debug: 20,
  error: 50,
  info: 30,
  silent: 60,
  trace: 10,
  warn: 40,
};

function createJSONSanitizer(): (value: unknown) => unknown {
  const seen = new WeakSet<object>();

  function sanitizeValue(value: unknown): unknown {
    if (value === null || value === undefined) {
      return value;
    }
    if (typeof value === "bigint") {
      return `${value.toString()}n`;
    }
    if (typeof value === "symbol" || typeof value === "function") {
      return String(value);
    }
    if (value instanceof Error) {
      return {
        message: value.message,
        name: value.name,
        ...(value.stack === undefined ? {} : { stack: value.stack }),
      };
    }
    if (typeof value === "object") {
      if (seen.has(value)) {
        return "[Circular]";
      }
      seen.add(value);
      if (Array.isArray(value)) {
        return value.map((item) => sanitizeValue(item));
      }
      const plain: Record<string, unknown> = {};
      for (const key of Object.keys(value)) {
        plain[key] = sanitizeValue(Reflect.get(value, key));
      }
      return plain;
    }
    return value;
  }

  return sanitizeValue;
}

function formatSingleArgument(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof Error) {
    return value.stack ?? `${value.name}: ${value.message}`;
  }
  if (typeof value === "bigint") {
    return `${value.toString()}n`;
  }
  if (typeof value === "object" && value !== null) {
    try {
      return JSON.stringify(createJSONSanitizer()(value));
    } catch {
      return coerceToString(value);
    }
  }
  return String(value);
}

export function formatArgumentsMessage(argumentsList: readonly unknown[]): string {
  const parts: string[] = [];
  for (let index = 0; index < argumentsList.length; index += 1) {
    parts.push(formatSingleArgument(argumentsList[index]));
  }
  return parts.join(" ");
}

function formatLevelPrefix(
  level: EmittedLogLevel,
  styler: ReturnType<typeof createStyler>,
): string {
  switch (level) {
    case LOG_LEVEL.error:
      return styler.bold(styler.red("error:"));
    case LOG_LEVEL.warn:
      return styler.bold(styler.yellow("warn:"));
    case LOG_LEVEL.info:
      return styler.bold(styler.cyan("info:"));
    case LOG_LEVEL.debug:
      return styler.bold(styler.magenta("debug:"));
    case LOG_LEVEL.trace:
      return styler.dim("trace:");
    default:
      return "";
  }
}

/**
 * Formats a `LogRecord` as a single human-readable plaintext line using
 * `cli/`-aligned prefixing and optional ANSI colors.
 *
 * @param record Structured log record to format.
 * @param options Optional color and timestamp flags.
 * @returns Single formatted plaintext line (without a trailing newline).
 *
 * @example
 * ```ts
 * import { formatLogText, LOG_LEVEL } from "ttunlov:io/logger";
 *
 * const line = formatLogText({
 *   arguments: ["Ready"],
 *   groupDepth: 0,
 *   level: LOG_LEVEL.info,
 *   message: "Ready",
 *   scope: "http",
 *   timestamp: Temporal.Now.instant(),
 * });
 * ```
 */
export function formatLogText(record: LogRecord, options: FormatLogTextOptions = {}): string {
  const { color = false, timestamps = true } = options;
  const styler = createStyler({ enabled: color });
  const indentation = record.groupDepth > 0 ? "  ".repeat(record.groupDepth) : "";

  const segments: string[] = [];
  if (timestamps) {
    segments.push(styler.dim(record.timestamp.toString()));
  }
  segments.push(formatLevelPrefix(record.level, styler));
  if (record.scope !== undefined && record.scope.length > 0) {
    segments.push(styler.dim(`[${record.scope}]`));
  }
  if (record.message.length > 0) {
    segments.push(record.message);
  }

  return `${indentation}${segments.join(" ")}`;
}

/**
 * Formats a `LogRecord` as a single JSON Lines (`jsonl`) object string without
 * a trailing newline.
 *
 * @param record Structured log record to serialize.
 * @returns Compact JSON string representing `record`.
 *
 * @example
 * ```ts
 * import { formatLogJSONL, LOG_LEVEL } from "ttunlov:io/logger";
 *
 * const line = formatLogJSONL({
 *   arguments: ["Started"],
 *   groupDepth: 0,
 *   level: LOG_LEVEL.info,
 *   message: "Started",
 *   scope: undefined,
 *   timestamp: Temporal.Now.instant(),
 * });
 * ```
 */
export function formatLogJSONL(record: LogRecord): string {
  const sanitize = createJSONSanitizer();
  const hasStructuredArguments =
    record.arguments.length > 1 ||
    (record.arguments.length === 1 && typeof record.arguments[0] !== "string");

  const payload = {
    level: record.level,
    message: record.message,
    timestamp: record.timestamp.toString(),
    ...(record.scope !== undefined && record.scope.length > 0 ? { scope: record.scope } : {}),
    ...(record.groupDepth > 0 ? { groupDepth: record.groupDepth } : {}),
    ...(hasStructuredArguments
      ? { arguments: record.arguments.map((argument) => sanitize(argument)) }
      : {}),
  };

  return JSON.stringify(payload);
}
