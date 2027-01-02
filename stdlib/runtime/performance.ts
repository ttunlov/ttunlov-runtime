/**
 * `ttunlov:runtime/performance`: Records User Timing marks, measures, and
 * Performance Timeline observer subscriptions with an injectable monotonic clock.
 *
 * @module
 */
import type { Disposable } from "ttunlov:shared/types";

/**
 * Base record stored in a `PerformanceTimeline`.
 *
 * @example
 * ```ts
 * import type { PerformanceTimelineEntry } from "ttunlov:runtime/performance";
 *
 * const entry: PerformanceTimelineEntry = {
 *   name: "render",
 *   entryType: "measure",
 *   startTime: 10,
 *   duration: 4.5,
 * };
 * ```
 */
export interface PerformanceTimelineEntry {
  /** Entry duration in milliseconds (`0` for marks). */
  readonly duration: number;
  /** Entry category (for example `"mark"` or `"measure"`). */
  readonly entryType: string;
  /** Entry identifier passed to `mark()` or `measure()`. */
  readonly name: string;
  /** Start timestamp in milliseconds relative to `timeOriginMilliseconds`. */
  readonly startTime: number;
}

/**
 * Point-in-time marker record emitted by `PerformanceTimeline.mark()`.
 *
 * @example
 * ```ts
 * import { mark, type PerformanceMarkEntry } from "ttunlov:runtime/performance";
 *
 * const entry: PerformanceMarkEntry = mark("load-start");
 * console.log(entry.startTime);
 * ```
 */
export interface PerformanceMarkEntry extends PerformanceTimelineEntry {
  /** Optional metadata attached to the mark, or `null` when omitted. */
  readonly detail: unknown;
  /** Discriminant entry category for marks. */
  readonly entryType: "mark";
}

/**
 * Interval measurement record emitted by `PerformanceTimeline.measure()`.
 *
 * @example
 * ```ts
 * import { mark, measure, type PerformanceMeasureEntry } from "ttunlov:runtime/performance";
 *
 * mark("start");
 * const entry: PerformanceMeasureEntry = measure("elapsed", "start");
 * console.log(entry.duration);
 * ```
 */
export interface PerformanceMeasureEntry extends PerformanceTimelineEntry {
  /** Optional metadata attached to the measure, or `null` when omitted. */
  readonly detail: unknown;
  /** Discriminant entry category for measures. */
  readonly entryType: "measure";
}

/**
 * Filter criteria accepted by `PerformanceTimeline.getEntries()`.
 *
 * @example
 * ```ts
 * import { getEntries, type PerformanceEntryFilter } from "ttunlov:runtime/performance";
 *
 * const filter: PerformanceEntryFilter = { type: "mark" };
 * console.log(getEntries(filter).length);
 * ```
 */
export interface PerformanceEntryFilter {
  /** Optional exact entry name to match. */
  readonly name?: string;
  /** Optional exact entry type to match (for example `"mark"` or `"measure"`). */
  readonly type?: string;
}

/**
 * Options accepted by `PerformanceTimeline.mark()`.
 *
 * @example
 * ```ts
 * import { mark, type PerformanceMarkOptions } from "ttunlov:runtime/performance";
 *
 * const options: PerformanceMarkOptions = { detail: { phase: "boot" } };
 * mark("boot-start", options);
 * ```
 */
export interface PerformanceMarkOptions {
  /** Optional arbitrary metadata stored on the mark entry. */
  readonly detail?: unknown;
  /** Optional non-negative start timestamp in milliseconds. */
  readonly startTime?: number;
}

/**
 * Options accepted by `PerformanceTimeline.measure()`.
 *
 * @example
 * ```ts
 * import { mark, measure, type PerformanceMeasureOptions } from "ttunlov:runtime/performance";
 *
 * mark("start");
 * const options: PerformanceMeasureOptions = { start: "start", duration: 25 };
 * measure("step", options);
 * ```
 */
export interface PerformanceMeasureOptions {
  /** Optional arbitrary metadata stored on the measure entry. */
  readonly detail?: unknown;
  /** Optional explicit duration in milliseconds. */
  readonly duration?: number;
  /** Optional end mark name or timestamp in milliseconds. */
  readonly end?: number | string;
  /** Optional start mark name or timestamp in milliseconds. */
  readonly start?: number | string;
}

/**
 * Subscription options accepted by `PerformanceTimeline.observe()`.
 *
 * @example
 * ```ts
 * import { observe, type PerformanceObserveOptions } from "ttunlov:runtime/performance";
 *
 * const options: PerformanceObserveOptions = { type: "measure", buffered: true };
 * using subscription = observe(options, (entries) => {
 *   console.log(entries.length);
 * });
 * ```
 */
