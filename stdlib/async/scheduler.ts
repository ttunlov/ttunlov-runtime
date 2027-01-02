/**
 * `ttunlov:async/scheduler`: Schedules prioritized cooperative tasks supporting
 * callbacks, promises, and sync/async generator yielding with live
 * reprioritization and abort cancellation.
 *
 * @module
 */
import { createListenerRegistry } from "ttunlov:shared/listeners";

/**
 * Supported scheduling priority tiers ordered from highest to lowest urgency.
 *
 * @example
 * ```ts
 * import { TASK_PRIORITIES } from "ttunlov:async/scheduler";
 *
 * console.log(TASK_PRIORITIES.userBlocking, TASK_PRIORITIES.background);
 * ```
 */
export const TASK_PRIORITIES = {
  userBlocking: "user-blocking",
  userVisible: "user-visible",
  background: "background",
} as const;

/**
 * Priority tier assigned to a scheduled task.
 *
 * @example
 * ```ts
 * import { TASK_PRIORITIES, type TaskPriority } from "ttunlov:async/scheduler";
 *
 * const priority: TaskPriority = TASK_PRIORITIES.userVisible;
 * console.log(priority);
 * ```
 */
export type TaskPriority = (typeof TASK_PRIORITIES)[keyof typeof TASK_PRIORITIES];

/**
 * Options for {@link createTaskController}.
 *
 * @example
 * ```ts
 * import { TASK_PRIORITIES, type TaskControllerOptions } from "ttunlov:async/scheduler";
 *
 * const options: TaskControllerOptions = { priority: TASK_PRIORITIES.background };
 * ```
 */
export interface TaskControllerOptions {
  /**
   * Initial priority for tasks bound to the controller's signal.
   *
   * @default `"user-visible"`
   */
  readonly priority?: TaskPriority;
}

/**
 * Read-only view of a task controller's abort state and dynamic priority.
 *
 * @example
 * ```ts
 * import { createTaskController, TASK_PRIORITIES } from "ttunlov:async/scheduler";
 *
 * const controller = createTaskController();
 * using subscription = controller.signal.onPriorityChange((previous, next) => {
 *   console.log(previous, next);
 * });
 * controller.setPriority(TASK_PRIORITIES.userBlocking);
 * ```
 */
export interface TaskSignalHandle {
  /** Current priority tier of the signal. */
  readonly priority: TaskPriority;
  /** Whether the underlying abort signal has aborted. */
  readonly aborted: boolean;
  /** Abort reason if aborted, otherwise `undefined`. */
  readonly reason: unknown;
  /** Underlying standard `AbortSignal`. */
  readonly signal: AbortSignal;
  /**
   * Subscribes to priority transitions on this signal.
   *
   * @param listener Invoked with `(previousPriority, nextPriority)` on change.
   * @returns A `Disposable` handle that removes the subscription.
   */
  onPriorityChange(
    listener: (previousPriority: TaskPriority, nextPriority: TaskPriority) => void,
  ): Disposable;
}

/**
 * Controller that manages abort state and live priority changes for scheduled tasks.
 *
 * @example
 * ```ts
 * import { createTaskController, TASK_PRIORITIES } from "ttunlov:async/scheduler";
 *
 * const controller = createTaskController({ priority: TASK_PRIORITIES.background });
 * controller.setPriority(TASK_PRIORITIES.userVisible);
 * ```
 */
export interface TaskControllerHandle {
  /** Read-only signal handle passed to {@link TaskScheduler.postTask}. */
  readonly signal: TaskSignalHandle;
  /**
   * Updates the signal's priority and notifies subscribed tasks and listeners.
   *
   * @param priority New priority tier to apply.
   */
  setPriority(priority: TaskPriority): void;
  /**
   * Aborts the signal and cancels any queued or yielded tasks observing it.
   *
   * @param reason Optional abort reason.
   */
  abort(reason?: unknown): void;
}

/**
 * Callback accepted by {@link TaskScheduler.postTask}.
 *
 * Returning a sync `Generator` or `AsyncGenerator` causes the scheduler to
 * step through `.next()` once per scheduled turn, checking abort state and
 * honoring live `setPriority()` changes between yields.
 *
 * @example
 * ```ts
 * import type { TaskCallback } from "ttunlov:async/scheduler";
 *
 * const callback: TaskCallback<number> = function* () {
 *   yield;
 *   return 42;
 * };
 * ```
 */
