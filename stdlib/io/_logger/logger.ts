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
interface LoggerRuntimeContext {
  readonly autoFlush: boolean;
  readonly pendingWrites: Set<Promise<void>>;
  readonly sinkList: readonly LogSink[];
  readonly writers: readonly WritableStreamDefaultWriter<LogEntry>[];
}

function enqueueWriterEntry(
  pendingWrites: Set<Promise<void>>,
  writer: WritableStreamDefaultWriter<LogEntry>,
  entry: LogEntry,
): void {
  const writePromise: Promise<void> = writer.write(entry).catch(() => {
    // Suppress sink write errors during background flush tracking.
  });
  pendingWrites.add(writePromise);
  void writePromise.finally(() => {
    pendingWrites.delete(writePromise);
  });
}

function emitToSinks(context: LoggerRuntimeContext, entry: LogEntry): void {
  for (let index = 0; index < context.writers.length; index += 1) {
    const sink = context.sinkList[index];
    const writer = context.writers[index];
    if (sink === undefined || writer === undefined) {
      continue;
    }
    const syncWriter = sinkSyncWriters.get(sink);
    if (syncWriter === undefined || !syncWriter(entry)) {
      enqueueWriterEntry(context.pendingWrites, writer, entry);
    }
  }
}

async function flushLoggerSinks(context: LoggerRuntimeContext): Promise<void> {
  await drainPendingWrites(context.pendingWrites);
  await Promise.all(
    context.sinkList.map(async (sink) => {
      const flushHandler = sinkFlushHandlers.get(sink);
      if (flushHandler !== undefined) {
        await flushHandler();
      }
    }),
  );
}

async function closeLoggerWriters(
  writers: readonly WritableStreamDefaultWriter<LogEntry>[],
): Promise<void> {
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

function resolveChildScopeName(parentScope: string | undefined, name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new TypeError("Logger scope name must not be empty");
  }
  return parentScope === undefined ? trimmed : `${parentScope}:${trimmed}`;
}

function buildLogEntry(
  activeFormat: LogFormat,
  emittedLevel: EmittedLogLevel,
  argumentsList: readonly unknown[],
  groupDepth: number,
  scopeName: string | undefined,
  shouldFlush: boolean,
): LogEntry {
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
  return { format: activeFormat, formatted, record, shouldFlush };
}

function createLevelMethods(
  emit: (emittedLevel: EmittedLogLevel, argumentsList: readonly unknown[]) => void,
): Pick<Logger, "debug" | "error" | "info" | "log" | "trace" | "warn"> {
  return {
    debug(...argumentsList: readonly unknown[]): void {
      emit(LOG_LEVEL.debug, argumentsList);
    },
    error(...argumentsList: readonly unknown[]): void {
      emit(LOG_LEVEL.error, argumentsList);
    },
    info(...argumentsList: readonly unknown[]): void {
      emit(LOG_LEVEL.info, argumentsList);
    },
    log(...argumentsList: readonly unknown[]): void {
      emit(LOG_LEVEL.info, argumentsList);
    },
    trace(...argumentsList: readonly unknown[]): void {
      emit(LOG_LEVEL.trace, argumentsList);
    },
    warn(...argumentsList: readonly unknown[]): void {
      emit(LOG_LEVEL.warn, argumentsList);
    },
  };
}

function createLoggerView(
  context: LoggerRuntimeContext,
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

  const resolveFormat = (): LogFormat =>
    ownFormat ?? (parent !== undefined ? parent.format : LOG_FORMAT.text);
  const resolveLevel = (): LogLevel =>
    ownLevel ?? (parent !== undefined ? parent.level : LOG_LEVEL.info);

  const emit = (emittedLevel: EmittedLogLevel, argumentsList: readonly unknown[]): void => {
    if (isDisposed || LOG_LEVEL_RANK[emittedLevel] < LOG_LEVEL_RANK[resolveLevel()]) {
      return;
    }
    emitToSinks(
      context,
      buildLogEntry(
        resolveFormat(),
        emittedLevel,
        argumentsList,
        groupDepth,
        scopeName,
        context.autoFlush,
      ),
    );
  };

  const instance: Logger = {
    ...createLevelMethods(emit),
    async [Symbol.asyncDispose](): Promise<void> {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      await instance.flush();
      if (isRoot) {
        await closeLoggerWriters(context.writers);
      }
    },
    get disposed(): boolean {
      return isDisposed;
    },
    flush(): Promise<void> {
      return flushLoggerSinks(context);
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
    get level(): LogLevel {
      return resolveLevel();
    },
    scope(name: string): Logger {
      return createLoggerView(
        context,
        undefined,
        undefined,
        resolveChildScopeName(scopeName, name),
        instance,
        false,
      );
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
  };

  return instance;
}

export function createLogger(options: LoggerOptions): Logger {
  const {
    autoFlush = false,
    format = LOG_FORMAT.text,
    level = LOG_LEVEL.info,
    scope,
    sinks,
  } = options;
  const sinkList = [...sinks];
  const context: LoggerRuntimeContext = {
    autoFlush,
    pendingWrites: new Set<Promise<void>>(),
    sinkList,
    writers: sinkList.map((sink) => sink.getWriter()),
  };
  return createLoggerView(context, format, level, scope, undefined, true);
}