export interface PerformanceObserveOptions {
  /** When `true` with `type`, immediately delivers previously recorded matching entries. */
  readonly buffered?: boolean;
  /** List of entry types to observe. Cannot be combined with `type` or `buffered`. */
  readonly entryTypes?: readonly string[];
  /** Single entry type to observe. Cannot be combined with `entryTypes`. */
  readonly type?: string;
}

/**
 * Configuration options for `createPerformanceTimeline()`.
 *
 * @example
 * ```ts
 * import { createPerformanceTimeline, type PerformanceTimelineOptions } from "ttunlov:runtime/performance";
 *
 * const options: PerformanceTimelineOptions = { timeOriginMilliseconds: 0 };
 * const timeline = createPerformanceTimeline(options);
 * console.log(timeline.now());
 * ```
 */
export interface PerformanceTimelineOptions {
  /** Optional monotonic clock reader returning milliseconds since the time origin. */
  readonly now?: () => number;
  /** Optional epoch timestamp in milliseconds representing the time origin. */
  readonly timeOriginMilliseconds?: number;
}

/**
 * Isolated User Timing and Performance Timeline instance.
 *
 * @example
 * ```ts
 * import { createPerformanceTimeline } from "ttunlov:runtime/performance";
 *
 * const timeline = createPerformanceTimeline();
 * timeline.mark("begin");
 * const entry = timeline.measure("work", "begin");
 * console.log(entry.duration);
 * ```
 */
export interface PerformanceTimeline {
  /** Epoch timestamp in milliseconds representing the timeline's origin. */
  readonly timeOriginMilliseconds: number;
  /**
   * Removes recorded mark entries, optionally scoped to `markName`.
   *
   * @param markName Optional exact mark name to remove.
   */
  clearMarks(markName?: string): void;
  /**
   * Removes recorded measure entries, optionally scoped to `measureName`.
   *
   * @param measureName Optional exact measure name to remove.
   */
  clearMeasures(measureName?: string): void;
  /**
   * Returns recorded entries sorted by `startTime`, optionally filtered by `name` and/or `type`.
   *
   * @param filter Optional name and type filter criteria.
   * @returns Matching timeline entries sorted by `startTime`.
   */
  getEntries(filter?: PerformanceEntryFilter): PerformanceTimelineEntry[];
  /**
   * Records and returns a `PerformanceMarkEntry`.
   *
   * @param markName Identifier for the mark.
   * @param markOptions Optional explicit start time and metadata.
   * @returns The recorded mark entry.
   * @throws `TypeError` when `startTime` is negative or non-finite.
   */
  mark(markName: string, markOptions?: PerformanceMarkOptions): PerformanceMarkEntry;
  /**
   * Records and returns a `PerformanceMeasureEntry`.
   *
   * @param measureName Identifier for the measure.
   * @param startOrMeasureOptions Optional start mark name, timestamp, or measure options object.
   * @param endMark Optional end mark name or timestamp when using positional bounds.
   * @returns The recorded measure entry.
   * @throws `SyntaxError` when a referenced mark name does not exist.
   * @throws `TypeError` when conflicting measure options are supplied.
   */
  measure(
    measureName: string,
    startOrMeasureOptions?: string | number | PerformanceMeasureOptions,
    endMark?: string | number,
  ): PerformanceMeasureEntry;
  /**
   * Returns the current monotonic timestamp in milliseconds relative to `timeOriginMilliseconds`.
   *
   * @returns Elapsed milliseconds since `timeOriginMilliseconds`.
   */
  now(): number;
  /**
   * Subscribes `listener` to matching timeline entries and returns a `Disposable` handle.
   *
   * @param options Entry type selection and optional buffered replay flag.
   * @param listener Callback invoked with newly recorded or buffered entries.
   * @returns A `Disposable` subscription handle.
   * @throws `TypeError` when `listener` is not a function or options are invalid.
   */
  observe(
    options: PerformanceObserveOptions,
    listener: (entries: readonly PerformanceTimelineEntry[]) => void,
  ): Disposable;
}

interface TimelineObserverRecord {
  readonly listener: (entries: readonly PerformanceTimelineEntry[]) => void;
  readonly observedTypes: Readonly<ReadonlySet<string>>;
}

const SUPPORTED_ENTRY_TYPES = new Set<string>(["mark", "measure"]);

function isMonotonicReader(candidate: unknown): candidate is () => unknown {
  return typeof candidate === "function";
}