export type TaskCallback<Result> = () =>
  | Result
  | Promise<Result>
  | Generator<void, Result, void>
  | AsyncGenerator<void, Result, void>;

/**
 * Scheduling options for {@link TaskScheduler.postTask}.
 *
 * @example
 * ```ts
 * import { TASK_PRIORITIES, type PostTaskOptions } from "ttunlov:async/scheduler";
 *
 * const options: PostTaskOptions = {
 *   priority: TASK_PRIORITIES.userBlocking,
 *   delayMilliseconds: 10,
 * };
 * ```
 */
export interface PostTaskOptions {
  /** Explicit priority tier. Overrides `signal.priority` when both are provided. */
  readonly priority?: TaskPriority;
  /** Abort signal or dynamic task signal handle controlling cancellation and priority. */
  readonly signal?: AbortSignal | Readonly<TaskSignalHandle>;
  /** Non-negative delay in milliseconds before entering the priority queue. */
  readonly delayMilliseconds?: number;
}

/**
 * Runtime hooks for customizing how {@link createTaskScheduler} schedules turns and delays.
 *
 * @example
 * ```ts
 * import type { TaskSchedulerOptions } from "ttunlov:async/scheduler";
 *
 * const options: TaskSchedulerOptions = {
 *   scheduleTurn(callback) {
 *     queueMicrotask(callback);
 *   },
 * };
 * ```
 */
export interface TaskSchedulerOptions {
  /**
   * Schedules a single queue flush turn.
   *
   * @default `queueMicrotask`
   */
  readonly scheduleTurn?: (callback: () => void) => void;
  /**
   * Schedules `callback` after `delayMilliseconds` and returns a cancellation function.
   *
   * @default `setTimeout`
   */
  readonly scheduleDelay?: (callback: () => void, delayMilliseconds: number) => () => void;
}

/**
 * Prioritized cooperative task scheduler interface.
 *
 * @example
 * ```ts
 * import { createTaskScheduler, TASK_PRIORITIES } from "ttunlov:async/scheduler";
 *
 * const scheduler = createTaskScheduler();
 * const value = await scheduler.postTask(() => "done", {
 *   priority: TASK_PRIORITIES.userVisible,
 * });
 * console.log(value);
 * ```
 */
export interface TaskScheduler {
  /**
   * Enqueues `callback` at the resolved priority and optional delay, returning a
   * promise settled with its return value (or generator return value).
   *
   * @param callback Callback or generator function to schedule.
   * @param options Optional priority, signal, and delay configuration.
   * @returns Promise resolving with the task's return value.
   */
  postTask<Result>(callback: TaskCallback<Result>, options?: PostTaskOptions): Promise<Result>;
}

type PriorityChangeListener = (previousPriority: TaskPriority, nextPriority: TaskPriority) => void;

interface TaskIterator<Result> {
  readonly next: () => IteratorResult<void, Result> | Promise<IteratorResult<void, Result>>;
  readonly return?: (
    value?: unknown,
  ) => IteratorResult<void, Result> | Promise<IteratorResult<void, Result>>;
}

interface ScheduledTask {
  readonly runTurn: () => void;
}

interface ParsedPostTaskOptions {
  readonly abortSignal: AbortSignal | undefined;
  readonly delayMilliseconds: number;
  readonly dynamicSignal: Readonly<TaskSignalHandle> | null;
  readonly priority: TaskPriority;
}

const PRIORITY_ORDER: readonly TaskPriority[] = [
  TASK_PRIORITIES.userBlocking,
  TASK_PRIORITIES.userVisible,
  TASK_PRIORITIES.background,
];

function validatePriority(candidate: unknown): TaskPriority {
  const priorityText = String(candidate);
  if (
    priorityText !== TASK_PRIORITIES.userBlocking &&
    priorityText !== TASK_PRIORITIES.userVisible &&
    priorityText !== TASK_PRIORITIES.background
  ) {
    throw new TypeError(`Invalid TaskPriority: ${priorityText}`);
  }
  return priorityText;
}

function isTaskSignalHandle(
  candidate: AbortSignal | Readonly<TaskSignalHandle>,
): candidate is Readonly<TaskSignalHandle> {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    "priority" in candidate &&
    "onPriorityChange" in candidate &&
    typeof candidate.onPriorityChange === "function" &&
    "signal" in candidate
  );
}

