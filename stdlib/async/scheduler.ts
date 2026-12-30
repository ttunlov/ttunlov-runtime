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
  readonly signal?: AbortSignal | TaskSignalHandle;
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
  next(): IteratorResult<void, Result> | Promise<IteratorResult<void, Result>>;
  return?(value?: unknown): IteratorResult<void, Result> | Promise<IteratorResult<void, Result>>;
}

interface QueuedTask {
  readonly abortSignal: AbortSignal | undefined;
  readonly callback: () => unknown;
  readonly reject: (reason?: unknown) => void;
  readonly resolve: (output: unknown) => void;
  cancelDelay: (() => void) | null;
  cleanup: () => void;
  isCancelled: boolean;
  isQueued: boolean;
  iterator: TaskIterator<unknown> | null;
  priority: TaskPriority;
}

interface ParsedPostTaskOptions {
  readonly abortSignal: AbortSignal | undefined;
  readonly delayMilliseconds: number;
  readonly dynamicSignal: TaskSignalHandle | null;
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
  candidate: AbortSignal | TaskSignalHandle,
): candidate is TaskSignalHandle {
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
  const candidateRecord = candidate as Record<string, unknown>;
  if (typeof candidateRecord["next"] !== "function") {
    return false;
  }
  return Symbol.iterator in candidateRecord || Symbol.asyncIterator in candidateRecord;
}

