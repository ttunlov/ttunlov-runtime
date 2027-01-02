/**
 * Logging, stack traces, tables, grouping, counters, and timers.
 *
 * @module globalThis/console
 * @category Globals
 */

/**
 * Options controlling structural object inspection in `console.dir()`.
 *
 * @example
 * ```ts
 * const options: ConsoleDirOptions = {
 *   colors: true,
 *   depth: 3,
 *   showHidden: false,
 * };
 *
 * console.dir({ a: { b: { c: 1 } } }, options);
 * ```
 */
interface ConsoleDirOptions {
  /**
   * Enables or disables ANSI color codes when writing to a color-capable TTY
   * on desktop platforms.
   */
  readonly colors?: boolean;
  /**
   * Maximum recursion depth when formatting nested objects, arrays, `Map`s,
   * and `Set`s. Defaults to `2`. Passing `null` recurses without a depth limit while
   * guarding against circular references.
   */
  readonly depth?: number | null;
  /**
   * When `true`, includes non-enumerable own properties and symbol keys.
   * Defaults to `false`.
   */
  readonly showHidden?: boolean;
}

/**
 * Ambient interface describing the `globalThis.console` namespace object.
 *
 * Provides logging, formatting, grouping, counting, and timing methods.
 * Methods accepting `...data` support printf-style specifiers (`%s`,
 * `%d`, `%i`, `%f`, `%o`, `%O`, `%c`, `%%`) when the first argument is a
 * string.
 */
interface Console {
  /**
   * Logs an error when `condition` is falsy. Does nothing when truthy.
   *
   * @param condition Boolean expression to check (defaults to `false` when omitted).
   * @param data Optional message and format arguments printed when `condition` is falsy.
   *
   * @example
   * ```ts
   * function clampRatio(value: number): number {
   *   console.assert(value >= 0 && value <= 1, "Expected ratio in [0, 1], got %f", value);
   *   return Math.min(1, Math.max(0, value));
   * }
   *
   * console.log(clampRatio(1.5));
   * ```
   */
  assert(condition?: boolean, ...data: readonly unknown[]): void;

  /**
   * Resets active `console.group()` indentation and clears the screen when
   * attached to a TTY, otherwise does nothing.
   *
   * @example
   * ```ts
   * console.group("Boot");
   * console.log("Initializing...");
   * console.clear();
   * console.log("Ready");
   * ```
   */
  clear(): void;

  /**
   * Increments a per-thread counter named `label` and logs `<label>: <count>`
   * to the standard output stream.
   *
   * @param label Counter identifier (defaults to `"default"`).
   *
   * @example
   * ```ts
   * console.count("cache-hit");
   * console.count("cache-hit");
   * console.count();
   * ```
   */
  count(label?: string): void;

  /**
   * Resets the counter named `label` back to `0`. Emits a warning if no
   * counter exists for `label`.
   *
   * @param label Counter identifier (defaults to `"default"`).
   *
   * @example
   * ```ts
   * console.count("request");
   * console.countReset("request");
   * ```
   */
  countReset(label?: string): void;

  /**
   * Outputs a verbose diagnostic message to the debug/standard output stream.
   *
   * @param data Values and optional format string to log.
   *
   * @example
   * ```ts
   * const bytes = new Uint8Array([0xca, 0xfe]);
   * console.debug("Frame bytes (%d): %s", bytes.byteLength, bytes.toHex());
   * ```
   */
  debug(...data: readonly unknown[]): void;

  /**
   * Prints a structural inspection of `item` without interpreting format
   * specifiers.
   *
   * @param item Value to inspect.
   * @param options Optional `ConsoleDirOptions` controlling recursion depth, colors, and non-enumerable properties.
   *
   * @example
   * ```ts
   * const config = {
   *   host: "127.0.0.1",
   *   nested: { tls: true, ports: [8080, 8443] },
   * };
   *
   * console.dir(config, { depth: null, showHidden: false });
   * ```
   */
  dir(item?: unknown, options?: ConsoleDirOptions): void;

  /**
   * Outputs an error message to the standard error stream / OS error log
   * channel.
   *
   * @param data Values, `Error` instances, and optional format string to log.
   *
   * @example
   * ```ts
   * try {
   *   throw new DOMException("Request timed out", "TimeoutError");
   * } catch (error: unknown) {
   *   console.error("Sync failed:", error);
   * }
   * ```
   */
  error(...data: readonly unknown[]): void;

