/**
 * Logger types and `createLogger()` implementation for `ttunlov:io/logger`.
 *
 * @module
 * @internal
 */
import type {
  EmittedLogLevel,
  LogEntry,
  LogFormat,
  LogLevel,
  LogRecord,
  LogSink,
} from "ttunlov:io/_logger/formatters";
import type { AsyncDisposable } from "ttunlov:shared/types";
import {
  formatArgumentsMessage,
  formatLogJSONL,
  formatLogText,
  LOG_FORMAT,
  LOG_LEVEL,
  LOG_LEVEL_RANK,
} from "ttunlov:io/_logger/formatters";
import { sinkFlushHandlers, sinkSyncWriters } from "ttunlov:io/_logger/sinks";

async function drainPendingWrites(pendingWrites: ReadonlySet<Promise<void>>): Promise<void> {
  if (pendingWrites.size === 0) {
    return;
  }
  await Promise.all(Array.from(pendingWrites));
  await drainPendingWrites(pendingWrites);
}

/**
 * Configuration options for `createLogger()`.
 *
 * @example
 * ```ts
 * import { createConsoleSink, LOG_FORMAT, LOG_LEVEL, type LoggerOptions } from "ttunlov:io/logger";
 *
 * const options: LoggerOptions = {
 *   format: LOG_FORMAT.text,
 *   level: LOG_LEVEL.info,
 *   sinks: [createConsoleSink()],
 * };
 * ```
 */
export interface LoggerOptions {
  /** Force every sink to flush immediately after each log call, overriding sink `autoFlush` (default: `false`). */
  readonly autoFlush?: boolean;
  /** Initial output format (default: `LOG_FORMAT.text`). */
  readonly format?: LogFormat;
  /** Initial minimum severity level (default: `LOG_LEVEL.info`). */
  readonly level?: LogLevel;
  /** Optional initial scope label. */
  readonly scope?: string;
  /** Fixed list of `WritableStream<LogEntry>` sinks (immutable after creation). */
  readonly sinks: readonly LogSink[];
}

/**
 * Scoped, runtime-configurable logger dispatching to fixed `WritableStream`
 * sinks.
 *
 * @example
 * ```ts
 * import { createConsoleSink, createLogger, LOG_LEVEL } from "ttunlov:io/logger";
 *
 * await using logger = createLogger({ sinks: [createConsoleSink()] });
 * logger.setLevel(LOG_LEVEL.debug);
 * logger.info("Ready");
 * ```
 */
export interface Logger extends AsyncDisposable {
  /** Active output format (`"text"` or `"jsonl"`). */
  readonly format: LogFormat;
  /** Minimum severity level currently emitted. */
  readonly level: LogLevel;
  /** Current hierarchical scope name (for example `"http:auth"`), or `undefined`. */
  readonly scopeName: string | undefined;

  /** Logs at `debug` severity. */
  debug(...argumentsList: readonly unknown[]): void;
  /** Logs at `error` severity. */
  error(...argumentsList: readonly unknown[]): void;
  /** Awaits all queued sink writes without closing the sinks. */
  flush(): Promise<void>;
  /** Increments indentation depth, optionally logging `label` at `info` severity first. */
  group(label?: string): void;
  /** Decrements indentation depth (clamped at `0`). */
  groupEnd(): void;
  /** Logs at `info` severity. */
  info(...argumentsList: readonly unknown[]): void;
  /** Alias for `info()` matching `console.log()`. */
  log(...argumentsList: readonly unknown[]): void;
  /** Returns a scoped child logger sharing the same sinks and inheriting live `level`/`format`. */
  scope(name: string): Logger;
  /** Updates the active output format at runtime. */
  setFormat(format: LogFormat): void;
  /** Updates the minimum severity level at runtime. */
  setLevel(level: LogLevel): void;
  /** Logs at `trace` severity. */
  trace(...argumentsList: readonly unknown[]): void;
  /** Logs at `warn` severity. */
  warn(...argumentsList: readonly unknown[]): void;
}

/**
 * Creates a logger writing to a fixed list of `WritableStream<LogEntry>` sinks
 * with runtime-changeable `level` and `format`.
 *
 * @param options Sinks, initial level/format, autoFlush override, and optional initial scope.
 * @returns `Logger` instance implementing `AsyncDisposable`.
 *
 * @example
 * ```ts
 * import { createConsoleSink, createLogger, LOG_FORMAT, LOG_LEVEL } from "ttunlov:io/logger";
 *
 * await using logger = createLogger({
 *   format: LOG_FORMAT.text,
 *   level: LOG_LEVEL.info,
 *   sinks: [createConsoleSink()],
 * });
 * logger.info("Application started");
 * ```
 */
