/**
 * `ttunlov:async/queue`: Split producer/consumer asynchronous FIFO queue with
 * bounded backpressure, configurable overflow policies, `AbortSignal` support,
 * and `Disposable` lifecycle management.
 *
 * @module
 */
import type { AbortOptions, AbortScope } from "ttunlov:async/abort";
import type { Disposable } from "ttunlov:shared/types";
import { removeItem, validateOptionalPositiveInteger } from "ttunlov:async/_internal";
import { createAbortScope, getAbortReason } from "ttunlov:async/abort";

const DONE_RESULT: IteratorReturnResult<void> = { done: true, value: undefined };

/**
 * Overflow policies controlling behavior when a bounded queue reaches `capacity`.
 *
 * @example
 * ```ts
 * import { QUEUE_OVERFLOW } from "ttunlov:async/queue";
 *
 * console.log(QUEUE_OVERFLOW.block, QUEUE_OVERFLOW.dropOldest);
 * ```
 */
export const QUEUE_OVERFLOW = {
  block: "block",
  dropOldest: "drop-oldest",
  dropNewest: "drop-newest",
  throw: "throw",
} as const;

/**
 * Union of supported bounded-queue overflow policy values.
 *
 * @example
 * ```ts
 * import { QUEUE_OVERFLOW, type QueueOverflowPolicy } from "ttunlov:async/queue";
 *
 * const policy: QueueOverflowPolicy = QUEUE_OVERFLOW.dropNewest;
 * console.log(policy);
 * ```
 */
export type QueueOverflowPolicy = (typeof QUEUE_OVERFLOW)[keyof typeof QUEUE_OVERFLOW];

/**
 * Error raised when pushing to a closed or failed queue, or when a receiver closes
 * while a bounded `sender.push()` call is awaiting space.
 *
 * @example
 * ```ts
 * import { QueueClosedError } from "ttunlov:async/queue";
 *
 * const error = new QueueClosedError();
 * console.log(error.name);
 * ```
 */
export class QueueClosedError extends Error {
  public constructor(message = "AsyncQueue is closed", options?: ErrorOptions) {
    super(message, options);
    this.name = "QueueClosedError";
  }
}

/**
 * Error raised by `sender.push()` when a bounded queue is full and `overflow` is
 * configured as `QUEUE_OVERFLOW.throw`.
 *
 * @example
 * ```ts
 * import { QueueFullError } from "ttunlov:async/queue";
 *
 * const error = new QueueFullError();
 * console.log(error.name);
 * ```
 */
export class QueueFullError extends Error {
  public constructor(message = "AsyncQueue capacity exceeded", options?: ErrorOptions) {
    super(message, options);
    this.name = "QueueFullError";
  }
}

/**
 * Configuration options for `createAsyncQueue()`.
 *
 * @example
 * ```ts
 * import { QUEUE_OVERFLOW, type AsyncQueueOptions } from "ttunlov:async/queue";
 *
 * const options: AsyncQueueOptions = {
 *   capacity: 16,
 *   overflow: QUEUE_OVERFLOW.block,
 * };
 * ```
 */
export interface AsyncQueueOptions {
  /** Maximum buffered items before `overflow` applies, or unbounded when omitted. */
  readonly capacity?: number | undefined;
  /**
   * Behavior when buffered size equals `capacity`.
   *
   * @default `QUEUE_OVERFLOW.block`
   */
  readonly overflow?: QueueOverflowPolicy | undefined;
  /** Optional `AbortSignal` failing the queue with its abort reason when aborted. */
  readonly signal?: AbortSignal | undefined;
}

/**
 * Per-operation cancellation options for `sender.push()` and `receiver.pull()`.
 *
 * @example
 * ```ts
 * import type { AsyncQueueOperationOptions } from "ttunlov:async/queue";
 *
 * const controller = new AbortController();
 * const options: AsyncQueueOperationOptions = { signal: controller.signal };
 * ```
 */
export type AsyncQueueOperationOptions = AbortOptions;

/**
 * Producer half of an async queue. Disposing the sender closes the queue
 * cleanly so all already-buffered items remain consumable by the receiver.
 *
 * @example
 * ```ts
 * import { createAsyncQueue } from "ttunlov:async/queue";
 *
 * const [sender, receiver] = createAsyncQueue<string>({ capacity: 2 });
 * using _sender = sender;
 * await sender.push("hello");
 * console.log(await receiver.pull());
 * ```
 */