function isTaskIterator(candidate: unknown): candidate is TaskIterator<unknown> {
  if (typeof candidate !== "object" || candidate === null) {
    return false;
  }
  if (typeof Reflect.get(candidate, "next") !== "function") {
    return false;
  }
  return Symbol.iterator in candidate || Symbol.asyncIterator in candidate;
}

function isPromiseLike(candidate: unknown): candidate is PromiseLike<unknown> {
  return (
    (typeof candidate === "object" || typeof candidate === "function") &&
    candidate !== null &&
    typeof Reflect.get(candidate, "then") === "function"
  );
}

function invokeIteratorReturn(iterator: TaskIterator<unknown> | null): void {
  if (iterator === null || typeof iterator.return !== "function") {
    return;
  }
  try {
    const returnOutput = iterator.return();
    if (isPromiseLike(returnOutput)) {
      void Promise.resolve(returnOutput).catch((): void => {});
    }
  } catch {
    // Suppress teardown errors when aborting a suspended generator.
  }
}

function defaultScheduleTurn(callback: () => void): void {
  if (typeof queueMicrotask === "function") {
    queueMicrotask(callback);
    return;
  }
  void (async (): Promise<void> => {
    await Promise.resolve();
    callback();
  })();
}

function defaultScheduleDelay(callback: () => void, delayMilliseconds: number): () => void {
  if (typeof setTimeout === "function" && typeof clearTimeout === "function") {
    const timerHandle = setTimeout(callback, delayMilliseconds);
    return (): void => {
      clearTimeout(timerHandle);
    };
  }
  let isCancelled = false;
  defaultScheduleTurn((): void => {
    if (!isCancelled) {
      callback();
    }
  });
  return (): void => {
    isCancelled = true;
  };
}

function parsePostTaskOptions(options?: PostTaskOptions): ParsedPostTaskOptions {
  const resolvedOptions: PostTaskOptions = options && typeof options === "object" ? options : {};
  let delayMilliseconds = 0;
  if (resolvedOptions.delayMilliseconds !== undefined) {
    delayMilliseconds = resolvedOptions.delayMilliseconds;
    if (!Number.isFinite(delayMilliseconds) || delayMilliseconds < 0) {
      throw new TypeError("Task delayMilliseconds must be a non-negative finite number");
    }
  }

  const rawSignal = resolvedOptions.signal;
  const dynamicSignal = rawSignal !== undefined && isTaskSignalHandle(rawSignal) ? rawSignal : null;
  const abortSignal: AbortSignal | undefined =
    rawSignal === undefined
      ? undefined
      : isTaskSignalHandle(rawSignal)
        ? rawSignal.signal
        : rawSignal;
  if (abortSignal !== undefined && abortSignal.aborted) {
    throw abortSignal.reason;
  }

  if (resolvedOptions.priority !== undefined) {
    return {
      abortSignal,
      delayMilliseconds,
      dynamicSignal: null,
      priority: validatePriority(resolvedOptions.priority),
    };
  }
  if (dynamicSignal !== null) {
    return {
      abortSignal,
      delayMilliseconds,
      dynamicSignal,
      priority: validatePriority(dynamicSignal.priority),
    };
  }
  return {
    abortSignal,
    delayMilliseconds,
    dynamicSignal: null,
    priority: TASK_PRIORITIES.userVisible,
  };
}

function createPriorityChangeError(): Error {
  if (typeof DOMException === "function") {
    return new DOMException("Priority change is already in progress", "NotAllowedError");
  }
  const error = new Error("Priority change is already in progress");
  error.name = "NotAllowedError";
  return error;
}

/**
 * Creates a task controller whose signal supports both abort cancellation and
 * dynamic priority updates for tasks scheduled via {@link createTaskScheduler}.
 *
 * @param options Optional initial priority configuration.
 * @returns A new {@link TaskControllerHandle}.
 *
 * @example
 * ```ts
 * import { createTaskController, TASK_PRIORITIES } from "ttunlov:async/scheduler";
 *
 * const controller = createTaskController({ priority: TASK_PRIORITIES.userVisible });
 * controller.setPriority(TASK_PRIORITIES.userBlocking);
 * console.log(controller.signal.priority);
 * ```
 */
