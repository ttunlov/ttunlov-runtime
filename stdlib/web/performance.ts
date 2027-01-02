/**
 * Installs High Resolution Time and User Timing globals (`performance`,
 * `PerformanceEntry`, `PerformanceMark`, `PerformanceMeasure`,
 * `PerformanceObserver`, and `PerformanceObserverEntryList`) as a thin veneer
 * over `ttunlov:runtime/performance`.
 *
 * @module ttunlov:web/performance
 * @internal
 */
import type {
  PerformanceMarkOptions,
  PerformanceMeasureOptions,
  PerformanceTimeline,
  PerformanceTimelineEntry,
} from "ttunlov:runtime/performance";
import type { Disposable } from "ttunlov:shared/types";
import { createPerformanceTimeline } from "ttunlov:runtime/performance";

/** Native host bridge contract for high-resolution timing calls. */
export interface PerformanceNativeBridge {
  web_core_monotonic_us?: () => number;
  web_performance_time_origin_us?: () => number;
}

interface PerformanceObserverInitLocal {
  readonly buffered?: boolean;
  readonly entryTypes?: readonly string[];
  readonly type?: string;
}

interface PerformanceEntryJSON {
  duration: number;
  entryType: string;
  name: string;
  startTime: number;
}

interface PerformanceMarkOrMeasureJSON extends PerformanceEntryJSON {
  detail: unknown;
}

interface PerformanceGlobal {
  DOMException?: new (message?: string, name?: string) => Error;
  performance: {
    readonly timeOrigin: number;
    clearMarks(markName?: string): void;
    clearMeasures(measureName?: string): void;
    getEntries(): unknown[];
    getEntriesByName(name: string, type?: string): unknown[];
    getEntriesByType(type: string): unknown[];
    mark(markName: string, markOptions?: PerformanceMarkOptions): unknown;
    measure(
      measureName: string,
      startOrMeasureOptions?: string | number | PerformanceMeasureOptions,
      endMark?: string | number,
    ): unknown;
    now(): number;
    toJSON(): { readonly timeOrigin: number };
  };
  PerformanceEntry: unknown;
  PerformanceMark: unknown;
  PerformanceMeasure: unknown;
  PerformanceObserver: unknown;
  PerformanceObserverEntryList: unknown;
}

const PERFORMANCE_MICROSECONDS_PER_MILLISECOND = 1000;

class PerformanceEntryImplementation {
  readonly duration: number;
  readonly entryType: string;
  readonly name: string;
  readonly startTime: number;

  constructor(name: string, entryType: string, startTime: number, duration: number) {
    this.name = name;
    this.entryType = entryType;
    this.startTime = startTime;
    this.duration = duration;
  }

  toJSON(): PerformanceEntryJSON {
    return {
      name: this.name,
      entryType: this.entryType,
      startTime: this.startTime,
      duration: this.duration,
    };
  }
}

class PerformanceMeasureImplementation extends PerformanceEntryImplementation {
  readonly detail: unknown;

  constructor(measureName: string, startTime: number, duration: number, detail?: unknown) {
    super(measureName, "measure", startTime, duration);
    this.detail = detail === undefined ? null : detail;
  }

  override toJSON(): PerformanceMarkOrMeasureJSON {
    return { ...super.toJSON(), detail: this.detail };
  }
}

class PerformanceMarkImplementation extends PerformanceEntryImplementation {
  readonly detail: unknown;

  constructor(markName: string, markOptions?: PerformanceMarkOptions) {
    const resolvedOptions: PerformanceMarkOptions =
      markOptions && typeof markOptions === "object" ? markOptions : {};
    const startTime = resolvedOptions.startTime ?? requirePerformanceState().timeline.now();
    if (!Number.isFinite(startTime) || startTime < 0) {
      throw new TypeError("PerformanceMark startTime must be non-negative");
    }
    super(markName, "mark", startTime, 0);
    this.detail = Object.prototype.hasOwnProperty.call(resolvedOptions, "detail")
      ? resolvedOptions.detail
      : null;
  }

  override toJSON(): PerformanceMarkOrMeasureJSON {
    return { ...super.toJSON(), detail: this.detail };
  }
}