function isPromiseLike(candidate: unknown): candidate is PromiseLike<unknown> {
  return (
    (typeof candidate === "object" || typeof candidate === "function") &&
    candidate !== null &&
    typeof (candidate as Record<string, unknown>)["then"] === "function"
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
    delayMilliseconds = Number(resolvedOptions.delayMilliseconds);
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
    onPriorityChange: listeners.add,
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

interface SchedulerState {
  isTurnScheduled: boolean;
  readonly priorityQueues: Record<TaskPriority, QueuedTask[]>;
  readonly scheduleDelay: (callback: () => void, delayMilliseconds: number) => () => void;
  readonly scheduleTurn: (callback: () => void) => void;
}

function hasQueuedTasks(state: SchedulerState): boolean {
  return (
    state.priorityQueues["user-blocking"].length > 0 ||
    state.priorityQueues["user-visible"].length > 0 ||
    state.priorityQueues.background.length > 0
  );
}

function dequeueHighestPriorityTask(state: SchedulerState): QueuedTask | undefined {
  for (let priorityIndex = 0; priorityIndex < PRIORITY_ORDER.length; priorityIndex += 1) {
    const priority = PRIORITY_ORDER[priorityIndex];
    if (priority === undefined) {
      continue;
    }
    const queue = state.priorityQueues[priority];
    if (queue.length > 0) {
      return queue.shift();
    }
  }
  return undefined;
}

function removeTaskFromQueue(state: SchedulerState, task: QueuedTask): void {
  const queue = state.priorityQueues[task.priority];
  const taskIndex = queue.indexOf(task);
  if (taskIndex !== -1) {
    queue.splice(taskIndex, 1);
  }
}

function ensureFlushScheduled(state: SchedulerState): void {
  if (state.isTurnScheduled || !hasQueuedTasks(state)) {
    return;
  }
  state.isTurnScheduled = true;
  state.scheduleTurn(function flushNextTask(): void {
    state.isTurnScheduled = false;
    const nextTask = dequeueHighestPriorityTask(state);
    if (nextTask !== undefined) {
      nextTask.isQueued = false;
      runTaskTurn(state, nextTask);
    }
    if (hasQueuedTasks(state)) {
      ensureFlushScheduled(state);
    }
  });
}

function enqueueTask(state: SchedulerState, task: QueuedTask): void {
  if (task.isCancelled || task.isQueued) {
    return;
  }
  task.isQueued = true;
  state.priorityQueues[task.priority].push(task);
  ensureFlushScheduled(state);
}

function cancelTask(state: SchedulerState, task: QueuedTask, reason: unknown): void {
  if (task.isCancelled) {
    return;
  }
  task.isCancelled = true;
  task.cleanup();
  if (task.cancelDelay !== null) {
    const cancelActiveDelay = task.cancelDelay;
    task.cancelDelay = null;
    cancelActiveDelay();
  }
  if (task.isQueued) {
    task.isQueued = false;
    removeTaskFromQueue(state, task);
  }
  invokeIteratorReturn(task.iterator);
  task.iterator = null;
  task.reject(reason);
}

function reprioritizeTask(
  state: SchedulerState,
  task: QueuedTask,
  nextPriority: TaskPriority,
): void {
  if (task.isCancelled || task.priority === nextPriority) {
    return;
  }
  if (task.isQueued) {
    removeTaskFromQueue(state, task);
    task.priority = nextPriority;
    state.priorityQueues[nextPriority].push(task);
    ensureFlushScheduled(state);
    return;
  }
  task.priority = nextPriority;
}

function finishTaskSuccess(task: QueuedTask, output: unknown): void {
  if (task.isCancelled) {
    return;
  }
  task.isCancelled = true;
  task.iterator = null;
  task.cleanup();
  task.resolve(output);
}

function finishTaskFailure(task: QueuedTask, error: unknown): void {
  if (task.isCancelled) {
    return;
  }
  task.isCancelled = true;
  task.iterator = null;
  task.cleanup();
  task.reject(error);
}

function handleIteratorStep(
  state: SchedulerState,
  task: QueuedTask,
  step: IteratorResult<void, unknown>,
): void {
  if (task.isCancelled) {
    return;
  }
  if (task.abortSignal !== undefined && task.abortSignal.aborted) {
    cancelTask(state, task, task.abortSignal.reason);
    return;
  }
  if (step.done) {
    finishTaskSuccess(task, step.value);
    return;
  }
  enqueueTask(state, task);
}

async function awaitIteratorStep(
  state: SchedulerState,
  task: QueuedTask,
  stepOutcome: PromiseLike<unknown>,
): Promise<void> {
  try {
    const resolvedStep = await stepOutcome;
    handleIteratorStep(state, task, resolvedStep as IteratorResult<void, unknown>);
  } catch (error: unknown) {
    finishTaskFailure(task, error);
  }
}

function stepTaskIterator(state: SchedulerState, task: QueuedTask): void {
  const iterator = task.iterator;
  if (iterator === null || task.isCancelled) {
    return;
  }
  if (task.abortSignal !== undefined && task.abortSignal.aborted) {
    cancelTask(state, task, task.abortSignal.reason);
    return;
  }
  let stepOutcome: unknown;
  try {
    stepOutcome = iterator.next();
  } catch (error) {
    finishTaskFailure(task, error);
    return;
  }
  if (isPromiseLike(stepOutcome)) {
    void awaitIteratorStep(state, task, stepOutcome);
    return;
  }
  handleIteratorStep(state, task, stepOutcome as IteratorResult<void, unknown>);
}

function runTaskTurn(state: SchedulerState, task: QueuedTask): void {
  if (task.isCancelled) {
    return;
  }
  if (task.abortSignal !== undefined && task.abortSignal.aborted) {
    cancelTask(state, task, task.abortSignal.reason);
    return;
  }
  if (task.iterator !== null) {
    stepTaskIterator(state, task);
    return;
  }

  let callbackOutput: unknown;
  try {
    callbackOutput = task.callback();
  } catch (error) {
    finishTaskFailure(task, error);
    return;
  }
  if (isTaskIterator(callbackOutput)) {
    task.iterator = callbackOutput;
    stepTaskIterator(state, task);
    return;
  }
  finishTaskSuccess(task, callbackOutput);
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
  const state: SchedulerState = {
    isTurnScheduled: false,
    priorityQueues: {
      "user-blocking": [],
      "user-visible": [],
      background: [],
    },
    scheduleDelay: options?.scheduleDelay ?? defaultScheduleDelay,
    scheduleTurn: options?.scheduleTurn ?? defaultScheduleTurn,
  };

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
        return Promise.reject(error);
      }

      return new Promise<Result>((resolve, reject) => {
        const task: QueuedTask = {
          abortSignal: parsed.abortSignal,
          callback,
          cancelDelay: null,
          cleanup: (): void => {},
          isCancelled: false,
          isQueued: false,
          iterator: null,
          priority: parsed.priority,
          reject,
          resolve: resolve as (output: unknown) => void,
        };

        const handleAbort = (): void => {
          cancelTask(
            state,
            task,
            parsed.abortSignal === undefined ? undefined : parsed.abortSignal.reason,
          );
        };
        const prioritySubscription = parsed.dynamicSignal?.onPriorityChange(
          (_previousPriority, nextPriority): void => {
            reprioritizeTask(state, task, nextPriority);
          },
        );

        task.cleanup = (): void => {
          parsed.abortSignal?.removeEventListener("abort", handleAbort);
          prioritySubscription?.[Symbol.dispose]();
        };
        parsed.abortSignal?.addEventListener("abort", handleAbort, { once: true });

        if (parsed.delayMilliseconds > 0) {
          task.cancelDelay = state.scheduleDelay((): void => {
            task.cancelDelay = null;
            enqueueTask(state, task);
          }, parsed.delayMilliseconds);
          return;
        }
        enqueueTask(state, task);
      });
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
export const postTask: TaskScheduler["postTask"] = defaultScheduler.postTask;
