/**
 * Prioritized task scheduling (`scheduler`, `TaskController`), idle callbacks (`requestIdleCallback`), and animation frames (`requestAnimationFrame`).
 *
 * @module globalThis/scheduling
 * @category Globals
 */

/**
 * Execution priority levels ordered from highest (`"user-blocking"`) to lowest (`"background"`).
 *
 * @example
 * ```ts
 * const priority: TaskPriority = "user-visible";
 * await scheduler.postTask(
 *   () => {
 *     console.log(`Ran with ${priority} priority`);
 *   },
 *   { priority },
 * );
 * ```
 */
type TaskPriority = "background" | "user-blocking" | "user-visible";

/**
 * Options passed to `new TaskController()`.
 *
 * @example
 * ```ts
 * const init: TaskControllerInit = { priority: "background" };
 * const controller = new TaskController(init);
 * console.log(controller.signal.priority);
 * ```
 */
interface TaskControllerInit {
  /** Initial priority for the controller's `TaskSignal` (defaults to `"user-visible"`). */
  readonly priority?: TaskPriority;
}

/**
 * Init dictionary for `new TaskPriorityChangeEvent()`.
 *
 * @example
 * ```ts
 * const eventInit: TaskPriorityChangeEventInit = {
 *   previousPriority: "user-visible",
 * };
 * const ev = new TaskPriorityChangeEvent("prioritychange", eventInit);
 * console.log(ev.previousPriority);
 * ```
 */
interface TaskPriorityChangeEventInit extends EventInit {
  /** Priority prior to the change. */
  readonly previousPriority: TaskPriority;
}

/**
 * Options passed to `scheduler.postTask()`.
 *
 * @example
 * ```ts
 * const options: SchedulerPostTaskOptions = {
 *   priority: "user-blocking",
 *   delay: 10,
 * };
 *
 * const result = await scheduler.postTask(() => 42, options);
 * console.log(result);
 * ```
 */
interface SchedulerPostTaskOptions {
  /** Minimum delay in milliseconds before the task is queued (defaults to `0`). */
  readonly delay?: number;
  /**
   * Explicit task priority. When omitted, inherits `signal.priority` if `signal` is a
   * `TaskSignal`, otherwise `"user-visible"`.
   */
  readonly priority?: TaskPriority;
  /** An `AbortSignal` or `TaskSignal` used to cancel the task or inherit dynamic priority. */
  readonly signal?: AbortSignal;
}

/**
 * Options passed to `TaskSignal.any()`.
 */
interface TaskSignalAnyInit {
  /**
   * Fixed `TaskPriority` or source `TaskSignal` whose priority (and priority changes)
   * the composite signal follows.
   */
  readonly priority?: TaskPriority | TaskSignal;
}

/**
 * Event dispatched on a `TaskSignal` when `TaskController.setPriority()` updates its priority.
 *
 * @example
 * ```ts
 * const event = new TaskPriorityChangeEvent("prioritychange", {
 *   previousPriority: "background",
 * });
 * console.log(event.type, event.previousPriority);
 * ```
 */
declare class TaskPriorityChangeEvent extends Event {
  /** The priority held by the `TaskSignal` immediately before the change. */
  readonly previousPriority: TaskPriority;

  /**
   * Creates a new `TaskPriorityChangeEvent`.
   *
   * @param type Event type name (typically `"prioritychange"`).
   * @param eventInitDict Init dictionary that must include `previousPriority`.
   */
  constructor(type: string, eventInitDict: TaskPriorityChangeEventInit);
}

/**
 * An `AbortSignal` subclass that exposes the current `TaskPriority` and fires
 * `"prioritychange"` events when controlled by a `TaskController`.
 *
 * @example
 * ```ts
 * const controller = new TaskController({ priority: "user-visible" });
 * const signal: TaskSignal = controller.signal;
 * console.log(`Initial priority: ${signal.priority}, aborted: ${signal.aborted}`);
 * ```
 */
declare class TaskSignal extends AbortSignal {
  /** Event handler invoked when the signal's priority changes. */
  onprioritychange: ((this: TaskSignal, event: TaskPriorityChangeEvent) => unknown) | null;
  /** Current priority level of the signal (`"user-blocking"`, `"user-visible"`, or `"background"`). */
  readonly priority: TaskPriority;