export function createTaskController(options?: TaskControllerOptions): TaskControllerHandle {
  const resolvedOptions: TaskControllerOptions =
    options && typeof options === "object" ? options : {};
  let currentPriority: TaskPriority =
    resolvedOptions.priority === undefined
      ? TASK_PRIORITIES.userVisible
      : validatePriority(resolvedOptions.priority);
  let isChangingPriority = false;
  const abortController = new AbortController();
  const listeners = createListenerRegistry<PriorityChangeListener>();

  const signalHandle: TaskSignalHandle = {
    get priority(): TaskPriority {
      return currentPriority;
    },
    get aborted(): boolean {
      return abortController.signal.aborted;
    },
    get reason(): unknown {
      return abortController.signal.reason;
    },
    get signal(): AbortSignal {
      return abortController.signal;
    },
    onPriorityChange: (listener) => listeners.add(listener),
  };

  return {
    signal: signalHandle,
    setPriority(priority: TaskPriority): void {
      if (isChangingPriority) {
        throw createPriorityChangeError();
      }
      const nextPriority = validatePriority(priority);
      if (nextPriority === currentPriority) {
        return;
      }
      const previousPriority = currentPriority;
      currentPriority = nextPriority;
      isChangingPriority = true;
      try {
        listeners.notify(previousPriority, nextPriority);
      } finally {
        isChangingPriority = false;
      }
    },
    abort(reason?: unknown): void {
      abortController.abort(reason);
    },
  };
}

interface SchedulerQueue {
  readonly enqueue: (priority: TaskPriority, task: ScheduledTask) => void;
  readonly remove: (priority: TaskPriority, task: ScheduledTask) => void;
  readonly ensureFlushScheduled: () => void;
}

function createSchedulerQueue(scheduleTurn: (callback: () => void) => void): SchedulerQueue {
  let isTurnScheduled = false;
  const priorityQueues: Record<TaskPriority, ScheduledTask[]> = {
    "user-blocking": [],
    "user-visible": [],
    background: [],
  };

  function hasQueuedTasks(): boolean {
    return (
      priorityQueues["user-blocking"].length > 0 ||
      priorityQueues["user-visible"].length > 0 ||
      priorityQueues.background.length > 0
    );
  }

  function dequeueHighestPriorityTask(): ScheduledTask | undefined {
    for (let priorityIndex = 0; priorityIndex < PRIORITY_ORDER.length; priorityIndex += 1) {
      const priority = PRIORITY_ORDER[priorityIndex];
      if (priority === undefined) {
        continue;
      }
      const queue = priorityQueues[priority];
      if (queue.length > 0) {
        return queue.shift();
      }
    }
    return undefined;
  }

  function ensureFlushScheduled(): void {
    if (isTurnScheduled || !hasQueuedTasks()) {
      return;
    }
    isTurnScheduled = true;
    scheduleTurn(function flushNextTask(): void {
      isTurnScheduled = false;
      const nextTask = dequeueHighestPriorityTask();
      if (nextTask !== undefined) {
        nextTask.runTurn();
      }
      if (hasQueuedTasks()) {
        ensureFlushScheduled();
      }
    });
  }

  return {
    enqueue(priority: TaskPriority, task: ScheduledTask): void {
      priorityQueues[priority].push(task);
      ensureFlushScheduled();
    },
    remove(priority: TaskPriority, task: ScheduledTask): void {
      const queue = priorityQueues[priority];
      const taskIndex = queue.indexOf(task);
      if (taskIndex !== -1) {
        queue.splice(taskIndex, 1);
      }
    },
    ensureFlushScheduled,
  };
}

interface TaskLifecycle {
  readonly isCancelled: () => boolean;
  readonly enqueue: () => void;
  readonly cancel: (reason: unknown) => void;
  readonly finishSuccess: (output: unknown) => void;
  readonly finishFailure: (error: unknown) => void;
  readonly setIterator: (nextIterator: TaskIterator<unknown> | null) => void;
  readonly getIterator: () => TaskIterator<unknown> | null;
}

function handleIteratorStep(
  lifecycle: TaskLifecycle,
  abortSignal: AbortSignal | undefined,
  step: Readonly<IteratorResult<void, unknown>>,
): void {
  if (lifecycle.isCancelled()) {
    return;
  }
  if (abortSignal !== undefined && abortSignal.aborted) {
    lifecycle.cancel(abortSignal.reason);
    return;
  }
  if (step.done === true) {
    lifecycle.finishSuccess(step.value);
    return;
  }
  lifecycle.enqueue();
}

function isIteratorResult(candidate: unknown): candidate is IteratorResult<void, unknown> {
  return typeof candidate === "object" && candidate !== null && "done" in candidate;
}

