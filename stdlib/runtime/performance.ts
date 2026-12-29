/**
 * `ttunlov:runtime/performance`: Pure-TypeScript User Timing and Performance Timeline
 * implementation with injectable monotonic clock and observer subscriptions.
 */
import type { Disposable } from "ttunlov:shared/types";

/**
 * Base record stored in a `PerformanceTimeline`.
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
 */
export interface PerformanceMarkEntry extends PerformanceTimelineEntry {
  /** Optional metadata attached to the mark, or `null` when omitted. */
  readonly detail: unknown;
  /** Discriminant entry category for marks. */
  readonly entryType: "mark";
}

/**
 * Interval measurement record emitted by `PerformanceTimeline.measure()`.
 */
export interface PerformanceMeasureEntry extends PerformanceTimelineEntry {
  /** Optional metadata attached to the measure, or `null` when omitted. */
  readonly detail: unknown;
  /** Discriminant entry category for measures. */
  readonly entryType: "measure";
}

/**
 * Filter criteria accepted by `PerformanceTimeline.getEntries()`.
 */
export interface PerformanceEntryFilter {
  /** Optional exact entry name to match. */
  readonly name?: string;
  /** Optional exact entry type to match (for example `"mark"` or `"measure"`). */
  readonly type?: string;
}

/**
 * Options accepted by `PerformanceTimeline.mark()`.
 */
export interface PerformanceMarkOptions {
  /** Optional arbitrary metadata stored on the mark entry. */
  readonly detail?: unknown;
  /** Optional non-negative start timestamp in milliseconds. */
  readonly startTime?: number;
}

/**
 * Options accepted by `PerformanceTimeline.measure()`.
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
 */
export interface PerformanceTimelineOptions {
  /** Optional monotonic clock reader returning milliseconds since the time origin. */
  readonly now?: () => number;
  /** Optional Unix epoch timestamp in milliseconds representing time origin. */
  readonly timeOriginMilliseconds?: number;
}

/**
 * Isolated User Timing and Performance Timeline instance.
 */
export interface PerformanceTimeline {
  /** Unix epoch timestamp in milliseconds representing the timeline's origin. */
  readonly timeOriginMilliseconds: number;
  /** Removes recorded mark entries, optionally scoped to `markName`. */
  clearMarks(markName?: string): void;
  /** Removes recorded measure entries, optionally scoped to `measureName`. */
  clearMeasures(measureName?: string): void;
  /** Returns recorded entries sorted by `startTime`, optionally filtered by `name` and/or `type`. */
  getEntries(filter?: PerformanceEntryFilter): PerformanceTimelineEntry[];
  /** Records and returns a `PerformanceMarkEntry`. */
  mark(markName: string, markOptions?: PerformanceMarkOptions): PerformanceMarkEntry;
  /** Records and returns a `PerformanceMeasureEntry`. */
  measure(
    measureName: string,
    startOrMeasureOptions?: string | number | PerformanceMeasureOptions,
    endMark?: string | number,
  ): PerformanceMeasureEntry;
  /** Returns the current monotonic timestamp in milliseconds relative to `timeOriginMilliseconds`. */
  now(): number;
  /** Subscribes `listener` to matching timeline entries and returns a `Disposable` handle. */
  observe(
    options: PerformanceObserveOptions,
    listener: (entries: readonly PerformanceTimelineEntry[]) => void,
  ): Disposable;
}

interface TimelineObserverRecord {
  readonly listener: (entries: readonly PerformanceTimelineEntry[]) => void;
  readonly observedTypes: ReadonlySet<string>;
}

const SUPPORTED_ENTRY_TYPES = new Set<string>(["mark", "measure"]);

