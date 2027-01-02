/* oxlint-disable max-lines */
/**
 * Installs cooperative task scheduling globals (`scheduler`, `TaskController`,
 * `TaskSignal`, `TaskPriorityChangeEvent`, `requestIdleCallback`,
 * `cancelIdleCallback`, `requestAnimationFrame`, and `cancelAnimationFrame`).
 *
 * @module ttunlov:web/scheduling
 * @internal
 */
import type {
  PostTaskOptions,
  TaskPriority,
  TaskScheduler,
  TaskSignalHandle,
} from "ttunlov:async/scheduler";
import { TASK_PRIORITIES, createTaskScheduler } from "ttunlov:async/scheduler";
import { attachCompositeAbortListeners, wrapWithAsyncContext } from "ttunlov:web/_internal/runtime";

/** Native host bridge contract for cooperative task scheduling timer calls. */
export interface SchedulingNativeBridge {
  __dispatch_sched?: (wakeIdentifier: number) => void;
  timer_cancel(wakeIdentifier: number): void;
  timer_schedule_us(delayMicroseconds: number): number;
  web_core_monotonic_us?: () => number;
}

type LocalTaskPriority = TaskPriority;

interface LocalTaskPriorityChangeEventInit extends EventInit {
  readonly previousPriority: LocalTaskPriority;
}

interface LocalTaskSignalAnyInit {
  readonly priority?: unknown;
}

interface LocalTaskControllerInit {
  readonly priority?: LocalTaskPriority;
}

interface LocalSchedulerPostTaskOptions {
  readonly delay?: number;
  readonly priority?: LocalTaskPriority;
  readonly signal?: AbortSignal;
}

interface LocalIdleRequestOptions {
  readonly timeout?: number;
}

interface LocalIdleDeadline {
  readonly didTimeout: boolean;
  timeRemaining(): number;
}

interface AbortSignalInternal {
  abortReason: unknown;
  isAborted: boolean;
}

interface EventInternal {
  isTrusted: boolean;
}

interface SchedulingGlobal {
  scheduler: {
    postTask<T>(
      callback: () => PromiseLike<T> | T,
      options?: LocalSchedulerPostTaskOptions,
    ): Promise<T>;
    yield(): Promise<void>;
  };
  TaskController: unknown;
  TaskPriorityChangeEvent: unknown;
  TaskSignal: unknown;
  cancelAnimationFrame: (handle: number) => void;
  cancelIdleCallback: (handle: number) => void;
  requestAnimationFrame: (callback: (time: number) => void) => number;
  requestIdleCallback: (
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL IdleRequestCallback signature
    callback: (deadline: LocalIdleDeadline) => void,
    options?: LocalIdleRequestOptions,
  ) => number;
}

interface IdleCallbackRecord {
  wakeIdentifier: number;
}

const HEADLESS_FRAME_PERIOD_MICROSECONDS = 16667;
const IDLE_BUDGET_MILLISECONDS = 50;
const SCHEDULING_MICROSECONDS_PER_MILLISECOND = 1000;

const INTERNAL_TASK_SIGNAL_TOKEN = {};

type PriorityObserver = (
  previousPriority: LocalTaskPriority,
  nextPriority: LocalTaskPriority,
) => void;

function validatePriority(candidate: unknown): LocalTaskPriority {
  const priorityText = String(candidate);
  if (
    priorityText === TASK_PRIORITIES.userBlocking ||
    priorityText === TASK_PRIORITIES.userVisible ||
    priorityText === TASK_PRIORITIES.background
  ) {
    return priorityText;
  }
  throw new TypeError("Invalid TaskPriority: " + priorityText);
}

class TaskPriorityChangeEvent extends Event {
  readonly previousPriority: LocalTaskPriority;

  constructor(type: string, eventInitDict: Readonly<LocalTaskPriorityChangeEventInit>) {
    if (
      Object.is(eventInitDict, null) ||
      typeof eventInitDict !== "object" ||
      eventInitDict.previousPriority === undefined
    ) {
      throw new TypeError("TaskPriorityChangeEvent requires previousPriority");
    }
    super(type, eventInitDict);
    this.previousPriority = validatePriority(eventInitDict.previousPriority);
  }
}

class TaskSignal extends AbortSignal {
  currentPriority: LocalTaskPriority;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL TaskSignal handler signature
  onprioritychange: ((this: TaskSignal, event: TaskPriorityChangeEvent) => unknown) | null;
  readonly taskObservers: Set<PriorityObserver>;

