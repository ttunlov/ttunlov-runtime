/**
 * `ttunlov:webapp/logger`: HTTP request logging middleware
 * (`createLoggerMiddleware`, `withLogger`) and `AsyncContext`-backed
 * `getLogger()` accessor bridging `ttunlov:io/logger` with `ttunlov:webapp/*`.
 */

import type { Logger } from "ttunlov:io/logger";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { RequestContext } from "ttunlov:webapp/request";
import type { EndpointCallback } from "ttunlov:webapp/router";
import { createConsoleSink, createLogger, LOG_FORMAT } from "ttunlov:io/logger";
import { HTTPError, HTTPRedirect } from "ttunlov:net/_http/types";
import { createDependencyContext } from "ttunlov:shared/dependency-injection";

/**
 * Configuration options for `createLoggerMiddleware()`.
 *
 * @example
 * ```ts
 * import { createConsoleSink, createLogger } from "ttunlov:io/logger";
 * import type { LoggerMiddlewareOptions } from "ttunlov:webapp/logger";
 *
 * const options: LoggerMiddlewareOptions = {
 *   logger: createLogger({ sinks: [createConsoleSink()] }).scope("http"),
 *   shouldLog: (context) => context.url.pathname !== "/health",
 * };
 * ```
 */
export interface LoggerMiddlewareOptions {
  /** Optional custom formatter overriding `"METHOD /path STATUS (X.Xms)"`. */
  readonly formatMessage?: (info: RequestLogInfo) => string;
  /**
   * Target `ttunlov:io/logger` instance.
   *
   * @default console-only logger
   */
  readonly logger?: Logger;
  /** Optional predicate to skip access logging for specific requests. */
  readonly shouldLog?: (context: RequestContext) => boolean;
}

/**
 * Completed request metadata passed to `LoggerMiddlewareOptions.formatMessage`.
 *
 * @example
 * ```ts
 * import type { RequestLogInfo } from "ttunlov:webapp/logger";
 *
 * function formatLine(info: RequestLogInfo): string {
 *   return `${info.context.request.method} ${info.context.url.pathname} ${info.status}`;
 * }
 * ```
 */
export interface RequestLogInfo {
  /** Matched `RequestContext`. */
  readonly context: RequestContext;
  /** Elapsed handler execution duration in milliseconds. */
  readonly durationMilliseconds: number;
  /** Returned `Response`, or `undefined` if the handler fell through or threw. */
  readonly response: Response | undefined;
  /** HTTP status code recorded for this request. */
  readonly status: number;
}

interface RequestLoggerSlot {
  logger: Logger;
}

let defaultWebAppLogger: Logger | undefined;

function getDefaultWebAppLogger(): Logger {
  defaultWebAppLogger ??= createLogger({
    sinks: [createConsoleSink()],
  });
  return defaultWebAppLogger;
}

const [withRequestLoggerSlot, getRequestLoggerSlot] = createDependencyContext<
  RequestLoggerSlot,
  EndpointCallback
>(() => ({ logger: getDefaultWebAppLogger() }), "logger");

function formatDefaultRequestMessage(info: RequestLogInfo): string {
  const duration = info.durationMilliseconds.toFixed(1);
  return `${info.context.request.method} ${info.context.url.pathname} ${info.status} (${duration}ms)`;
}

function emitRequestLog(
  logger: Logger,
  info: RequestLogInfo,
  formatMessage: (info: RequestLogInfo) => string,
): void {
  const message = formatMessage(info);
  const metadata = {
    durationMilliseconds: Number(info.durationMilliseconds.toFixed(2)),
    method: info.context.request.method,
    pathname: info.context.url.pathname,
    status: info.status,
  };

  const level = info.status >= 500 ? "error" : info.status >= 400 ? "warn" : "info";
  if (logger.format === LOG_FORMAT.jsonl) {
    logger[level](message, metadata);
  } else {
    logger[level](message);
  }
}

/**
 * Creates endpoint middleware that binds `logger` into `AsyncContext`
 * (accessible via `getLogger()`) and logs each completed request with method,
 * pathname, HTTP status, and duration.
 *
 * Maps status codes automatically (`5xx` → `error`, `4xx` → `warn`,
 * `1xx–3xx` → `info`) and records thrown `HTTPRedirect`, `HTTPError`, and
 * unhandled exceptions before rethrowing them.
 *
 * @param options Optional target `Logger`, `shouldLog` filter, and `formatMessage`.
 * @returns Composable endpoint middleware.
 *
 * @example
 * ```ts
 * import { createConsoleSink, createLogger } from "ttunlov:io/logger";
 * import { createLoggerMiddleware, getLogger } from "ttunlov:webapp/logger";
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 *
 * const logger = createLogger({ sinks: [createConsoleSink()] }).scope("http");
 * const router = defineRouter(
 *   useMiddleware(
 *     [createLoggerMiddleware({ logger })],
 *     defineEndpoint("/ping", () => {
 *       getLogger().info("Handling ping");
 *       return new Response("pong");
 *     }),
 *   ),
 * );
 * ```
 */
export function createLoggerMiddleware(
  options: LoggerMiddlewareOptions = {},
): Middleware<EndpointCallback> {
  const {
    formatMessage = formatDefaultRequestMessage,
    logger: providedLogger,
    shouldLog,
  } = options;

  return (callback) => {
    return withRequestLoggerSlot(async (context) => {
      const activeLogger = providedLogger ?? getDefaultWebAppLogger();
      getRequestLoggerSlot().logger = activeLogger;

      const startTime = performance.now();
      const logEnabled = shouldLog === undefined || shouldLog(context);
      let logResponse: Response | undefined;
      let logStatus: number | undefined;

      try {
        const outcome = await callback(context);
        if (outcome instanceof Response) {
          logResponse = outcome;
          logStatus = outcome.status;
        }
        return outcome;
      } catch (thrownError) {
        logStatus =
          thrownError instanceof HTTPRedirect || thrownError instanceof HTTPError
            ? thrownError.status
            : 500;
        throw thrownError;
      } finally {
        if (logEnabled && logStatus !== undefined) {
          emitRequestLog(
            activeLogger,
            {
              context,
              durationMilliseconds: performance.now() - startTime,
              response: logResponse,
              status: logStatus,
            },
            formatMessage,
          );
        }
      }
    });
  };
}

/**
 * Endpoint middleware binding a default console-backed `Logger` into
 * `AsyncContext` (`getLogger()`) and logging every matched request.
 *
 * @example
 * ```ts
 * import { withLogger } from "ttunlov:webapp/logger";
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 *
 * const router = defineRouter(
 *   useMiddleware([withLogger], defineEndpoint("/health", () => new Response("ok"))),
 * );
 * ```
 */
export const withLogger: Middleware<EndpointCallback> = createLoggerMiddleware();

/**
 * Returns the active request's `Logger` bound by `withLogger` or
 * `createLoggerMiddleware()`.
 *
 * @returns Active `Logger`.
 * @throws `Error` If called outside a `withLogger` / `createLoggerMiddleware()` scope.
 *
 * @example
 * ```ts
 * import { getLogger } from "ttunlov:webapp/logger";
 *
 * function logAction(userID: string): void {
 *   getLogger().info("Performed action", { userID });
 * }
 * ```
 */
export function getLogger(): Logger {
  return getRequestLoggerSlot().logger;
}