async function awaitIteratorStep(
  lifecycle: TaskLifecycle,
  abortSignal: AbortSignal | undefined,
  stepOutcome: Readonly<PromiseLike<unknown>>,
): Promise<void> {
  try {
    const resolvedStep = await stepOutcome;
    if (!isIteratorResult(resolvedStep)) {
      lifecycle.finishFailure(new TypeError("Task iterator returned a non-object result"));
      return;
    }
    handleIteratorStep(lifecycle, abortSignal, resolvedStep);
  } catch (error: unknown) {
    lifecycle.finishFailure(error);
  }
}

function stepTaskIterator(lifecycle: TaskLifecycle, abortSignal: AbortSignal | undefined): void {
  const iterator = lifecycle.getIterator();
  if (iterator === null || lifecycle.isCancelled()) {
    return;
  }
  if (abortSignal !== undefined && abortSignal.aborted) {
    lifecycle.cancel(abortSignal.reason);
    return;
  }
  let stepOutcome: unknown;
  try {
    stepOutcome = iterator.next();
  } catch (error) {
    lifecycle.finishFailure(error);
    return;
  }
  if (isPromiseLike(stepOutcome)) {
    void awaitIteratorStep(lifecycle, abortSignal, stepOutcome);
    return;
  }
  if (!isIteratorResult(stepOutcome)) {
    lifecycle.finishFailure(new TypeError("Task iterator returned a non-object result"));
    return;
  }
  handleIteratorStep(lifecycle, abortSignal, stepOutcome);
}

function executeScheduledTaskTurn(
  lifecycle: TaskLifecycle,
  callback: () => unknown,
  abortSignal: AbortSignal | undefined,
): void {
  if (lifecycle.isCancelled()) {
    return;
  }
  if (abortSignal !== undefined && abortSignal.aborted) {
    lifecycle.cancel(abortSignal.reason);
    return;
  }
  if (lifecycle.getIterator() !== null) {
    stepTaskIterator(lifecycle, abortSignal);
    return;
  }
  let callbackOutput: unknown;
  try {
    callbackOutput = callback();
  } catch (error) {
    lifecycle.finishFailure(error);
    return;
  }
  if (isTaskIterator(callbackOutput)) {
    lifecycle.setIterator(callbackOutput);
    stepTaskIterator(lifecycle, abortSignal);
    return;
  }
  lifecycle.finishSuccess(callbackOutput);
}

function attachTaskSignalListeners(
  parsed: ParsedPostTaskOptions,
  onAbort: (reason: unknown) => void,
  onReprioritize: (nextPriority: TaskPriority) => void,
): () => void {
  const handleAbort = (): void => {
    onAbort(parsed.abortSignal === undefined ? undefined : parsed.abortSignal.reason);
  };
  const prioritySubscription = parsed.dynamicSignal?.onPriorityChange(
    (_previousPriority, nextPriority): void => {
      onReprioritize(nextPriority);
    },
  );
  parsed.abortSignal?.addEventListener("abort", handleAbort, { once: true });

  return (): void => {
    parsed.abortSignal?.removeEventListener("abort", handleAbort);
    prioritySubscription?.[Symbol.dispose]();
  };
}

function createTaskLifecycle<Result>(
  schedulerQueue: SchedulerQueue,
  parsed: ParsedPostTaskOptions,
  resolve: (value: Result | Readonly<PromiseLike<Result>>) => void,
  reject: (reason?: unknown) => void,
  cancelPendingDelay: () => void,
  onRunTurn: (lifecycle: TaskLifecycle) => void,
): TaskLifecycle {
  let isCancelled = false;
  let isQueued = false;
  let iterator: TaskIterator<unknown> | null = null;
  let priority = parsed.priority;

  const scheduledTask: ScheduledTask = {
    runTurn(): void {
      isQueued = false;
      onRunTurn(lifecycle);
    },
  };

  function reprioritize(nextPriority: TaskPriority): void {
    if (isCancelled || priority === nextPriority) {
      return;
    }
    if (isQueued) {
      schedulerQueue.remove(priority, scheduledTask);
      priority = nextPriority;
      schedulerQueue.enqueue(nextPriority, scheduledTask);
      return;
    }
    priority = nextPriority;
  }

  const cleanup = attachTaskSignalListeners(
    parsed,
    (reason) => {
      lifecycle.cancel(reason);
    },
    reprioritize,
  );

  function completeTask(settle: () => void): void {
    if (isCancelled) {
      return;
    }
    isCancelled = true;
    iterator = null;
    cleanup();
    settle();
  }

  const lifecycle: TaskLifecycle = {
    isCancelled: () => isCancelled,
    enqueue(): void {
      if (isCancelled || isQueued) {
        return;
      }
      isQueued = true;
      schedulerQueue.enqueue(priority, scheduledTask);
    },
    cancel(reason: unknown): void {
      if (isCancelled) {
        return;
      }
      isCancelled = true;
      cleanup();
      cancelPendingDelay();
      if (isQueued) {
        isQueued = false;
        schedulerQueue.remove(priority, scheduledTask);
      }
      invokeIteratorReturn(iterator);
      iterator = null;
      reject(reason);
    },
    finishSuccess(output: unknown): void {
      completeTask(() => {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TaskLifecycle is type-erased across generator/callback completion paths
        (resolve as (output: unknown) => void)(output);
      });
    },
    finishFailure(error: unknown): void {
      completeTask(() => {
        reject(error);
      });
    },
    setIterator(nextIterator: TaskIterator<unknown> | null): void {
      iterator = nextIterator;
    },
    getIterator: () => iterator,
  };

  return lifecycle;
}

