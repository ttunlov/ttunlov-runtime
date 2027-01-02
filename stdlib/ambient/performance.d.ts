/**
 * High-resolution monotonic timing, User Timing marks and measures, and Performance Timeline observation on `globalThis.performance`.
 *
 * @module globalThis/performance
 * @category Globals
 */

/**
 * Options accepted by `performance.mark()` and `new PerformanceMark()`.
 *
 * @example
 * ```ts
 * const mark = performance.mark("boot:ready", {
 *   startTime: performance.now(),
 *   detail: { mode: "headless" },
 * });
 * console.log(mark.detail);
 * ```
 */
interface PerformanceMarkOptions {
  /** Arbitrary metadata associated with the mark. */
  readonly detail?: unknown;
  /** Explicit timestamp in milliseconds (defaults to `performance.now()`). */
  readonly startTime?: number;
}

/**
 * Options for the second argument of `performance.measure()`.
 *
 * @example
 * ```ts
 * const startMs = performance.now();
 * const measure = performance.measure("synthetic-step", {
 *   start: startMs,
 *   duration: 12.5,
 *   detail: { step: "layout" },
 * });
 * console.log(measure.duration);
 * ```
 */
interface PerformanceMeasureOptions {
  /** Custom metadata attached to the measure. */
  readonly detail?: unknown;
  /** Explicit duration in milliseconds (must be paired with `start` or `end`, not both). */
  readonly duration?: number;
  /** End timestamp or mark name (defaults to `performance.now()`). */
  readonly end?: number | string;
  /** Start timestamp or mark name. */
  readonly start?: number | string;
}

/**
 * Subscription options for `PerformanceObserver.observe()`.
 *
 * @example
 * ```ts
 * const init: PerformanceObserverInit = {
 *   type: "mark",
 *   buffered: true,
 * };
 *
 * const observer = new PerformanceObserver((list: PerformanceObserverEntryList) => {
 *   console.log(`Buffered marks: ${list.getEntries().length}`);
 * });
 * observer.observe(init);
 * ```
 */
interface PerformanceObserverInit {
  /** When `true` with `type`, delivers previously recorded entries of that type immediately. */
  readonly buffered?: boolean;
  /** Array of entry types to observe (cannot be combined with `type` or `buffered`). */
  readonly entryTypes?: readonly string[];
  /** Single entry type to observe. */
  readonly type?: string;
}

/**
 * Base class for timeline entries such as `PerformanceMark` and `PerformanceMeasure`.
 *
 * @example
 * ```ts
 * performance.mark("checkpoint");
 * const entries: PerformanceEntry[] = performance.getEntriesByName("checkpoint", "mark");
 * const first = entries[0];
 * if (first !== undefined) {
 *   console.log(first.name, first.startTime);
 * }
 * ```
 */
declare class PerformanceEntry {
  /** Duration in milliseconds (`0` for marks). */
  readonly duration: number;
  /** Entry type (`"mark"` or `"measure"`). */
  readonly entryType: string;
  /** Entry name. */
  readonly name: string;
  /** Start timestamp in milliseconds relative to `performance.timeOrigin`. */
  readonly startTime: number;
  /**
   * Returns a plain JSON-serializable representation of the entry.
   *
   * @returns Plain object containing the entry's fields.
   */
  toJSON(): Record<string, unknown>;
}

/**
 * Named timestamp created via `performance.mark()` or `new PerformanceMark()`.
 *
 * @example
 * ```ts
 * const mark = new PerformanceMark("custom-init", { detail: { stage: 1 } });
 * console.log(JSON.stringify(mark));
 * ```
 */
declare class PerformanceMark extends PerformanceEntry {
  /** Custom metadata attached to the mark (structured-cloned). */
  readonly detail: unknown;
  /** Entry type string `"mark"`. */
  readonly entryType: "mark";

  /**
   * Creates a new `PerformanceMark`.
   *
   * @param markName Name of the mark.
   * @param markOptions Optional `PerformanceMarkOptions` (`startTime`, `detail`).
   * @throws `TypeError` When `markOptions.startTime` is negative.
   */
  constructor(markName: string, markOptions?: PerformanceMarkOptions);
}