export interface AsyncQueueSender<ValueType> extends Disposable {
  /** `true` once either end has closed, failed, or been disposed. */
  readonly closed: boolean;
  /**
   * Enqueues `value` according to the configured `overflow` policy.
   *
   * @param value Value to enqueue.
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving once the value is accepted or dropped.
   * @throws `QueueClosedError` when the queue is closed or fails while waiting.
   * @throws `QueueFullError` when the queue is full and `overflow` is `QUEUE_OVERFLOW.throw`.
   */
  push(value: ValueType, options?: AsyncQueueOperationOptions | undefined): Promise<void>;
  /**
   * Synchronously enqueues `value` without waiting.
   *
   * @param value Value to enqueue.
   * @returns `true` if the value was accepted.
   */
  tryPush(value: ValueType): boolean;
  /**
   * Closes the queue with an error delivered to consumers and blocked senders.
   *
   * @param reason Error reason delivered to pending and future operations.
   */
  fail(reason: unknown): void;
}

/**
 * Consumer half of an async queue implementing `AsyncIterable` and `Disposable`.
 *
 * @example
 * ```ts
 * import { createAsyncQueue } from "ttunlov:async/queue";
 *
 * const [sender, receiver] = createAsyncQueue<number>();
 * using _receiver = receiver;
 * sender.tryPush(1);
 * console.log(await receiver.pull());
 * ```
 */
export interface AsyncQueueReceiver<ValueType> extends AsyncIterable<ValueType>, Disposable {
  /** Number of items currently buffered. */
  readonly size: number;
  /** Configured maximum capacity, or `Number.POSITIVE_INFINITY` when unbounded. */
  readonly capacity: number;
  /** `true` once cleanly closed and drained, failed, or disposed. */
  readonly closed: boolean;
  /**
   * Pulls the next item, or resolves to `{ done: true, value: undefined }` once drained.
   *
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving to the next iterator result.
   */
  pull(options?: AsyncQueueOperationOptions | undefined): Promise<IteratorResult<ValueType, void>>;
}

interface PushWaiter<ValueType> {
  readonly value: ValueType;
  resolve(): void;
  reject(reason: unknown): void;
}

interface AsyncQueueState<ValueType> {
  readonly capacity: number;
  readonly overflow: QueueOverflowPolicy;
  readonly abortScope: AbortScope;
  readonly items: (ValueType | undefined)[];
  readonly pullWaiters: PromiseWithResolvers<IteratorResult<ValueType, void>>[];
  readonly pushWaiters: PushWaiter<ValueType>[];
  head: number;
  isSenderClosed: boolean;
  isReceiverClosed: boolean;
  hasFailure: boolean;
  failureReason: unknown;
}

function getQueueSize<ValueType>(state: AsyncQueueState<ValueType>): number {
  return state.items.length - state.head;
}

function validateQueueOptions(options: AsyncQueueOptions | undefined): {
  readonly capacity: number;
  readonly overflow: QueueOverflowPolicy;
} {
  const capacity = validateOptionalPositiveInteger("AsyncQueue capacity", options?.capacity);
  const overflow = options?.overflow ?? QUEUE_OVERFLOW.block;
  if (
    overflow !== QUEUE_OVERFLOW.block &&
    overflow !== QUEUE_OVERFLOW.dropOldest &&
    overflow !== QUEUE_OVERFLOW.dropNewest &&
    overflow !== QUEUE_OVERFLOW.throw
  ) {
    throw new RangeError(`Unsupported AsyncQueue overflow policy: ${String(overflow)}`);
  }

  return { capacity, overflow };
}

function dequeueBufferedItem<ValueType>(state: AsyncQueueState<ValueType>): ValueType {
  const value = state.items[state.head] as ValueType;
  state.items[state.head] = undefined;
  state.head += 1;

  if (getQueueSize(state) === 0) {
    state.items.length = 0;
    state.head = 0;
  } else if (state.head >= 64 && state.head * 2 >= state.items.length) {
    state.items.splice(0, state.head);
    state.head = 0;
  }
  return value;
}

function clearBufferedItems<ValueType>(state: AsyncQueueState<ValueType>): void {
  state.items.length = 0;
  state.head = 0;
}