export function createLogger(options: LoggerOptions): Logger {
  const {
    autoFlush = false,
    format = LOG_FORMAT.text,
    level = LOG_LEVEL.info,
    scope,
    sinks,
  } = options;
  const sinkList = [...sinks];
  const writers = sinkList.map((sink) => sink.getWriter());
  const pendingWrites = new Set<Promise<void>>();

  function enqueueWriterEntry(
    writer: WritableStreamDefaultWriter<LogEntry>,
    entry: LogEntry,
  ): void {
    const writePromise = writer.write(entry).then(
      () => {
        pendingWrites.delete(writePromise);
      },
      () => {
        pendingWrites.delete(writePromise);
      },
    );
    pendingWrites.add(writePromise);
  }

  function createView(
    initialFormat: LogFormat | undefined,
    initialLevel: LogLevel | undefined,
    scopeName: string | undefined,
    parent: Logger | undefined,
    isRoot: boolean,
  ): Logger {
    let ownFormat = initialFormat;
    let ownLevel = initialLevel;
    let groupDepth = 0;
    let isDisposed = false;

    function resolveFormat(): LogFormat {
      if (ownFormat !== undefined) {
        return ownFormat;
      }
      return parent !== undefined ? parent.format : LOG_FORMAT.text;
    }

    function resolveLevel(): LogLevel {
      if (ownLevel !== undefined) {
        return ownLevel;
      }
      return parent !== undefined ? parent.level : LOG_LEVEL.info;
    }

    function emit(emittedLevel: EmittedLogLevel, argumentsList: readonly unknown[]): void {
      if (isDisposed) {
        return;
      }
      if (LOG_LEVEL_RANK[emittedLevel] < LOG_LEVEL_RANK[resolveLevel()]) {
        return;
      }

      const activeFormat = resolveFormat();
      const record: LogRecord = {
        arguments: [...argumentsList],
        groupDepth,
        level: emittedLevel,
        message: formatArgumentsMessage(argumentsList),
        scope: scopeName,
        timestamp: Temporal.Now.instant(),
      };
      const formatted =
        activeFormat === LOG_FORMAT.jsonl ? formatLogJSONL(record) : formatLogText(record);
      const entry: LogEntry = { format: activeFormat, formatted, record, shouldFlush: autoFlush };

      for (let index = 0; index < writers.length; index += 1) {
        const syncWriter = sinkSyncWriters.get(sinkList[index]!);
        if (syncWriter === undefined || !syncWriter(entry)) {
          enqueueWriterEntry(writers[index]!, entry);
        }
      }
    }

    const instance: Logger = {
      async [Symbol.asyncDispose](): Promise<void> {
        if (isDisposed) {
          return;
        }
        isDisposed = true;
        await instance.flush();
        if (isRoot) {
          await Promise.all(
            writers.map(async (writer) => {
              try {
                await writer.close();
              } finally {
                writer.releaseLock();
              }
            }),
          );
        }
      },
      debug(...argumentsList: readonly unknown[]): void {
        emit(LOG_LEVEL.debug, argumentsList);
      },
      get disposed(): boolean {
        return isDisposed;
      },
      error(...argumentsList: readonly unknown[]): void {
        emit(LOG_LEVEL.error, argumentsList);
      },
      async flush(): Promise<void> {
        await drainPendingWrites(pendingWrites);
        await Promise.all(
          sinkList.map(async (sink) => {
            const flushHandler = sinkFlushHandlers.get(sink);
            if (flushHandler !== undefined) {
              await flushHandler();
            }
          }),
        );
      },
      get format(): LogFormat {
        return resolveFormat();
      },
      group(label?: string): void {
        if (label !== undefined) {
          emit(LOG_LEVEL.info, [label]);
        }
        groupDepth += 1;
      },
      groupEnd(): void {
        if (groupDepth > 0) {
          groupDepth -= 1;
        }
      },
      info(...argumentsList: readonly unknown[]): void {
        emit(LOG_LEVEL.info, argumentsList);
      },
      get level(): LogLevel {
        return resolveLevel();
      },
      log(...argumentsList: readonly unknown[]): void {
        emit(LOG_LEVEL.info, argumentsList);
      },
      scope(name: string): Logger {
        const trimmed = name.trim();
        if (trimmed.length === 0) {
          throw new TypeError("Logger scope name must not be empty");
        }
        const nextScope = scopeName !== undefined ? `${scopeName}:${trimmed}` : trimmed;
        return createView(undefined, undefined, nextScope, instance, false);
      },
      get scopeName(): string | undefined {
        return scopeName;
      },
      setFormat(nextFormat: LogFormat): void {
        ownFormat = nextFormat;
      },
      setLevel(nextLevel: LogLevel): void {
        ownLevel = nextLevel;
      },
      trace(...argumentsList: readonly unknown[]): void {
        emit(LOG_LEVEL.trace, argumentsList);
      },
      warn(...argumentsList: readonly unknown[]): void {
        emit(LOG_LEVEL.warn, argumentsList);
      },
    };

    return instance;
  }

  return createView(format, level, scope, undefined, true);
}