function schedulePostTaskExecution<Result>(
  schedulerQueue: SchedulerQueue,
  scheduleDelay: (callback: () => void, delayMilliseconds: number) => () => void,
  callback: TaskCallback<Result>,
  parsed: ParsedPostTaskOptions,
): Promise<Result> {
  return new Promise<Result>((resolve, reject) => {
    let cancelDelay: (() => void) | null = null;
    const lifecycle = createTaskLifecycle(
      schedulerQueue,
      parsed,
      resolve,
      reject,
      (): void => {
        if (cancelDelay !== null) {
          const cancelActiveDelay = cancelDelay;
          cancelDelay = null;
          cancelActiveDelay();
        }
      },
      (activeLifecycle) => {
        executeScheduledTaskTurn(activeLifecycle, callback, parsed.abortSignal);
      },
    );

    if (parsed.delayMilliseconds > 0) {
      cancelDelay = scheduleDelay((): void => {
        cancelDelay = null;
        lifecycle.enqueue();
      }, parsed.delayMilliseconds);
      return;
    }
    lifecycle.enqueue();
  });
}

/**
 * Creates a prioritized cooperative task scheduler.
 *
 * Tasks are dequeued in priority order (`user-blocking`, `user-visible`,
 * `background`) and FIFO order within each priority tier. When a callback
 * returns a sync or async generator, each `.next()` step is scheduled as a
 * turn so higher-priority work, abort signals, and live priority changes take
 * effect between yields.
 *
 * @param options Optional turn and delay scheduling overrides.
 * @returns A new {@link TaskScheduler}.
 *
 * @example
 * ```ts
 * import { createTaskScheduler, TASK_PRIORITIES } from "ttunlov:async/scheduler";
 *
 * const scheduler = createTaskScheduler();
 * const result = await scheduler.postTask(() => "ready", {
 *   priority: TASK_PRIORITIES.background,
 * });
 * console.log(result);
 * ```
 */
export function createTaskScheduler(options?: TaskSchedulerOptions): TaskScheduler {
  const scheduleDelay = options?.scheduleDelay ?? defaultScheduleDelay;
  const schedulerQueue = createSchedulerQueue(options?.scheduleTurn ?? defaultScheduleTurn);

  return {
    postTask<Result>(
      callback: TaskCallback<Result>,
      taskOptions?: PostTaskOptions,
    ): Promise<Result> {
      if (typeof callback !== "function") {
        return Promise.reject(new TypeError("Task callback must be a function"));
      }
      let parsed: ParsedPostTaskOptions;
      try {
        parsed = parsePostTaskOptions(taskOptions);
      } catch (error) {
        const { promise, reject } = Promise.withResolvers<Result>();
        reject(error);
        return promise;
      }
      return schedulePostTaskExecution(schedulerQueue, scheduleDelay, callback, parsed);
    },
  };
}

const defaultScheduler: TaskScheduler = createTaskScheduler();

/**
 * Schedules a task on the shared default task scheduler.
 *
 * @example
 * ```ts
 * import { postTask, TASK_PRIORITIES } from "ttunlov:async/scheduler";
 *
 * const value = await postTask(() => 42, {
 *   priority: TASK_PRIORITIES.userVisible,
 * });
 * console.log(value);
 * ```
 */
export const postTask: TaskScheduler["postTask"] = (callback, taskOptions) =>
  defaultScheduler.postTask(callback, taskOptions);