  constructor(token: unknown, priority: LocalTaskPriority) {
    if (token !== INTERNAL_TASK_SIGNAL_TOKEN) {
      throw new TypeError("Illegal constructor");
    }
    super();
    this.currentPriority = priority;
    this.onprioritychange = null;
    this.taskObservers = new Set<PriorityObserver>();
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL TaskSignal.any signature
  static override any(signals: Iterable<AbortSignal>, init?: LocalTaskSignalAnyInit): TaskSignal {
    const inputSignals = Array.from(signals);
    const resolvedInit: LocalTaskSignalAnyInit = init && typeof init === "object" ? init : {};
    let priority: LocalTaskPriority = "user-visible";
    let sourceTaskSignal: TaskSignal | null = null;
    if (resolvedInit.priority instanceof TaskSignal) {
      priority = resolvedInit.priority.priority;
      sourceTaskSignal = resolvedInit.priority;
    } else if (resolvedInit.priority !== undefined) {
      priority = validatePriority(resolvedInit.priority);
    }

    const composite = new TaskSignal(INTERNAL_TASK_SIGNAL_TOKEN, priority);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- initializes internal AbortSignal fields
    const compositeInternal = composite as unknown as AbortSignalInternal;
    for (let signalIndex = 0; signalIndex < inputSignals.length; signalIndex += 1) {
      const candidateSignal = inputSignals[signalIndex];
      if (!(candidateSignal instanceof AbortSignal)) {
        throw new TypeError("TaskSignal.any expects AbortSignal instances");
      }
      if (candidateSignal.aborted) {
        compositeInternal.isAborted = true;
        compositeInternal.abortReason = candidateSignal.reason;
        return composite;
      }
    }
    attachCompositeAbortListeners(inputSignals, (reason: unknown): void => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- passes internal AbortSignal handle to runtime hook
      $ttunlov_trigger_abort(composite as unknown as __TtunlovAbortSignalInternal, reason);
    });
    if (sourceTaskSignal !== null) {
      const observedSourceSignal = sourceTaskSignal;
      observedSourceSignal.addEventListener("prioritychange", function onPriorityChange(): void {
        updateTaskSignalPriority(composite, observedSourceSignal.priority);
      });
    }
    return composite;
  }