  /**
   * Creates a composite `TaskSignal` that aborts when any signal in `signals` aborts
   * and uses the priority specified in `init`.
   *
   * @param signals Iterable of `AbortSignal` instances to combine.
   * @param init Optional priority configuration for the resulting `TaskSignal`.
   * @returns A new composite `TaskSignal`.
   */
  static any(signals: Iterable<AbortSignal>, init?: TaskSignalAnyInit): TaskSignal;
}

/**
 * Extends `AbortController` to allow both cancelling a scheduled task and changing its
 * priority dynamically before it executes.
 */
declare class TaskController extends AbortController {
  /** The `TaskSignal` associated with this controller. */
  override readonly signal: TaskSignal;

  /**
   * Creates a new `TaskController`.
   *
   * @param init Optional `TaskControllerInit` specifying the initial `priority` (defaults to `"user-visible"`).
   */
  constructor(init?: TaskControllerInit);

  /**
   * Updates `this.signal.priority` to `priority`, reprioritizes any queued tasks bound to
   * this signal, and dispatches a `"prioritychange"` `TaskPriorityChangeEvent` on `this.signal`.
   *
   * @param priority New `TaskPriority` value.
   * @throws `DOMException` When a priority change is already in progress on this controller (`"NotAllowedError"`).
   * @example
   * ```ts
   * const controller = new TaskController({ priority: "background" });
   *
   * controller.signal.addEventListener("prioritychange", (event: Event) => {
   *   const changeEvent = event as TaskPriorityChangeEvent;
   *   console.log(
   *     `Priority changed from ${changeEvent.previousPriority} to ${controller.signal.priority}`,
   *   );
   * });
   *
   * const task = scheduler.postTask(() => "completed", { signal: controller.signal });
   * controller.setPriority("user-blocking");
   * console.log(await task);
   * ```
   */
  setPriority(priority: TaskPriority): void;
}

/**
 * Manages prioritized task execution and cooperative event-loop yielding.
 *
 * @example
 * ```ts
 * async function processBatch(items: readonly string[]): Promise<void> {
 *   for (let i = 0; i < items.length; i += 1) {
 *     const item = items[i];
 *     if (item !== undefined) {
 *       await scheduler.postTask(() => item.toUpperCase(), { priority: "background" });
 *     }
 *     if (i % 50 === 0) {
 *       await scheduler.yield();
 *     }
 *   }
 * }
 *
 * await processBatch(["alpha", "beta", "gamma"]);
 * console.log("Batch complete");
 * ```
 */
interface Scheduler {
  /**
   * Schedules `callback` to run according to `options.priority` (or `options.signal.priority`
   * when `signal` is a `TaskSignal`) after an optional `delay` in milliseconds.
   *
   * @param callback Function to execute when the task runs.
   * @param options Optional `SchedulerPostTaskOptions` (`priority`, `signal`, `delay`).
   * @returns Promise resolving to `callback`'s return value.
   * @throws `TypeError` When `options.delay` is negative.
   * @throws `unknown` When `callback` throws or rejects, or `options.signal` aborts before `callback` runs (rejects with `signal.reason`).
   */
  postTask<T>(callback: () => PromiseLike<T> | T, options?: SchedulerPostTaskOptions): Promise<T>;
  /**
   * Yields control back to the event loop so higher-priority work (such as input or UI frame updates)
   * can run before resuming the current async function.
   *
   * @returns Promise resolving in a subsequent task turn.
   */
  yield(): Promise<void>;
}

/**
 * Global `Scheduler` singleton exposed on `globalThis`.
 *
 * @example
 * ```ts
 * const value = await scheduler.postTask(() => "ready", { priority: "user-blocking" });
 * console.log(value);
 * ```
 */
declare const scheduler: Scheduler;

/**
 * Reports remaining idle budget and timeout state to `requestIdleCallback()` handlers.
 */
interface IdleDeadline {
  /**
   * `true` if the callback was invoked because `options.timeout` expired before an idle period
   * became available, otherwise `false`.
   */
  readonly didTimeout: boolean;
  /**
   * Returns an estimate of how many milliseconds remain in the current idle period (clamped to `0`
   * when the budget is exhausted or `didTimeout` is `true`).
   *
   * @returns Remaining time in milliseconds (`>= 0`).
   */
  timeRemaining(): number;
}