function readDefaultMonotonicMilliseconds(timeOriginMilliseconds: number): number {
  const monotonicReader: unknown = Reflect.get(globalThis, "__ttunlov_monotonic_ms");
  if (isMonotonicReader(monotonicReader)) {
    const candidateTimestamp = monotonicReader();
    if (typeof candidateTimestamp === "number" && Number.isFinite(candidateTimestamp)) {
      return candidateTimestamp;
    }
  }
  return Date.now() - timeOriginMilliseconds;
}

function sortEntriesByStartTime(
  entries: readonly PerformanceTimelineEntry[],
): PerformanceTimelineEntry[] {
  return entries.toSorted(
    (leftEntry: PerformanceTimelineEntry, rightEntry: PerformanceTimelineEntry): number =>
      leftEntry.startTime - rightEntry.startTime,
  );
}

function filterEntries(
  entries: readonly PerformanceTimelineEntry[],
  name: string | null,
  type: string | null,
): PerformanceTimelineEntry[] {
  return entries.filter(
    (entry: PerformanceTimelineEntry): boolean =>
      (name === null || entry.name === name) && (type === null || entry.entryType === type),
  );
}

function clearTimelineEntries(
  entries: readonly PerformanceTimelineEntry[],
  entryType: string,
  name?: string,
): PerformanceTimelineEntry[] {
  const targetName = name ?? null;
  return entries.filter(
    (entry: PerformanceTimelineEntry): boolean =>
      entry.entryType !== entryType || (targetName !== null && entry.name !== targetName),
  );
}

function resolveMarkOrTimestamp(
  entries: readonly PerformanceTimelineEntry[],
  markOrTimestamp: unknown,
): number {
  if (typeof markOrTimestamp === "number") {
    return markOrTimestamp;
  }
  const markName = String(markOrTimestamp);
  for (let entryIndex = entries.length - 1; entryIndex >= 0; entryIndex -= 1) {
    const entry = entries[entryIndex];
    if (entry !== undefined && entry.entryType === "mark" && entry.name === markName) {
      return entry.startTime;
    }
  }
  throw new SyntaxError("The mark '" + markName + "' does not exist");
}

function resolveMeasureBounds(
  entries: readonly PerformanceTimelineEntry[],
  readNowMilliseconds: () => number,
  startOrMeasureOptions?: string | number | PerformanceMeasureOptions,
  endMark?: string | number,
): { readonly detail: unknown; readonly endTime: number; readonly startTime: number } {
  if (
    startOrMeasureOptions === undefined ||
    startOrMeasureOptions === null ||
    typeof startOrMeasureOptions !== "object"
  ) {
    const startTime =
      startOrMeasureOptions === undefined
        ? 0
        : resolveMarkOrTimestamp(entries, startOrMeasureOptions);
    const endTime =
      endMark === undefined ? readNowMilliseconds() : resolveMarkOrTimestamp(entries, endMark);
    return { startTime, endTime, detail: null };
  }

  if (endMark !== undefined) {
    throw new TypeError("Cannot pass endMark when measure options object is provided");
  }
  const hasStart = startOrMeasureOptions.start !== undefined;
  const hasEnd = startOrMeasureOptions.end !== undefined;
  const hasDuration = startOrMeasureOptions.duration !== undefined;
  if (hasStart && hasEnd && hasDuration) {
    throw new TypeError("Cannot specify start, end, and duration simultaneously");
  }
  const detail = Object.prototype.hasOwnProperty.call(startOrMeasureOptions, "detail")
    ? startOrMeasureOptions.detail
    : null;
  if (hasStart && hasDuration) {
    const startTime = resolveMarkOrTimestamp(entries, startOrMeasureOptions.start);
    return { startTime, endTime: startTime + startOrMeasureOptions.duration, detail };
  }
  if (hasEnd && hasDuration) {
    const endTime = resolveMarkOrTimestamp(entries, startOrMeasureOptions.end);
    return { startTime: endTime - startOrMeasureOptions.duration, endTime, detail };
  }
  const startTime = hasStart ? resolveMarkOrTimestamp(entries, startOrMeasureOptions.start) : 0;
  const endTime = hasEnd
    ? resolveMarkOrTimestamp(entries, startOrMeasureOptions.end)
    : readNowMilliseconds();
  return { startTime, endTime, detail };
}