function wrapTimelineEntry(entry: PerformanceTimelineEntry): PerformanceEntryImplementation {
  const detail = "detail" in entry ? entry.detail : null;
  if (entry.entryType === "mark") {
    return new PerformanceMarkImplementation(entry.name, {
      startTime: entry.startTime,
      detail,
    });
  }
  if (entry.entryType === "measure") {
    return new PerformanceMeasureImplementation(
      entry.name,
      entry.startTime,
      entry.duration,
      detail,
    );
  }
  return new PerformanceEntryImplementation(
    entry.name,
    entry.entryType,
    entry.startTime,
    entry.duration,
  );
}

function filterWrappedEntries(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- readonly array of entry class instances
  entries: readonly PerformanceEntryImplementation[],
  name: string | null,
  type: string | null,
): PerformanceEntryImplementation[] {
  return entries.filter(
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- entry fields are readonly
    (entry: PerformanceEntryImplementation): boolean =>
      (name === null || entry.name === name) && (type === null || entry.entryType === type),
  );
}

class PerformanceObserverEntryListImplementation {
  readonly #entries: PerformanceEntryImplementation[];

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- readonly array of entry class instances
  constructor(entries: readonly PerformanceEntryImplementation[]) {
    this.#entries = entries.slice();
  }

  getEntries(): PerformanceEntryImplementation[] {
    return this.#entries.slice();
  }

  getEntriesByName(name: string, type?: string): PerformanceEntryImplementation[] {
    return filterWrappedEntries(this.#entries, name, type ?? null);
  }

  getEntriesByType(type: string): PerformanceEntryImplementation[] {
    return filterWrappedEntries(this.#entries, null, type);
  }
}

type ObserverCallback = (
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL PerformanceObserverCallback signature
  entries: PerformanceObserverEntryListImplementation,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL PerformanceObserverCallback signature
  observer: PerformanceObserverTarget,
) => void;

interface PerformanceObserverTarget {
  disconnect(): void;
  observe(options?: PerformanceObserverInitLocal): void;
  takeRecords(): PerformanceEntryImplementation[];
}

interface PerformanceRuntimeState {
  readonly globalObject: PerformanceGlobal;
  readonly timeline: PerformanceTimeline;
}

let activePerformanceState: PerformanceRuntimeState | null = null;

function requirePerformanceState(): PerformanceRuntimeState {
  if (activePerformanceState === null) {
    throw new TypeError("Performance runtime is not initialized");
  }
  return activePerformanceState;
}

class PerformanceObserverImplementation implements PerformanceObserverTarget {
  static readonly supportedEntryTypes: readonly string[] = Object.freeze(["mark", "measure"]);

  readonly #callback: ObserverCallback;
  #isConnected = false;
  #isDeliveryScheduled = false;
  readonly #queuedEntries: PerformanceEntryImplementation[] = [];
  readonly #state: PerformanceRuntimeState;
  readonly #subscriptions: Disposable[] = [];

  constructor(callback: ObserverCallback) {
    if (typeof callback !== "function") {
      throw new TypeError("PerformanceObserver callback must be a function");
    }
    this.#state = requirePerformanceState();
    this.#callback = callback;
  }

  #disposeSubscriptions(): void {
    for (const subscription of this.#subscriptions.splice(0)) {
      subscription[Symbol.dispose]();
    }
  }

  #scheduleDelivery(): void {
    if (this.#isDeliveryScheduled || this.#queuedEntries.length === 0) {
      return;
    }
    this.#isDeliveryScheduled = true;
    void Promise.resolve().then((): null => {
      this.#isDeliveryScheduled = false;
      if (!this.#isConnected || this.#queuedEntries.length === 0) {
        return null;
      }
      const batch = this.#queuedEntries.splice(0);
      this.#callback(new PerformanceObserverEntryListImplementation(batch), this);
      return null;
    });
  }

  disconnect(): void {
    this.#isConnected = false;
    this.#queuedEntries.length = 0;
    this.#disposeSubscriptions();
  }