function readDefaultMonotonicMilliseconds(timeOriginMilliseconds: number): number {
  const monotonicReader: unknown = Reflect.get(globalThis, "__ttunlov_monotonic_ms");
  if (typeof monotonicReader === "function") {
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
  entries: PerformanceTimelineEntry[],
  entryType: string,
  name?: string,
): void {
  const targetName = name === undefined ? null : String(name);
  for (let entryIndex = entries.length - 1; entryIndex >= 0; entryIndex -= 1) {
    const entry = entries[entryIndex];
    if (
      entry !== undefined &&
      entry.entryType === entryType &&
      (targetName === null || entry.name === targetName)
    ) {
      entries.splice(entryIndex, 1);
    }
  }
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
    return { startTime, endTime: startTime + Number(startOrMeasureOptions.duration), detail };
  }
  if (hasEnd && hasDuration) {
    const endTime = resolveMarkOrTimestamp(entries, startOrMeasureOptions.end);
    return { startTime: endTime - Number(startOrMeasureOptions.duration), endTime, detail };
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
  if (hasEntryTypes) {
    if (options.buffered) {
      throw new TypeError("Performance timeline observe cannot combine buffered with entryTypes");
    }
    const entryTypes = options.entryTypes as readonly string[];
    for (const candidateType of entryTypes) {
      const normalizedType = String(candidateType);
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
      bufferedType: options.buffered ? normalizedType : null,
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
  const startTime =
    resolvedOptions.startTime === undefined
      ? readNowMilliseconds()
      : Number(resolvedOptions.startTime);
  if (!Number.isFinite(startTime) || startTime < 0) {
    throw new TypeError("PerformanceMark startTime must be non-negative");
  }
  const detail = Object.prototype.hasOwnProperty.call(resolvedOptions, "detail")
    ? resolvedOptions.detail
    : null;
  return {
    name: String(markName),
    entryType: "mark",
    startTime,
    duration: 0,
    detail,
  };
}

function registerTimelineObserver(
  entries: readonly PerformanceTimelineEntry[],
  observers: Set<TimelineObserverRecord>,
  observeOptions: PerformanceObserveOptions,
  listener: (receivedEntries: readonly PerformanceTimelineEntry[]) => void,
): Disposable {
  if (typeof listener !== "function") {
    throw new TypeError("Performance timeline observe listener must be a function");
  }
  const resolvedOptions: PerformanceObserveOptions =
    observeOptions && typeof observeOptions === "object" ? observeOptions : {};
  const { observedTypes, bufferedType } = collectObservedTypes(resolvedOptions);
  const observerRecord: TimelineObserverRecord = { listener, observedTypes };
  observers.add(observerRecord);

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
      observers.delete(observerRecord);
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
 * Creates an isolated `PerformanceTimeline` backed by pure-TypeScript storage
 * and an optional injectable clock.
 *
 * @param options Optional clock and time origin configuration
 * @returns Newly created `PerformanceTimeline` instance
 */
export function createPerformanceTimeline(
  options?: PerformanceTimelineOptions,
): PerformanceTimeline {
  const timeOriginMilliseconds =
    options?.timeOriginMilliseconds === undefined ? Date.now() : options.timeOriginMilliseconds;
  const readNowMilliseconds: () => number =
    options?.now === undefined
      ? (): number => readDefaultMonotonicMilliseconds(timeOriginMilliseconds)
      : options.now;

  const entries: PerformanceTimelineEntry[] = [];
  const observers = new Set<TimelineObserverRecord>();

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
        name: String(measureName),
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
      clearTimelineEntries(entries, "mark", markName);
    },
    clearMeasures(measureName?: string): void {
      clearTimelineEntries(entries, "measure", measureName);
    },
    getEntries(filter?: PerformanceEntryFilter): PerformanceTimelineEntry[] {
      const nameFilter = filter?.name === undefined ? null : String(filter.name);
      const typeFilter = filter?.type === undefined ? null : String(filter.type);
      return sortEntriesByStartTime(filterEntries(entries, nameFilter, typeFilter));
    },
    observe(
      observeOptions: PerformanceObserveOptions,
      listener: (receivedEntries: readonly PerformanceTimelineEntry[]) => void,
    ): Disposable {
      return registerTimelineObserver(entries, observers, observeOptions, listener);
    },
  };
}

const defaultPerformanceTimeline: PerformanceTimeline = createPerformanceTimeline();

/** Returns the current monotonic timestamp from the shared default timeline. */
export const now: PerformanceTimeline["now"] = defaultPerformanceTimeline.now;
/** Records a mark entry on the shared default timeline. */
export const mark: PerformanceTimeline["mark"] = defaultPerformanceTimeline.mark;
/** Records a measure entry on the shared default timeline. */
export const measure: PerformanceTimeline["measure"] = defaultPerformanceTimeline.measure;
/** Queries recorded entries from the shared default timeline. */
export const getEntries: PerformanceTimeline["getEntries"] = defaultPerformanceTimeline.getEntries;
/** Clears mark entries from the shared default timeline. */
export const clearMarks: PerformanceTimeline["clearMarks"] = defaultPerformanceTimeline.clearMarks;
/** Clears measure entries from the shared default timeline. */
export const clearMeasures: PerformanceTimeline["clearMeasures"] =
  defaultPerformanceTimeline.clearMeasures;
/** Observes matching entries on the shared default timeline. */
export const observe: PerformanceTimeline["observe"] = defaultPerformanceTimeline.observe;