/**
 * Duration measurement created by `performance.measure()`.
 *
 * @example
 * ```ts
 * performance.mark("a");
 * performance.mark("b");
 * const span: PerformanceMeasure = performance.measure("a-to-b", "a", "b");
 * console.log(span.entryType, span.duration);
 * ```
 */
declare class PerformanceMeasure extends PerformanceEntry {
  /** Custom metadata attached to the measure. */
  readonly detail: unknown;
  /** Entry type string, always `"measure"`. */
  readonly entryType: "measure";
}

/**
 * Container of entries delivered to a `PerformanceObserverCallback`.
 *
 * @example
 * ```ts
 * const observer = new PerformanceObserver((list: PerformanceObserverEntryList) => {
 *   const measures = list.getEntriesByType("measure");
 *   console.log(`Observed ${measures.length} measure(s)`);
 * });
 * observer.observe({ type: "measure" });
 * ```
 */
declare class PerformanceObserverEntryList {
  /**
   * Returns all entries in this batch.
   *
   * @returns Array of observed `PerformanceEntry` objects.
   */
  getEntries(): PerformanceEntry[];
  /**
   * Filters the batch by `name` and optional `type`.
   *
   * @param name Entry name to match.
   * @param type Optional `entryType` to match.
   * @returns Matching `PerformanceEntry` objects.
   */
  getEntriesByName(name: string, type?: string): PerformanceEntry[];
  /**
   * Filters the batch by `entryType === type`.
   *
   * @param type Entry type to match.
   * @returns Matching `PerformanceEntry` objects.
   */
  getEntriesByType(type: string): PerformanceEntry[];
}

/**
 * Callback invoked by `PerformanceObserver` when matching entries are recorded.
 *
 * @param entries Batch of recorded entries.
 * @param observer The `PerformanceObserver` instance delivering the entries.
 * @example
 * ```ts
 * function handleEntries(entries: PerformanceObserverEntryList, observer: PerformanceObserver): void {
 *   console.log(`Batch size: ${entries.getEntries().length}`);
 *   observer.disconnect();
 * }
 *
 * const handler: PerformanceObserverCallback = handleEntries;
 * const observer = new PerformanceObserver(handler);
 * observer.observe({ entryTypes: ["mark"] });
 * ```
 */
type PerformanceObserverCallback = (
  entries: PerformanceObserverEntryList,
  observer: PerformanceObserver,
) => void;

/**
 * Subscribes asynchronously to new entries recorded in the performance timeline.
 *
 * @example
 * ```ts
 * const observer = new PerformanceObserver((list: PerformanceObserverEntryList) => {
 *   for (const entry of list.getEntries()) {
 *     console.log(`${entry.entryType}: ${entry.name} (${entry.duration.toFixed(2)}ms)`);
 *   }
 * });
 *
 * observer.observe({ entryTypes: ["mark", "measure"] });
 * performance.mark("work:start");
 * performance.mark("work:end");
 * performance.measure("work:total", "work:start", "work:end");
 * ```
 */
declare class PerformanceObserver {
  /** List of entry types supported for observation (such as `"mark"` and `"measure"`). */
  static readonly supportedEntryTypes: readonly string[];

  /**
   * Creates a new `PerformanceObserver`.
   *
   * @param callback Function invoked with `(entries, observer)` when matching entries are recorded.
   */
  constructor(callback: PerformanceObserverCallback);

  /**
   * Stops the observer from receiving further notifications and clears any buffered records
   * not yet delivered.
   */
  disconnect(): void;
  /**
   * Starts observing performance entries matching `options.type` or `options.entryTypes`.
   *
   * @param options Filter specifying `entryTypes` (or single `type` with optional `buffered: true`).
   * @throws `TypeError` When neither `type` nor `entryTypes` is provided, or both are provided together.
   */
  observe(options?: PerformanceObserverInit): void;
  /**
   * Drains and returns any pending observed entries synchronously without waiting for the
   * next callback turn.
   *
   * @returns Pending `PerformanceEntry` objects.
   */
  takeRecords(): PerformanceEntry[];
}

