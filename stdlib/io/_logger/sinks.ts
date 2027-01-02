/**
 * Built-in console and file `WritableStream` log sinks and flush/sync registries.
 *
 * @module ttunlov:io/_logger/sinks
 * @internal
 */
import type { EmittedLogLevel, LogEntry, LogSink } from "ttunlov:io/_logger/formatters";
import type { WritableFileSystem } from "ttunlov:io/types";
import { formatLogText, LOG_FORMAT, LOG_LEVEL } from "ttunlov:io/_logger/formatters";
import { writeText as writeHostText } from "ttunlov:io/filesystem";
import { createStyler } from "ttunlov:text/ansi";

/**
 * Configuration options for `createConsoleSink()`.
 *
 * @example
 * ```ts
 * import type { ConsoleSinkOptions } from "ttunlov:io/logger";
 *
 * const options: ConsoleSinkOptions = { color: true, timestamps: true };
 * ```
 */
export interface ConsoleSinkOptions {
  /**
   * Flush each entry to `console` immediately on write.
   *
   * @default `true`
   */
  readonly autoFlush?: boolean;
  /** Override automatic TTY / `NO_COLOR` detection when specified. */
  readonly color?: boolean;
  /**
   * Include UTC timestamp prefix in plaintext mode.
   *
   * @default `true`
   */
  readonly timestamps?: boolean;
}

/**
 * Configuration options for `createFileSink()`.
 *
 * @example
 * ```ts
 * import type { FileSinkOptions } from "ttunlov:io/logger";
 *
 * const options: FileSinkOptions = { append: true, path: "logs/app.log" };
 * ```
 */
export interface FileSinkOptions {
  /**
   * Append to an existing file instead of truncating on first write.
   *
   * @default `true`
   */
  readonly append?: boolean;
  /**
   * Write each line to disk immediately instead of buffering until `flush()` or close.
   *
   * @default `false`
   */
  readonly autoFlush?: boolean;
  /**
   * Target `WritableFileSystem`. Uses `ttunlov:io/filesystem` when omitted.
   *
   * @default `undefined`
   */
  readonly fileSystem?: WritableFileSystem;
  /** Destination file path. */
  readonly path: string;
}

export const sinkFlushHandlers: WeakMap<LogSink, () => Promise<void> | void> = new WeakMap();
export const sinkSyncWriters: WeakMap<LogSink, (entry: LogEntry) => boolean> = new WeakMap();

function writeToConsole(level: EmittedLogLevel, output: string): void {
  switch (level) {
    case LOG_LEVEL.error:
      console.error(output);
      break;
    case LOG_LEVEL.warn:
      console.warn(output);
      break;
    case LOG_LEVEL.info:
    case LOG_LEVEL.debug:
    case LOG_LEVEL.trace:
      console.log(output);
      break;
  }
}

/**
 * Creates a pluggable `WritableStream<LogEntry>` sink that writes entries to
 * `console` (`console.error` for `error`, `console.warn` for `warn`, and
 * `console.log` for `info`/`debug`/`trace`), applying `cli/`-aligned ANSI
 * colors in plaintext mode.
 *
 * @param options Optional color and timestamp settings.
 * @returns `WritableStream<LogEntry>` console sink.
 *
 * @example
 * ```ts
 * import { createConsoleSink, createLogger } from "ttunlov:io/logger";
 *
 * const logger = createLogger({ sinks: [createConsoleSink()] });
 * logger.info("Hello");
 * ```
 */
export function createConsoleSink(options: ConsoleSinkOptions = {}): LogSink {
  const { autoFlush = true, color, timestamps = true } = options;
  const resolvedColor = color ?? createStyler().enabled;
  const bufferedEntries: { readonly level: EmittedLogLevel; readonly output: string }[] = [];

  function flushBuffer(): void {
    if (bufferedEntries.length === 0) {
      return;
    }
    const batch = bufferedEntries.splice(0);
    for (let index = 0; index < batch.length; index += 1) {
      const item = batch[index];
      if (item !== undefined) {
        writeToConsole(item.level, item.output);
      }
    }
  }

  const sink = new WritableStream<LogEntry>({
    close(): void {
      flushBuffer();
    },
    write(entry): void {
      const output =
        entry.format === LOG_FORMAT.jsonl
          ? entry.formatted
          : formatLogText(entry.record, { color: resolvedColor, timestamps });

      if (entry.shouldFlush || autoFlush) {
        flushBuffer();
        writeToConsole(entry.record.level, output);
      } else {
        bufferedEntries.push({ level: entry.record.level, output });
      }
    },
  });
  sinkFlushHandlers.set(sink, flushBuffer);
  sinkSyncWriters.set(sink, (entry): boolean => {
    if (!entry.shouldFlush && !autoFlush) {
      return false;
    }
    const output =
      entry.format === LOG_FORMAT.jsonl
        ? entry.formatted
        : formatLogText(entry.record, { color: resolvedColor, timestamps });
    flushBuffer();
    writeToConsole(entry.record.level, output);
    return true;
  });
  return sink;
}

/**
 * Creates a pluggable `WritableStream<LogEntry>` sink that writes uncolored
 * plaintext or JSON Lines entries (newline-terminated) to a file via
 * `options.fileSystem` or host `ttunlov:io/filesystem`.
 *
 * Buffers lines in memory by default (`autoFlush: false`) until `logger.flush()`
 * or stream close. Pass `autoFlush: true` (or `createLogger({ autoFlush: true })`)
 * to write immediately on every log call.
 *
 * @param options Destination file path, append/autoFlush flags, and optional `WritableFileSystem`.
 * @returns `WritableStream<LogEntry>` file sink.
 *
 * @example
 * ```ts
 * import { createFileSink, createLogger, LOG_FORMAT } from "ttunlov:io/logger";
 *
 * await using logger = createLogger({
 *   format: LOG_FORMAT.jsonl,
 *   sinks: [createFileSink({ path: "logs/app.jsonl" })],
 * });
 * logger.info("Booted");
 * ```
 */
export function createFileSink(options: FileSinkOptions): LogSink {
  const { append = true, autoFlush = false, fileSystem, path } = options;
  const bufferedLines: string[] = [];
  let hasWrittenFirstChunk = false;

  async function flushBuffer(): Promise<void> {
    if (bufferedLines.length === 0) {
      return;
    }
    const content = bufferedLines.splice(0).join("");
    const shouldAppend = append || hasWrittenFirstChunk;
    hasWrittenFirstChunk = true;

    const writeOptions = shouldAppend
      ? { append: true, create: true }
      : { create: true, truncate: true };

    if (fileSystem === undefined) {
      await writeHostText(path, content, writeOptions);
    } else {
      await fileSystem.writeText(path, content, writeOptions);
    }
  }

  const sink = new WritableStream<LogEntry>({
    async close(): Promise<void> {
      await flushBuffer();
    },
    async write(entry): Promise<void> {
      bufferedLines.push(`${entry.formatted}\n`);
      if (entry.shouldFlush || autoFlush) {
        await flushBuffer();
      }
    },
  });
  sinkFlushHandlers.set(sink, flushBuffer);
  return sink;
}