/**
 * Options for `requestIdleCallback()`.
 */
interface IdleRequestOptions {
  /**
   * Maximum time in milliseconds before the runtime forces `callback` to run even if no idle
   * period has occurred.
   */
  readonly timeout?: number;
}

/**
 * Function invoked when an idle period begins or when `options.timeout` elapses.
 */
type IdleRequestCallback = (deadline: IdleDeadline) => void;

/**
 * Cancels a pending callback previously scheduled with `requestIdleCallback()`. Calling
 * `cancelIdleCallback()` with an invalid, already-executed, or already-cancelled handle is a
 * safe no-op.
 *
 * @param handle Handle returned by `requestIdleCallback()`.
 * @returns `void`.
 * @example
 * ```ts
 * const handle = requestIdleCallback((deadline: IdleDeadline) => {
 *   console.log(`Idle callback ran (remaining=${deadline.timeRemaining().toFixed(2)}ms)`);
 * });
 *
 * // Cancel before the idle turn executes
 * cancelIdleCallback(handle);
 * ```
 */
declare function cancelIdleCallback(handle: number): void;

/**
 * Queues `callback` to run when the runtime is idle, or once `options.timeout` milliseconds
 * have elapsed.
 *
 * @param callback Function to invoke with an `IdleDeadline`.
 * @param options Optional `{ timeout }` deadline in milliseconds.
 * @returns Positive integer handle that can be passed to `cancelIdleCallback()`.
 * @throws `TypeError` When `callback` is not a function.
 * @example
 * ```ts
 * const pendingItems = ["alpha", "beta", "gamma", "delta", "epsilon"];
 *
 * function processBatch(deadline: IdleDeadline): void {
 *   while ((deadline.timeRemaining() > 1 || deadline.didTimeout) && pendingItems.length > 0) {
 *     const next = pendingItems.shift();
 *     if (next !== undefined) {
 *       console.log(`Processed item: ${next} (didTimeout=${deadline.didTimeout})`);
 *     }
 *   }
 *
 *   if (pendingItems.length > 0) {
 *     requestIdleCallback(processBatch, { timeout: 250 });
 *   } else {
 *     console.log("All background items processed.");
 *   }
 * }
 *
 * requestIdleCallback(processBatch, { timeout: 250 });
 * ```
 */
declare function requestIdleCallback(
  callback: IdleRequestCallback,
  options?: IdleRequestOptions,
): number;

/**
 * Invoked by `requestAnimationFrame()` with a monotonic timestamp in milliseconds.
 */
type FrameRequestCallback = (time: number) => void;

/**
 * Cancels a callback scheduled with `requestAnimationFrame()`.
 *
 * @param handle Handle returned by `requestAnimationFrame()`. Unknown or completed handles are no-ops.
 * @returns `void`.
 * @example
 * ```ts
 * const frameId = requestAnimationFrame((timestamp: number) => {
 *   console.log(`Frame at ${timestamp.toFixed(2)}ms`);
 * });
 *
 * cancelAnimationFrame(frameId);
 * ```
 */
declare function cancelAnimationFrame(handle: number): void;

/**
 * Schedules a callback for the next animation frame. Syncs with display VSync when a `Window`
 * is visible, and falls back to a 60 Hz monotonic timer when minimized or headless.
 *
 * @param callback Receives a high-resolution `DOMHighResTimeStamp` (`number`, ms).
 * @returns Non-zero handle for `cancelAnimationFrame()`.
 * @example
 * ```ts
 * const { promise: finished, resolve } = Promise.withResolvers<void>();
 * let frameCount = 0;
 *
 * function tick(now: number): void {
 *   frameCount += 1;
 *   if (frameCount < 3) {
 *     console.log(`Frame ${frameCount} at ${now.toFixed(2)}ms`);
 *     requestAnimationFrame(tick);
 *   } else {
 *     console.log(`Completed ${frameCount} frames`);
 *     resolve();
 *   }
 * }
 *
 * requestAnimationFrame(tick);
 * await finished;
 * ```
 */
declare function requestAnimationFrame(callback: FrameRequestCallback): number;