function deliverToPullWaiter<ValueType>(
  state: AsyncQueueState<ValueType>,
  value: ValueType,
): boolean {
  const waiter = state.pullWaiters.shift();
  if (waiter === undefined) {
    return false;
  }
  waiter.resolve({ done: false, value });
  return true;
}

function admitBlockedPushWaiters<ValueType>(state: AsyncQueueState<ValueType>): void {
  while (state.pushWaiters.length > 0) {
    const nextWaiter = state.pushWaiters[0];
    if (nextWaiter === undefined || !tryPushItem(state, nextWaiter.value)) {
      break;
    }
    state.pushWaiters.shift();
    nextWaiter.resolve();
  }
}

function rejectAllPushWaiters<ValueType>(state: AsyncQueueState<ValueType>, message: string): void {
  const waiters = state.pushWaiters.splice(0);
  for (const waiter of waiters) {
    waiter.reject(new QueueClosedError(message));
  }
}

function resolveAllPullWaitersDone<ValueType>(state: AsyncQueueState<ValueType>): void {
  const waiters = state.pullWaiters.splice(0);
  for (const waiter of waiters) {
    waiter.resolve(DONE_RESULT);
  }
}

function rejectAllPullWaiters<ValueType>(state: AsyncQueueState<ValueType>, reason: unknown): void {
  const waiters = state.pullWaiters.splice(0);
  for (const waiter of waiters) {
    waiter.reject(reason);
  }
}

function tryPushItem<ValueType>(state: AsyncQueueState<ValueType>, value: ValueType): boolean {
  if (state.isSenderClosed || state.isReceiverClosed || state.hasFailure) {
    return false;
  }
  if (deliverToPullWaiter(state, value)) {
    return true;
  }
  if (getQueueSize(state) < state.capacity) {
    state.items.push(value);
    return true;
  }
  if (state.overflow === QUEUE_OVERFLOW.dropOldest) {
    dequeueBufferedItem(state);
    state.items.push(value);
    return true;
  }
  return false;
}

async function pushItem<ValueType>(
  state: AsyncQueueState<ValueType>,
  value: ValueType,
  options: AsyncQueueOperationOptions | undefined,
): Promise<void> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw getAbortReason(signal);
  }

  if (state.isSenderClosed || state.isReceiverClosed || state.hasFailure) {
    throw new QueueClosedError();
  }
  if (tryPushItem(state, value)) {
    return;
  }
  if (state.overflow === QUEUE_OVERFLOW.dropNewest) {
    return;
  }
  if (state.overflow === QUEUE_OVERFLOW.throw) {
    throw new QueueFullError();
  }

  const deferred = Promise.withResolvers<void>();
  const waiter: PushWaiter<ValueType> = {
    value,
    resolve: deferred.resolve,
    reject: deferred.reject,
  };
  state.pushWaiters.push(waiter);

  if (signal === undefined) {
    await deferred.promise;
    return;
  }

  using pushScope = createAbortScope({ signal });
  await pushScope.race(deferred.promise, {
    onAbort() {
      removeItem(state.pushWaiters, waiter);
    },
  });
}

async function pullItem<ValueType>(
  state: AsyncQueueState<ValueType>,
  options: AsyncQueueOperationOptions | undefined,
): Promise<IteratorResult<ValueType, void>> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw getAbortReason(signal);
  }

  if (state.hasFailure) {
    throw state.failureReason;
  }
  if (state.isReceiverClosed) {
    return DONE_RESULT;
  }
  if (getQueueSize(state) > 0) {
    const value = dequeueBufferedItem(state);
    admitBlockedPushWaiters(state);
    if (getQueueSize(state) === 0 && state.isSenderClosed) {
      state.abortScope[Symbol.dispose]();
    }
    return { done: false, value };
  }
  if (state.isSenderClosed) {
    state.abortScope[Symbol.dispose]();
    return DONE_RESULT;
  }

  const deferred = Promise.withResolvers<IteratorResult<ValueType, void>>();
  state.pullWaiters.push(deferred);

  if (signal === undefined) {
    return await deferred.promise;
  }

  using pullScope = createAbortScope({ signal });
  return await pullScope.race(deferred.promise, {
    onAbort() {
      removeItem(state.pullWaiters, deferred);
    },
  });
}

function closeQueueSender<ValueType>(state: AsyncQueueState<ValueType>): void {
  if (state.isSenderClosed) {
    return;
  }
  state.isSenderClosed = true;
  rejectAllPushWaiters(state, "AsyncQueue sender is closed");
  if (getQueueSize(state) === 0) {
    state.abortScope[Symbol.dispose]();
    resolveAllPullWaitersDone(state);
  }
}