/**
 * Monotonic timing (`now()`, `timeOrigin`), User Timing (`mark()`, `measure()`), and timeline queries.
 *
 * @example
 * ```ts
 * const t0 = performance.now();
 * performance.mark("parse:start");
 *
 * const data = JSON.parse('{"ok":true}');
 * console.log(data);
 *
 * performance.mark("parse:end");
 * const measure = performance.measure("parse:duration", "parse:start", "parse:end");
 * console.log(
 *   `Measured: ${measure.duration.toFixed(3)}ms (elapsed: ${(performance.now() - t0).toFixed(3)}ms)`,
 * );
 *
 * performance.clearMarks();
 * performance.clearMeasures();
 * ```
 */
interface Performance {
  /** Unix epoch timestamp in milliseconds at which the current runtime's monotonic clock started. */
  readonly timeOrigin: number;
  /**
   * Removes marks named `markName`, or all marks if `markName` is omitted.
   *
   * @param markName Optional mark name to clear.
   */
  clearMarks(markName?: string): void;
  /**
   * Removes measures named `measureName`, or all measures if `measureName` is omitted.
   *
   * @param measureName Optional measure name to clear.
   */
  clearMeasures(measureName?: string): void;
  /**
   * Returns all recorded `PerformanceEntry` objects in chronological `startTime` order.
   *
   * @returns Recorded timeline entries.
   */
  getEntries(): PerformanceEntry[];
  /**
   * Returns recorded entries matching `name` (and optionally `entryType === type`).
   *
   * @param name Entry name to match.
   * @param type Optional entry type filter.
   * @returns Matching timeline entries.
   */
  getEntriesByName(name: string, type?: string): PerformanceEntry[];
  /**
   * Returns all recorded entries whose `entryType` equals `type`.
   *
   * @param type Entry type to match.
   * @returns Matching timeline entries.
   */
  getEntriesByType(type: string): PerformanceEntry[];
  /**
   * Creates a `PerformanceMark` at `markOptions?.startTime ?? performance.now()`, adds it to
   * the performance timeline, and returns it.
   *
   * @param markName Name of the mark.
   * @param markOptions Optional mark timestamp and metadata.
   * @returns The newly created `PerformanceMark`.
   * @throws `TypeError` When `markOptions.startTime` is negative.
   */
  mark(markName: string, markOptions?: PerformanceMarkOptions): PerformanceMark;
  /**
   * Creates a `PerformanceMeasure` between two timestamps or mark names, adds it to the
   * performance timeline, and returns it.
   *
   * @param measureName Name of the measure.
   * @param startOrMeasureOptions Start mark name or `PerformanceMeasureOptions` dictionary.
   * @param endMark Optional end mark name when `startOrMeasureOptions` is a start mark name.
   * @returns The newly created `PerformanceMeasure`.
   * @throws `DOMException` When a referenced mark name does not exist (`"SyntaxError"`).
   * @throws `TypeError` When `PerformanceMeasureOptions` contains an invalid combination of fields.
   */
  measure(
    measureName: string,
    startOrMeasureOptions?: string | PerformanceMeasureOptions,
    endMark?: string,
  ): PerformanceMeasure;
  /**
   * Returns the current monotonic elapsed time in milliseconds since `performance.timeOrigin`
   * with sub-millisecond precision.
   *
   * @returns Elapsed milliseconds since `timeOrigin`.
   */
  now(): number;
  /**
   * Returns a JSON-serializable object containing `timeOrigin`.
   *
   * @returns Plain object with `timeOrigin`.
   */
  toJSON(): { readonly timeOrigin: number };
}

/**
 * Global `Performance` singleton exposed on `globalThis`.
 *
 * @example
 * ```ts
 * console.log(`Time origin: ${performance.timeOrigin}, now: ${performance.now()}`);
 * ```
 */
declare const performance: Performance;
