/**
 * Unit tests for `ttunlov:io/logger`: level filtering, runtime `setLevel` /
 * `setFormat`, hierarchical `scope()`, `group()` / `groupEnd()`, ANSI plaintext
 * and JSON Lines formatting, `createFileSink`, `createConsoleSink`, and custom
 * `WritableStream<LogEntry>` sinks.
 */

import type { LogEntry } from "ttunlov:io/logger";
import {
  createConsoleSink,
  createFileSink,
  createLogger,
  formatLogJSONL,
  formatLogText,
  LOG_FORMAT,
  LOG_LEVEL,
} from "ttunlov:io/logger";
import { createWritableMemoryFileSystem } from "ttunlov:io/memory";
import { isPlainRecord } from "ttunlov:shared/values";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { hasANSI, strip } from "ttunlov:text/ansi";

function createMemorySink(): {
  readonly entries: LogEntry[];
  readonly isClosed: () => boolean;
  readonly sink: WritableStream<LogEntry>;
} {
  const entries: LogEntry[] = [];
  let closed = false;
  const sink = new WritableStream<LogEntry>({
    close(): void {
      closed = true;
    },
    write(entry): void {
      entries.push(entry);
    },
  });
  return { entries, isClosed: () => closed, sink };
}

describe("ttunlov:io/logger", () => {
  test("filters by level and supports runtime setLevel and setFormat changes", async () => {
    const capture = createMemorySink();
    const logger = createLogger({
      format: LOG_FORMAT.text,
      level: LOG_LEVEL.info,
      sinks: [capture.sink],
    });

    expect(logger.level).toBe(LOG_LEVEL.info);
    expect(logger.format).toBe(LOG_FORMAT.text);
    expect(logger.scopeName).toBeUndefined();

    logger.trace("ignored-trace");
    logger.debug("ignored-debug");
    logger.log("hello", "world");
    logger.warn("careful");

    logger.setLevel(LOG_LEVEL.debug);
    logger.setFormat(LOG_FORMAT.jsonl);
    expect(logger.level).toBe(LOG_LEVEL.debug);
    expect(logger.format).toBe(LOG_FORMAT.jsonl);

    logger.debug("details", { count: 3 });

    logger.setLevel(LOG_LEVEL.silent);
    logger.error("silenced-error");

    await logger.flush();

    expect(capture.entries.length).toBe(3);
    const [firstEntry, secondEntry, thirdEntry] = capture.entries;
    if (firstEntry === undefined || secondEntry === undefined || thirdEntry === undefined) {
      throw new Error("Expected three captured log entries");
    }
    expect(firstEntry.record.level).toBe(LOG_LEVEL.info);
    expect(firstEntry.formatted).toContain("info: hello world");
    expect(secondEntry.record.level).toBe(LOG_LEVEL.warn);
    expect(secondEntry.formatted).toContain("warn: careful");

    expect(thirdEntry.format).toBe(LOG_FORMAT.jsonl);
    const parsed: unknown = JSON.parse(thirdEntry.formatted);
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["level"]).toBe("debug");
      expect(parsed["message"]).toBe('details {"count":3}');
      expect(parsed["arguments"]).toEqual(["details", { count: 3 }]);
    }

    await logger[Symbol.asyncDispose]();
    expect(logger.disposed).toBe(true);
    expect(capture.isClosed()).toBe(true);
  });

  test("scope() creates hierarchical child loggers inheriting parent level and format", async () => {
    const capture = createMemorySink();
    await using logger = createLogger({
      format: LOG_FORMAT.text,
      level: LOG_LEVEL.warn,
      sinks: [capture.sink],
    });

    const httpLogger = logger.scope("http");
    const authLogger = httpLogger.scope("auth");

    expect(httpLogger.scopeName).toBe("http");
    expect(authLogger.scopeName).toBe("http:auth");
    expect(() => logger.scope("   ")).toThrow(TypeError);

    authLogger.info("filtered-by-parent");
    logger.setLevel(LOG_LEVEL.info);
    authLogger.info("now-visible");

    // Child override decouples only that child
    authLogger.setFormat(LOG_FORMAT.jsonl);
    httpLogger.info("still-text");
    authLogger.info("child-jsonl");

    // Disposing a scoped child does not close the root logger's sinks
    await authLogger[Symbol.asyncDispose]();
    expect(authLogger.disposed).toBe(true);
    expect(capture.isClosed()).toBe(false);
    authLogger.error("ignored-after-child-dispose");
    httpLogger.warn("parent-still-alive");

    await logger.flush();

    expect(capture.entries.length).toBe(4);
    const [firstEntry, secondEntry, thirdEntry, fourthEntry] = capture.entries;
    if (
      firstEntry === undefined ||
      secondEntry === undefined ||
      thirdEntry === undefined ||
      fourthEntry === undefined
    ) {
      throw new Error("Expected four captured log entries");
    }
    expect(firstEntry.formatted).toContain("info: [http:auth] now-visible");
    expect(secondEntry.format).toBe(LOG_FORMAT.text);
    expect(secondEntry.formatted).toContain("info: [http] still-text");
    expect(thirdEntry.format).toBe(LOG_FORMAT.jsonl);
    const childJSON: unknown = JSON.parse(thirdEntry.formatted);
    expect(isPlainRecord(childJSON)).toBe(true);
    if (isPlainRecord(childJSON)) {
      expect(childJSON["scope"]).toBe("http:auth");
      expect(childJSON["message"]).toBe("child-jsonl");
    }
    expect(fourthEntry.formatted).toContain("warn: [http] parent-still-alive");
  });

  test("group() and groupEnd() indent plaintext lines and record groupDepth in JSONL", async () => {
    const capture = createMemorySink();
    await using logger = createLogger({
      format: LOG_FORMAT.text,
      level: LOG_LEVEL.info,
      sinks: [capture.sink],
    });

    logger.group("Build");
    logger.info("Compiling");
    logger.setFormat(LOG_FORMAT.jsonl);
    logger.info("Linking");
    logger.groupEnd();
    logger.groupEnd(); // clamps cleanly at 0
    logger.setFormat(LOG_FORMAT.text);
    logger.info("Done");

    await logger.flush();

    expect(capture.entries.length).toBe(4);
    const [firstEntry, secondEntry, thirdEntry, fourthEntry] = capture.entries;
    if (
      firstEntry === undefined ||
      secondEntry === undefined ||
      thirdEntry === undefined ||
      fourthEntry === undefined
    ) {
      throw new Error("Expected four captured log entries");
    }
    expect(firstEntry.record.groupDepth).toBe(0);
    expect(firstEntry.formatted.startsWith("  ")).toBe(false);
    expect(secondEntry.record.groupDepth).toBe(1);
    expect(secondEntry.formatted.startsWith("  ")).toBe(true);
    const jsonLine: unknown = JSON.parse(thirdEntry.formatted);
    expect(isPlainRecord(jsonLine)).toBe(true);
    if (isPlainRecord(jsonLine)) {
      expect(jsonLine["groupDepth"]).toBe(1);
    }
    expect(fourthEntry.record.groupDepth).toBe(0);
    expect(fourthEntry.formatted.startsWith("  ")).toBe(false);
  });

  test("formatLogText styles prefixes with ANSI when color is enabled and formatLogJSONL handles Errors and circular refs", () => {
    const circular: Record<string, unknown> = { label: "loop" };
    circular["self"] = circular;
    const sampleError = new Error("boom");

    const record = {
      arguments: [sampleError, circular, 42n],
      groupDepth: 0,
      level: LOG_LEVEL.error,
      message: "boom",
      scope: "worker",
      timestamp: Temporal.Instant.from("2026-12-27T00:35:00Z"),
    } as const;

    const colored = formatLogText(record, { color: true });
    expect(hasANSI(colored)).toBe(true);
    expect(strip(colored)).toBe("2026-12-27T00:35:00Z error: [worker] boom");

    const plain = formatLogText(record, { color: false, timestamps: false });
    expect(hasANSI(plain)).toBe(false);
    expect(plain).toBe("error: [worker] boom");

    const jsonLine = formatLogJSONL(record);
    const parsed: unknown = JSON.parse(jsonLine);
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["level"]).toBe("error");
      const parsedArguments = parsed["arguments"];
      expect(Array.isArray(parsedArguments)).toBe(true);
      if (Array.isArray(parsedArguments)) {
        const firstArgument: unknown = parsedArguments[0];
        const secondArgument: unknown = parsedArguments[1];
        expect(isPlainRecord(firstArgument)).toBe(true);
        if (isPlainRecord(firstArgument)) {
          expect(firstArgument["message"]).toBe("boom");
        }
        expect(isPlainRecord(secondArgument)).toBe(true);
        if (isPlainRecord(secondArgument)) {
          expect(secondArgument["self"]).toBe("[Circular]");
        }
        expect(parsedArguments[2]).toBe("42n");
      }
    }
  });

  test("createFileSink writes and appends lines via WritableFileSystem and createConsoleSink is writable", async () => {
    const memoryFS = createWritableMemoryFileSystem({
      "logs/existing.log": "prior line\n",
    });

    await using appendLogger = createLogger({
      format: LOG_FORMAT.jsonl,
      sinks: [
        createFileSink({ append: true, fileSystem: memoryFS, path: "logs/existing.log" }),
        createFileSink({ append: false, fileSystem: memoryFS, path: "logs/fresh.log" }),
        createConsoleSink({ color: false }),
      ],
    });

    appendLogger.info("first");
    appendLogger.warn("second");
    await appendLogger.flush();

    const appendedLines = (await memoryFS.readText("logs/existing.log")).trim().split("\n");
    expect(appendedLines.length).toBe(3);
    expect(appendedLines[0]).toBe("prior line");
    const firstAppended: unknown = JSON.parse(appendedLines[1] ?? "");
    expect(isPlainRecord(firstAppended)).toBe(true);
    if (isPlainRecord(firstAppended)) {
      expect(firstAppended["message"]).toBe("first");
    }
    const secondAppended: unknown = JSON.parse(appendedLines[2] ?? "");
    expect(isPlainRecord(secondAppended)).toBe(true);
    if (isPlainRecord(secondAppended)) {
      expect(secondAppended["message"]).toBe("second");
    }

    const freshLines = (await memoryFS.readText("logs/fresh.log")).trim().split("\n");
    expect(freshLines.length).toBe(2);
    const firstFresh: unknown = JSON.parse(freshLines[0] ?? "");
    expect(isPlainRecord(firstFresh)).toBe(true);
    if (isPlainRecord(firstFresh)) {
      expect(firstFresh["message"]).toBe("first");
    }
    const secondFresh: unknown = JSON.parse(freshLines[1] ?? "");
    expect(isPlainRecord(secondFresh)).toBe(true);
    if (isPlainRecord(secondFresh)) {
      expect(secondFresh["message"]).toBe("second");
    }
  });

  test("autoFlush defaults to false on file sinks and createLogger({ autoFlush: true }) overrides sub-sinks", async () => {
    const memoryFS = createWritableMemoryFileSystem();

    // Default file sink buffers until flush()
    await using bufferedLogger = createLogger({
      format: LOG_FORMAT.jsonl,
      sinks: [createFileSink({ fileSystem: memoryFS, path: "buffered.jsonl" })],
    });
    bufferedLogger.info("queued");
    await Promise.resolve();
    expect(await memoryFS.exists("buffered.jsonl")).toBe(false);
    await bufferedLogger.flush();
    expect(await memoryFS.exists("buffered.jsonl")).toBe(true);

    // createLogger({ autoFlush: true }) overrides createFileSink({ autoFlush: false })
    await using immediateLogger = createLogger({
      autoFlush: true,
      format: LOG_FORMAT.jsonl,
      sinks: [createFileSink({ autoFlush: false, fileSystem: memoryFS, path: "immediate.jsonl" })],
    });
    immediateLogger.info("right-now");
    // Wait one microtask for the async writeText promise to settle without calling flush()
    await new Promise<void>((resolve) => {
      queueMicrotask(resolve);
    });
    expect(await memoryFS.exists("immediate.jsonl")).toBe(true);
    expect(await memoryFS.readText("immediate.jsonl")).toContain("right-now");
  });
});