function failQueue<ValueType>(state: AsyncQueueState<ValueType>, reason: unknown): void {
  if (state.isSenderClosed || state.isReceiverClosed || state.hasFailure) {
    return;
  }
  state.isSenderClosed = true;
  state.hasFailure = true;
  state.failureReason = reason;
  clearBufferedItems(state);
  state.abortScope[Symbol.dispose]();
  rejectAllPushWaiters(state, "AsyncQueue failed");
  rejectAllPullWaiters(state, reason);
}

function closeQueueReceiver<ValueType>(state: AsyncQueueState<ValueType>): void {
  if (state.isReceiverClosed) {
    return;
  }
  state.isReceiverClosed = true;
  clearBufferedItems(state);
  state.abortScope[Symbol.dispose]();
  rejectAllPushWaiters(state, "AsyncQueue receiver is closed");
  resolveAllPullWaitersDone(state);
}

/**
 * Creates a paired `[sender, receiver]` asynchronous FIFO queue with optional
 * bounded capacity, configurable overflow policy, and `Disposable` teardown.
 *
 * @param options Optional capacity, overflow policy, and lifecycle `AbortSignal`.
 * @returns Tuple `[sender, receiver]` separating producer and consumer capabilities.
 * @throws `RangeError` when `capacity` is not a positive integer or `overflow` is unsupported.
 *
 * @example
 * ```ts
 * import { createAsyncQueue } from "ttunlov:async/queue";
 *
 * const [sender, receiver] = createAsyncQueue<string>({ capacity: 4 });
 * await sender.push("first");
 * await sender.push("second");
 * sender[Symbol.dispose]();
 *
 * for await (const item of receiver) {
 *   console.log(item);
 * }
 * ```
 */
export function createAsyncQueue<ValueType>(
  options?: AsyncQueueOptions | undefined,
): readonly [AsyncQueueSender<ValueType>, AsyncQueueReceiver<ValueType>] {
  const { capacity, overflow } = validateQueueOptions(options);
  const abortScope = createAbortScope({ signal: options?.signal });

  const state: AsyncQueueState<ValueType> = {
    capacity,
    overflow,
    abortScope,
    items: [],
    pullWaiters: [],
    pushWaiters: [],
    head: 0,
    isSenderClosed: false,
    isReceiverClosed: false,
    hasFailure: false,
    failureReason: undefined,
  };

  abortScope.onAbort((reason) => {
    failQueue(state, reason);
  });

  const sender: AsyncQueueSender<ValueType> = {
    get closed(): boolean {
      return state.isSenderClosed || state.isReceiverClosed || state.hasFailure;
    },
    get disposed(): boolean {
      return state.isSenderClosed;
    },
    push(value: ValueType, pushOptions?: AsyncQueueOperationOptions | undefined): Promise<void> {
      return pushItem(state, value, pushOptions);
    },
    tryPush(value: ValueType): boolean {
      return tryPushItem(state, value);
    },
    fail(reason: unknown): void {
      failQueue(state, reason);
    },
    [Symbol.dispose](): void {
      closeQueueSender(state);
    },
  };

  const receiver: AsyncQueueReceiver<ValueType> = {
    get size(): number {
      return getQueueSize(state);
    },
    get capacity(): number {
      return state.capacity;
    },
    get closed(): boolean {
      return (
        state.isReceiverClosed ||
        state.hasFailure ||
        (state.isSenderClosed && getQueueSize(state) === 0)
      );
    },
    get disposed(): boolean {
      return state.isReceiverClosed;
    },
    pull(
      pullOptions?: AsyncQueueOperationOptions | undefined,
    ): Promise<IteratorResult<ValueType, void>> {
      return pullItem(state, pullOptions);
    },
    [Symbol.asyncIterator](): AsyncIterator<ValueType, void, void> {
      return {
        next(): Promise<IteratorResult<ValueType, void>> {
          return pullItem(state, undefined);
        },
        return(): Promise<IteratorResult<ValueType, void>> {
          closeQueueReceiver(state);
          return Promise.resolve(DONE_RESULT);
        },
      };
    },
    [Symbol.dispose](): void {
      closeQueueReceiver(state);
    },
  };

  return [sender, receiver] as const;
}