function collectObservedTypes(options: PerformanceObserveOptions): {
  readonly bufferedType: string | null;
  readonly observedTypes: Set<string>;
} {
  const hasType = options.type !== undefined;
  const hasEntryTypes = options.entryTypes !== undefined;
  if ((!hasType && !hasEntryTypes) || (hasType && hasEntryTypes)) {
    throw new TypeError(
      "Performance timeline observe requires either type or entryTypes (not both)",
    );
  }
  const observedTypes = new Set<string>();
  if (options.entryTypes !== undefined) {
    if (options.buffered === true) {
      throw new TypeError("Performance timeline observe cannot combine buffered with entryTypes");
    }
    const entryTypes = options.entryTypes;
    for (const candidateType of entryTypes) {
      const normalizedType = candidateType;
      if (SUPPORTED_ENTRY_TYPES.has(normalizedType)) {
        observedTypes.add(normalizedType);
      }
    }
    return { observedTypes, bufferedType: null };
  }
  const normalizedType = String(options.type);
  if (SUPPORTED_ENTRY_TYPES.has(normalizedType)) {
    observedTypes.add(normalizedType);
    return {
      observedTypes,
      bufferedType: options.buffered === true ? normalizedType : null,
    };
  }
  return { observedTypes, bufferedType: null };
}

function buildPerformanceMarkEntry(
  markName: string,
  readNowMilliseconds: () => number,
  markOptions?: PerformanceMarkOptions,
): PerformanceMarkEntry {
  const resolvedOptions: PerformanceMarkOptions =
    markOptions && typeof markOptions === "object" ? markOptions : {};
  const startTime = resolvedOptions.startTime ?? readNowMilliseconds();
  if (!Number.isFinite(startTime) || startTime < 0) {
    throw new TypeError("PerformanceMark startTime must be non-negative");
  }
  const detail = Object.prototype.hasOwnProperty.call(resolvedOptions, "detail")
    ? resolvedOptions.detail
    : null;
  return {
    name: markName,
    entryType: "mark",
    startTime,
    duration: 0,
    detail,
  };
}

function registerTimelineObserver(
  entries: readonly PerformanceTimelineEntry[],
  attachObserver: (record: TimelineObserverRecord) => () => void,
  observeOptions: PerformanceObserveOptions,
  listener: (receivedEntries: readonly PerformanceTimelineEntry[]) => void,
): Disposable {
  if (typeof listener !== "function") {
    throw new TypeError("Performance timeline observe listener must be a function");
  }
  const resolvedOptions: PerformanceObserveOptions =
    observeOptions !== null && typeof observeOptions === "object" ? observeOptions : {};
  const { observedTypes, bufferedType } = collectObservedTypes(resolvedOptions);
  const observerRecord: TimelineObserverRecord = { listener, observedTypes };
  const detachObserver = attachObserver(observerRecord);

  let isDisposed = false;
  const subscription: Disposable = {
    get disposed(): boolean {
      return isDisposed;
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      detachObserver();
    },
  };

  if (bufferedType !== null) {
    const bufferedEntries = filterEntries(entries, null, bufferedType);
    if (bufferedEntries.length > 0) {
      listener(bufferedEntries);
    }
  }

  return subscription;
}

/**
 * Creates an isolated `PerformanceTimeline` with an optional injectable clock.
 *
 * @param options Optional clock and time origin configuration.
 * @returns Newly created `PerformanceTimeline` instance.
 *
 * @example
 * ```ts
 * import { createPerformanceTimeline } from "ttunlov:runtime/performance";
 *
 * let tick = 0;
 * const timeline = createPerformanceTimeline({
 *   now() {
 *     tick += 5;
 *     return tick;
 *   },
 * });
 * timeline.mark("start");
 * const entry = timeline.measure("task", "start");
 * console.log(entry.duration);
 * ```
 */
