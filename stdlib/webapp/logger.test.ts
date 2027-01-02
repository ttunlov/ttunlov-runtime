/**
 * Unit tests for `ttunlov:webapp/logger`: `createLoggerMiddleware`,
 * `withLogger`, `getLogger`, status-to-level mapping, `shouldLog`, and
 * `HTTPRedirect` / `HTTPError` logging.
 */

import type { LogEntry } from "ttunlov:io/logger";
import { createLogger, LOG_FORMAT, LOG_LEVEL } from "ttunlov:io/logger";
import { HTTPRedirect, NotFoundError } from "ttunlov:net/http";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { createLoggerMiddleware, getLogger } from "ttunlov:webapp/logger";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
import { createWebApp } from "ttunlov:webapp/server";

describe("ttunlov:webapp/logger", () => {
  test("logs requests with status-based severity, binds getLogger(), and respects shouldLog", async () => {
    expect(() => getLogger()).toThrow();

    const entries: LogEntry[] = [];
    await using baseLogger = createLogger({
      format: LOG_FORMAT.text,
      level: LOG_LEVEL.info,
      sinks: [
        new WritableStream<LogEntry>({
          write(entry): void {
            entries.push(entry);
          },
        }),
      ],
    });

    const httpLogger = baseLogger.scope("http");
    const router = defineRouter(
      useMiddleware(
        [
          createLoggerMiddleware({
            logger: httpLogger,
            shouldLog: (context) => context.url.pathname !== "/health",
          }),
        ],
        defineEndpoint("/health", () => new Response("ok")),
        defineEndpoint("/users/:id", ({ parameters }) => {
          getLogger().info("loading-user", parameters.id);
          return Response.json({ id: parameters.id });
        }),
        defineEndpoint("/redirect", () => {
          throw new HTTPRedirect("/login");
        }),
        defineEndpoint("/missing", () => {
          throw new NotFoundError("No such item");
        }),
        defineEndpoint("/crash", () => {
          throw new Error("boom");
        }),
      ),
    );
    const app = createWebApp({ router });

    // /health is skipped by shouldLog
    expect((await app.fetch("https://example.test/health")).status).toBe(200);
    // /users/42 logs handler message + 200 access log
    expect((await app.fetch("https://example.test/users/42")).status).toBe(200);
    // /redirect logs 303 at info
    expect((await app.fetch("https://example.test/redirect")).status).toBe(303);
    // /missing logs 404 at warn
    expect((await app.fetch("https://example.test/missing")).status).toBe(404);
    // /crash logs 500 at error
    expect((await app.fetch("https://example.test/crash")).status).toBe(500);

    await baseLogger.flush();

    expect(entries.length).toBe(5);
    expect(entries[0]?.record.scope).toBe("http");
    expect(entries[0]?.record.message).toBe("loading-user 42");
    expect(entries[1]?.record.level).toBe(LOG_LEVEL.info);
    expect(entries[1]?.record.message).toContain("GET /users/42 200");
    expect(entries[2]?.record.level).toBe(LOG_LEVEL.info);
    expect(entries[2]?.record.message).toContain("GET /redirect 303");
    expect(entries[3]?.record.level).toBe(LOG_LEVEL.warn);
    expect(entries[3]?.record.message).toContain("GET /missing 404");
    expect(entries[4]?.record.level).toBe(LOG_LEVEL.error);
    expect(entries[4]?.record.message).toContain("GET /crash 500");
  });

  test("emits structured metadata arguments when logger format is jsonl", async () => {
    const entries: LogEntry[] = [];
    await using jsonLogger = createLogger({
      format: LOG_FORMAT.jsonl,
      sinks: [
        new WritableStream<LogEntry>({
          write(entry): void {
            entries.push(entry);
          },
        }),
      ],
    });

    const router = defineRouter(
      useMiddleware(
        [createLoggerMiddleware({ logger: jsonLogger })],
        defineEndpoint("/items", () => new Response("created", { status: 201 })),
      ),
    );
    const app = createWebApp({ router });

    const response = await app.fetch("https://example.test/items", { method: "POST" });
    expect(response.status).toBe(201);
    await jsonLogger.flush();

    expect(entries.length).toBe(1);
    const firstEntry = entries[0];
    if (firstEntry === undefined) {
      throw new Error("Expected log entry");
    }
    const parsed: unknown = JSON.parse(firstEntry.formatted);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("level" in parsed) ||
      !("arguments" in parsed) ||
      !Array.isArray(parsed.arguments)
    ) {
      throw new TypeError("Expected JSON log entry with level and arguments");
    }
    const logArguments: unknown = parsed.arguments[1];
    if (typeof logArguments !== "object" || logArguments === null) {
      throw new TypeError("Expected structured log metadata object");
    }
    expect(parsed.level).toBe("info");
    expect("method" in logArguments ? logArguments.method : undefined).toBe("POST");
    expect("pathname" in logArguments ? logArguments.pathname : undefined).toBe("/items");
    expect("status" in logArguments ? logArguments.status : undefined).toBe(201);
    const durationMilliseconds =
      "durationMilliseconds" in logArguments ? logArguments.durationMilliseconds : undefined;
    expect(
      typeof durationMilliseconds === "number" ? durationMilliseconds : -1,
    ).toBeGreaterThanOrEqual(0);
  });
});