  observe(options?: PerformanceObserverInitLocal): void {
    const resolvedOptions: PerformanceObserverInitLocal =
      options && typeof options === "object" ? options : {};
    if (resolvedOptions.entryTypes !== undefined) {
      this.#disposeSubscriptions();
    }
    this.#isConnected = true;
    const subscription = this.#state.timeline.observe(resolvedOptions, (entries): void => {
      if (!this.#isConnected) {
        return;
      }
      for (const entry of entries) {
        this.#queuedEntries.push(wrapTimelineEntry(entry));
      }
      this.#scheduleDelivery();
    });
    this.#subscriptions.push(subscription);
  }

  takeRecords(): PerformanceEntryImplementation[] {
    return this.#queuedEntries.splice(0);
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- holds mutable performance global reference
function createPerformanceObject(state: PerformanceRuntimeState): PerformanceGlobal["performance"] {
  return {
    get timeOrigin(): number {
      return state.timeline.timeOriginMilliseconds;
    },
    now: (): number => state.timeline.now(),
    toJSON: (): { readonly timeOrigin: number } => ({
      timeOrigin: state.timeline.timeOriginMilliseconds,
    }),
    mark(markName: string, markOptions?: PerformanceMarkOptions): PerformanceMarkImplementation {
      const entry = state.timeline.mark(markName, markOptions);
      return new PerformanceMarkImplementation(entry.name, {
        startTime: entry.startTime,
        detail: entry.detail,
      });
    },
    measure(
      measureName: string,
      startOrMeasureOptions?: string | number | PerformanceMeasureOptions,
      endMark?: string | number,
    ): PerformanceMeasureImplementation {
      try {
        const entry = state.timeline.measure(measureName, startOrMeasureOptions, endMark);
        return new PerformanceMeasureImplementation(
          entry.name,
          entry.startTime,
          entry.duration,
          entry.detail,
        );
      } catch (error) {
        if (error instanceof SyntaxError && typeof state.globalObject.DOMException === "function") {
          throw new state.globalObject.DOMException(error.message, "SyntaxError");
        }
        throw error;
      }
    },
    clearMarks: (markName?: string): void => {
      state.timeline.clearMarks(markName);
    },
    clearMeasures: (measureName?: string): void => {
      state.timeline.clearMeasures(measureName);
    },
    getEntries: (): PerformanceEntryImplementation[] =>
      state.timeline.getEntries().map((entry) => wrapTimelineEntry(entry)),
    getEntriesByType: (type: string): PerformanceEntryImplementation[] =>
      state.timeline.getEntries({ type }).map((entry) => wrapTimelineEntry(entry)),
    getEntriesByName: (name: string, type?: string): PerformanceEntryImplementation[] => {
      const filter = type === undefined ? { name } : { name, type };
      return state.timeline.getEntries(filter).map((entry) => wrapTimelineEntry(entry));
    },
  };
}

/**
 * Installs High Resolution Time and User Timing globals onto `globalThis`.
 *
 * @param __native Native host bridge providing monotonic clock and time origin calls
 */
export function installPerformance(__native: Readonly<PerformanceNativeBridge>): void {
  function readNowMilliseconds(): number {
    return $ttunlov_monotonic_ms(__native);
  }

  const timeOriginMilliseconds =
    typeof __native.web_performance_time_origin_us === "function"
      ? __native.web_performance_time_origin_us() / PERFORMANCE_MICROSECONDS_PER_MILLISECOND
      : Date.now();

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs performance globals onto globalThis
  const globalObject = globalThis as unknown as PerformanceGlobal;
  const timeline = createPerformanceTimeline({
    now: readNowMilliseconds,
    timeOriginMilliseconds,
  });
  const state: PerformanceRuntimeState = {
    globalObject,
    timeline,
  };
  activePerformanceState = state;

  globalObject.PerformanceEntry = PerformanceEntryImplementation;
  globalObject.PerformanceMark = PerformanceMarkImplementation;
  globalObject.PerformanceMeasure = PerformanceMeasureImplementation;
  globalObject.PerformanceObserverEntryList = PerformanceObserverEntryListImplementation;
  globalObject.PerformanceObserver = PerformanceObserverImplementation;
  globalObject.performance = createPerformanceObject(state);
}