  /**
   * Logs `data` (if provided) and increases subsequent console indentation by
   * one level on the current runtime thread.
   *
   * @param data Optional group header values.
   *
   * @example
   * ```ts
   * console.group("Database migration");
   * console.log("Applying step 1");
   * console.groupEnd();
   * ```
   */
  group(...data: readonly unknown[]): void;

  /**
   * Opens a new indented log group with the same indentation behavior as
   * `console.group()`.
   *
   * @param data Optional group header values.
   *
   * @example
   * ```ts
   * console.groupCollapsed("Details");
   * console.debug("Row count: %d", 42);
   * console.groupEnd();
   * ```
   */
  groupCollapsed(...data: readonly unknown[]): void;

  /**
   * Exits the innermost active log group on the current runtime thread. No-op
   * when no group is active.
   *
   * @example
   * ```ts
   * console.group("Batch");
   * console.log("Processing item");
   * console.groupEnd();
   * ```
   */
  groupEnd(): void;

  /**
   * Outputs an informational message to the standard output stream / OS info
   * log channel.
   *
   * @param data Values and optional format string to log.
   *
   * @example
   * ```ts
   * console.info("Worker pool size: %d", navigator.hardwareConcurrency);
   * ```
   */
  info(...data: readonly unknown[]): void;

  /**
   * Outputs a general message to the standard output stream / OS default log
   * channel.
   *
   * @param data Values and optional format string to log.
   *
   * @example
   * ```ts
   * console.log("Listening on http://%s:%d", "127.0.0.1", 8080);
   * ```
   */
  log(...data: readonly unknown[]): void;

  /**
   * Renders an array or plain record of structured values as an aligned table.
   * Falls back to `console.log(tabularData)` when `tabularData` is not
   * tabular.
   *
   * @param tabularData Array or record to display.
   * @param properties Optional list of property names to include as columns.
   *
   * @example
   * ```ts
   * const routes = [
   *   { method: "GET", path: "/health", status: 200 },
   *   { method: "POST", path: "/items", status: 201 },
   * ];
   *
   * console.table(routes, ["method", "path"]);
   * ```
   */
  table(tabularData?: unknown, properties?: readonly string[]): void;

  /**
   * Starts a high-resolution monotonic timer identified by `label`. Emits a
   * warning if a timer with `label` is already active.
   *
   * @param label Timer identifier (defaults to `"default"`).
   *
   * @example
   * ```ts
   * console.time("hash");
   * await crypto.subtle.digest("SHA-256", new TextEncoder().encode("payload"));
   * console.timeEnd("hash");
   * ```
   */
  time(label?: string): void;

  /**
   * Stops the timer named `label` and logs its elapsed duration in
   * milliseconds. Emits a warning if `label` is not active.
   *
   * @param label Timer identifier (defaults to `"default"`).
   *
   * @example
   * ```ts
   * console.time("task");
   * console.timeEnd("task");
   * ```
   */
  timeEnd(label?: string): void;

  /**
   * Logs the current elapsed duration in milliseconds for an active timer
   * without stopping it, followed by any extra `data`. Emits a warning if
   * `label` is not active.
   *
   * @param label Timer identifier (defaults to `"default"`).
   * @param data Additional values to log alongside the elapsed duration.
   *
   * @example
   * ```ts
   * console.time("batch");
   * console.timeLog("batch", "checkpoint 1");
   * console.timeEnd("batch");
   * ```
   */
  timeLog(label?: string, ...data: readonly unknown[]): void;

  /**
   * Outputs `data` (prefixed with `Trace:`) followed by a call stack trace to
   * the standard error stream / OS error log channel.
   *
   * @param data Optional label and format arguments.
   *
   * @example
   * ```ts
   * function verifyOrder(orderId: string): void {
   *   console.trace("Verifying order %s", orderId);
   * }
   *
   * verifyOrder("ORD-1024");
   * ```
   */
  trace(...data: readonly unknown[]): void;

  /**
   * Outputs a warning message to the standard error stream / OS warning log
   * channel.
   *
   * @param data Values and optional format string to log.
   *
   * @example
   * ```ts
   * console.warn("Retrying request (%d/%d)", 1, 3);
   * ```
   */
  warn(...data: readonly unknown[]): void;
}

/**
 * Global `Console` singleton exposed on `globalThis`.
 *
 * @example
 * ```ts
 * function logStartup(sink: Console): void {
 *   sink.info("Application started");
 * }
 *
 * logStartup(console);
 * ```
 */
declare const console: Console;