export function createPerformanceTimeline(
  options?: PerformanceTimelineOptions,
): PerformanceTimeline {
  const timeOriginMilliseconds = options?.timeOriginMilliseconds ?? Date.now();
  const readNowMilliseconds: () => number =
    options?.now ?? ((): number => readDefaultMonotonicMilliseconds(timeOriginMilliseconds));

  let entries: PerformanceTimelineEntry[] = [];
  const observers = new Set<TimelineObserverRecord>();

  function attachObserver(record: TimelineObserverRecord): () => void {
    observers.add(record);
    return (): void => {
      observers.delete(record);
    };
  }

  function notifyObservers(entry: PerformanceTimelineEntry): void {
    const activeObservers = Array.from(observers);
    for (const observer of activeObservers) {
      if (observers.has(observer) && observer.observedTypes.has(entry.entryType)) {
        observer.listener([entry]);
      }
    }
  }

  return {
    get timeOriginMilliseconds(): number {
      return timeOriginMilliseconds;
    },
    now(): number {
      return readNowMilliseconds();
    },
    mark(markName: string, markOptions?: PerformanceMarkOptions): PerformanceMarkEntry {
      const entry = buildPerformanceMarkEntry(markName, readNowMilliseconds, markOptions);
      entries.push(entry);
      notifyObservers(entry);
      return entry;
    },
    measure(
      measureName: string,
      startOrMeasureOptions?: string | number | PerformanceMeasureOptions,
      endMark?: string | number,
    ): PerformanceMeasureEntry {
      const bounds = resolveMeasureBounds(
        entries,
        readNowMilliseconds,
        startOrMeasureOptions,
        endMark,
      );
      const entry: PerformanceMeasureEntry = {
        name: measureName,
        entryType: "measure",
        startTime: bounds.startTime,
        duration: bounds.endTime - bounds.startTime,
        detail: bounds.detail,
      };
      entries.push(entry);
      notifyObservers(entry);
      return entry;
    },
    clearMarks(markName?: string): void {
      entries = clearTimelineEntries(entries, "mark", markName);
    },
    clearMeasures(measureName?: string): void {
      entries = clearTimelineEntries(entries, "measure", measureName);
    },
    getEntries(filter?: PerformanceEntryFilter): PerformanceTimelineEntry[] {
      const nameFilter = filter?.name ?? null;
      const typeFilter = filter?.type ?? null;
      return sortEntriesByStartTime(filterEntries(entries, nameFilter, typeFilter));
    },
    observe(
      observeOptions: PerformanceObserveOptions,
      listener: (receivedEntries: readonly PerformanceTimelineEntry[]) => void,
    ): Disposable {
      return registerTimelineObserver(entries, attachObserver, observeOptions, listener);
    },
  };
}

const defaultPerformanceTimeline: PerformanceTimeline = createPerformanceTimeline();

/**
 * Returns the current monotonic timestamp from the shared default timeline.
 *
 * @example
 * ```ts
 * import { now } from "ttunlov:runtime/performance";
 *
 * const start = now();
 * console.log(start);
 * ```
 */
export const now: PerformanceTimeline["now"] = () => defaultPerformanceTimeline.now();
/**
 * Records a mark entry on the shared default timeline.
 *
 * @example
 * ```ts
 * import { mark } from "ttunlov:runtime/performance";
 *
 * const entry = mark("ready");
 * console.log(entry.name);
 * ```
 */
export const mark: PerformanceTimeline["mark"] = (markName, markOptions) =>
  defaultPerformanceTimeline.mark(markName, markOptions);
/**
 * Records a measure entry on the shared default timeline.
 *
 * @example
 * ```ts
 * import { mark, measure } from "ttunlov:runtime/performance";
 *
 * mark("start");
 * const entry = measure("elapsed", "start");
 * console.log(entry.duration);
 * ```
 */
export const measure: PerformanceTimeline["measure"] = (
  measureName,
  startOrMeasureOptions,
  endMark,
) => defaultPerformanceTimeline.measure(measureName, startOrMeasureOptions, endMark);
/**
 * Queries recorded entries from the shared default timeline.
 *
 * @example
 * ```ts
 * import { getEntries } from "ttunlov:runtime/performance";
 *
 * const marks = getEntries({ type: "mark" });
 * console.log(marks.length);
 * ```
 */
export const getEntries: PerformanceTimeline["getEntries"] = (filter) =>
  defaultPerformanceTimeline.getEntries(filter);
/**
 * Clears mark entries from the shared default timeline.
 *
 * @example
 * ```ts
 * import { clearMarks } from "ttunlov:runtime/performance";
 *
 * clearMarks("ready");
 * ```
 */
export const clearMarks: PerformanceTimeline["clearMarks"] = (markName) => {
  defaultPerformanceTimeline.clearMarks(markName);
};
/**
 * Clears measure entries from the shared default timeline.
 *
 * @example
 * ```ts
 * import { clearMeasures } from "ttunlov:runtime/performance";
 *
 * clearMeasures("elapsed");
 * ```
 */
export const clearMeasures: PerformanceTimeline["clearMeasures"] = (measureName) => {
  defaultPerformanceTimeline.clearMeasures(measureName);
};
/**
 * Observes matching entries on the shared default timeline.
 *
 * @example
 * ```ts
 * import { observe } from "ttunlov:runtime/performance";
 *
 * using subscription = observe({ type: "mark" }, (entries) => {
 *   console.log(entries.length);
 * });
 * ```
 */
export const observe: PerformanceTimeline["observe"] = (observeOptions, listener) =>
  defaultPerformanceTimeline.observe(observeOptions, listener);