  get priority(): LocalTaskPriority {
    return this.currentPriority;
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates signal.currentPriority in place
function updateTaskSignalPriority(signal: TaskSignal, newPriority: LocalTaskPriority): void {
  const previousPriority = signal.currentPriority;
  if (previousPriority === newPriority) {
    return;
  }
  signal.currentPriority = newPriority;
  for (const observer of signal.taskObservers) {
    observer(previousPriority, newPriority);
  }
  const changeEvent = new TaskPriorityChangeEvent("prioritychange", { previousPriority });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- marks synthetic prioritychange event as trusted
  (changeEvent as unknown as EventInternal).isTrusted = true;
  $ttunlov_dispatch_event(signal, signal.onprioritychange, changeEvent);
}

class TaskController extends AbortController {
  #isChangingPriority = false;
  override readonly signal: TaskSignal;

  constructor(init?: LocalTaskControllerInit) {
    super();
    const resolvedInit: LocalTaskControllerInit = init && typeof init === "object" ? init : {};
    const priority: LocalTaskPriority =
      resolvedInit.priority === undefined
        ? "user-visible"
        : validatePriority(resolvedInit.priority);
    this.signal = new TaskSignal(INTERNAL_TASK_SIGNAL_TOKEN, priority);
  }

  setPriority(priority: LocalTaskPriority): void {
    if (this.#isChangingPriority) {
      throw new DOMException("Priority change is already in progress", "NotAllowedError");
    }
    const nextPriority = validatePriority(priority);
    this.#isChangingPriority = true;
    try {
      updateTaskSignalPriority(this.signal, nextPriority);
    } finally {
      this.#isChangingPriority = false;
    }
  }
}

interface SchedulingRuntimeState {
  readonly cancelWake: (wakeIdentifier: number) => void;
  readonly readNowMilliseconds: () => number;
  readonly scheduleWakeMicroseconds: (delayMicroseconds: number, handler: () => void) => number;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- wraps mutable TaskSignal handle
function toTaskSignalHandle(taskSignal: TaskSignal): TaskSignalHandle {
  return {
    get priority(): LocalTaskPriority {
      return taskSignal.priority;
    },
    get aborted(): boolean {
      return taskSignal.aborted;
    },
    get reason(): unknown {
      return taskSignal.reason;
    },
    get signal(): AbortSignal {
      return taskSignal;
    },
    onPriorityChange(listener: PriorityObserver): Disposable {
      taskSignal.taskObservers.add(listener);
      return {
        [Symbol.dispose](): void {
          taskSignal.taskObservers.delete(listener);
        },
      };
    },
  };
}

function buildPostTaskOptions(options?: LocalSchedulerPostTaskOptions): PostTaskOptions {
  const resolvedOptions: LocalSchedulerPostTaskOptions =
    options && typeof options === "object" ? options : {};
  let delayMilliseconds: number | undefined;
  if (resolvedOptions.delay !== undefined) {
    const parsedDelay = resolvedOptions.delay;
    if (!Number.isFinite(parsedDelay) || parsedDelay < 0) {
      throw new TypeError("scheduler.postTask delay must be non-negative");
    }
    delayMilliseconds = parsedDelay;
  }

  const abortSignal = resolvedOptions.signal;
  if (abortSignal !== undefined && abortSignal.aborted) {
    throw abortSignal.reason;
  }

  if (resolvedOptions.priority !== undefined) {
    const priority = validatePriority(resolvedOptions.priority);
    if (abortSignal !== undefined && delayMilliseconds !== undefined) {
      return { priority, signal: abortSignal, delayMilliseconds };
    }
    if (abortSignal !== undefined) {
      return { priority, signal: abortSignal };
    }
    if (delayMilliseconds !== undefined) {
      return { priority, delayMilliseconds };
    }
    return { priority };
  }

  if (abortSignal instanceof TaskSignal) {
    const signalHandle = toTaskSignalHandle(abortSignal);
    return delayMilliseconds === undefined
      ? { signal: signalHandle }
      : { signal: signalHandle, delayMilliseconds };
  }

  if (abortSignal !== undefined && delayMilliseconds !== undefined) {
    return { signal: abortSignal, delayMilliseconds };
  }
  if (abortSignal !== undefined) {
    return { signal: abortSignal };
  }
  if (delayMilliseconds !== undefined) {
    return { delayMilliseconds };
  }
  return {};
}

function createSchedulerObject(state: SchedulingRuntimeState): SchedulingGlobal["scheduler"] {
  const taskScheduler: TaskScheduler = createTaskScheduler({
    scheduleTurn(callback: () => void): void {
      state.scheduleWakeMicroseconds(0, callback);
    },
    scheduleDelay(callback: () => void, delayMilliseconds: number): () => void {
      const wakeIdentifier = state.scheduleWakeMicroseconds(
        Math.trunc(delayMilliseconds * SCHEDULING_MICROSECONDS_PER_MILLISECOND),
        callback,
      );
      return (): void => {
        state.cancelWake(wakeIdentifier);
      };
    },
  });

  const scheduler: SchedulingGlobal["scheduler"] = {
    postTask<T>(
      callback: () => PromiseLike<T> | T,
      options?: LocalSchedulerPostTaskOptions,
    ): Promise<T> {
      if (typeof callback !== "function") {
        return Promise.reject(new TypeError("scheduler.postTask callback must be a function"));
      }
      let postTaskOptions: PostTaskOptions;
      try {
        postTaskOptions = buildPostTaskOptions(options);
      } catch (error) {
        const deferred = Promise.withResolvers<T>();
        deferred.reject(error);
        return deferred.promise;
      }
      const wrappedCallback = wrapWithAsyncContext(callback);
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wrapWithAsyncContext preserves callable signature
      return taskScheduler.postTask(wrappedCallback as () => T | Promise<T>, postTaskOptions);
    },
    yield(): Promise<void> {
      return scheduler.postTask((): void => {}, { priority: TASK_PRIORITIES.userVisible });
    },
  };
  return scheduler;
}

function createIdleDeadline(
  state: SchedulingRuntimeState,
  timeoutDeadlineMilliseconds: number | null,
): LocalIdleDeadline {
  const callbackStartMilliseconds = state.readNowMilliseconds();
  const didTimeout =
    timeoutDeadlineMilliseconds !== null &&
    callbackStartMilliseconds >= timeoutDeadlineMilliseconds;
  const budgetEndMilliseconds = callbackStartMilliseconds + IDLE_BUDGET_MILLISECONDS;
  return {
    get didTimeout(): boolean {
      return didTimeout;
    },
    timeRemaining(): number {
      if (didTimeout) {
        return 0;
      }
      const millisecondsRemaining = budgetEndMilliseconds - state.readNowMilliseconds();
      if (millisecondsRemaining <= 0) {
        return 0;
      }
      return millisecondsRemaining > IDLE_BUDGET_MILLISECONDS
        ? IDLE_BUDGET_MILLISECONDS
        : millisecondsRemaining;
    },
  };
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- installs idle callbacks on mutable globalObject
function installIdleCallbacks(globalObject: SchedulingGlobal, state: SchedulingRuntimeState): void {
  let nextIdleHandle = 1;
  const idleCallbacks = new Map<number, IdleCallbackRecord>();

  globalObject.requestIdleCallback = function requestIdleCallback(
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL IdleRequestCallback signature
    callback: (deadline: LocalIdleDeadline) => void,
    options?: LocalIdleRequestOptions,
  ): number {
    if (typeof callback !== "function") {
      throw new TypeError("requestIdleCallback callback must be a function");
    }
    const resolvedOptions: LocalIdleRequestOptions =
      options && typeof options === "object" ? options : {};
    const timeoutMilliseconds =
      resolvedOptions.timeout !== undefined && resolvedOptions.timeout > 0
        ? resolvedOptions.timeout
        : null;
    const timeoutDeadlineMilliseconds =
      timeoutMilliseconds === null ? null : state.readNowMilliseconds() + timeoutMilliseconds;
    const handle = nextIdleHandle;
    nextIdleHandle += 1;

    const wrappedCallback = wrapWithAsyncContext(callback);
    const wakeIdentifier = state.scheduleWakeMicroseconds(0, function runIdle(): void {
      if (!idleCallbacks.has(handle)) {
        return;
      }
      idleCallbacks.delete(handle);
      wrappedCallback(createIdleDeadline(state, timeoutDeadlineMilliseconds));
    });
    idleCallbacks.set(handle, { wakeIdentifier });
    return handle;
  };

  globalObject.cancelIdleCallback = function cancelIdleCallback(handle: number): void {
    const record = idleCallbacks.get(handle);
    if (record === undefined) {
      return;
    }
    idleCallbacks.delete(handle);
    state.cancelWake(record.wakeIdentifier);
  };
}

function installAnimationFrames(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- installs animation frames on mutable globalObject
  globalObject: SchedulingGlobal,
  state: SchedulingRuntimeState,
): void {
  let nextFrameHandle = 1;
  let pendingFrameCallbacks = new Map<number, (time: number) => void>();
  let frameWakeIdentifier = 0;

  globalObject.requestAnimationFrame = function requestAnimationFrame(
    callback: (time: number) => void,
  ): number {
    if (typeof callback !== "function") {
      throw new TypeError("requestAnimationFrame callback must be a function");
    }
    const handle = nextFrameHandle;
    nextFrameHandle += 1;
    pendingFrameCallbacks.set(handle, wrapWithAsyncContext(callback));

    if (frameWakeIdentifier === 0) {
      frameWakeIdentifier = state.scheduleWakeMicroseconds(
        HEADLESS_FRAME_PERIOD_MICROSECONDS,
        function runFrame(): void {
          frameWakeIdentifier = 0;
          const callbackBatch = pendingFrameCallbacks;
          pendingFrameCallbacks = new Map<number, (time: number) => void>();
          const frameTimestampMilliseconds = state.readNowMilliseconds();
          for (const frameCallback of callbackBatch.values()) {
            frameCallback(frameTimestampMilliseconds);
          }
        },
      );
    }
    return handle;
  };

  globalObject.cancelAnimationFrame = function cancelAnimationFrame(handle: number): void {
    if (!pendingFrameCallbacks.delete(handle)) {
      return;
    }
    if (pendingFrameCallbacks.size === 0 && frameWakeIdentifier !== 0) {
      const activeWakeIdentifier = frameWakeIdentifier;
      frameWakeIdentifier = 0;
      state.cancelWake(activeWakeIdentifier);
    }
  };
}

/**
 * Installs `scheduler`, `TaskController`, `TaskSignal`, `TaskPriorityChangeEvent`,
 * idle callbacks, and animation frame scheduling globals onto `globalThis`.
 *
 * @param __native Native host bridge implementing microsecond timer scheduling
 */
export function installScheduling(__native: Readonly<SchedulingNativeBridge>): void {
  const wakeHandlers = new Map<number, () => void>();
  Reflect.set(__native, "__dispatch_sched", function dispatchSched(wakeIdentifier: number): void {
    const handler = wakeHandlers.get(wakeIdentifier);
    if (handler === undefined) {
      return;
    }
    wakeHandlers.delete(wakeIdentifier);
    handler();
  });

  const state: SchedulingRuntimeState = {
    readNowMilliseconds(): number {
      return $ttunlov_monotonic_ms(__native);
    },
    scheduleWakeMicroseconds(delayMicroseconds: number, handler: () => void): number {
      const wakeIdentifier = __native.timer_schedule_us(delayMicroseconds);
      wakeHandlers.set(wakeIdentifier, handler);
      return wakeIdentifier;
    },
    cancelWake(wakeIdentifier: number): void {
      wakeHandlers.delete(wakeIdentifier);
      __native.timer_cancel(wakeIdentifier);
    },
  };

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs scheduling globals onto globalThis
  const globalObject = globalThis as unknown as SchedulingGlobal;
  globalObject.scheduler = createSchedulerObject(state);
  installIdleCallbacks(globalObject, state);
  installAnimationFrames(globalObject, state);
  globalObject.TaskPriorityChangeEvent = TaskPriorityChangeEvent;
  globalObject.TaskSignal = TaskSignal;
  globalObject.TaskController = TaskController;
}
