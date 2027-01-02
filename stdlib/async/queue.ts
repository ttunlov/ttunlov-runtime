/**
 * `ttunlov:async/queue`: Split producer/consumer asynchronous FIFO queue with
 * bounded backpressure, configurable overflow policies, `AbortSignal` support,
 * and `Disposable` lifecycle management.
 *
 * @module
 */
import type { AbortOptions, AbortScope } from "ttunlov:async/abort";
import type { Disposable } from "ttunlov:shared/types";
import { removeItem, validateOptionalPositiveInteger } from "ttunlov:async/_internal/validation";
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
  public constructor(message = "AsyncQueue is closed", options?: Readonly<ErrorOptions>) {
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
  public constructor(message = "AsyncQueue capacity exceeded", options?: Readonly<ErrorOptions>) {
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
  push(value: ValueType, options?: AsyncQueueOperationOptions): Promise<void>;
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
  pull(options?: AsyncQueueOperationOptions): Promise<IteratorResult<ValueType, void>>;
}

interface PushWaiter<ValueType> {
  readonly value: ValueType;
  readonly resolve: () => void;
  readonly reject: (reason: unknown) => void;
}

interface PullWaiter<ValueType> {
  readonly resolve: (result: Readonly<IteratorResult<ValueType, void>>) => void;
  readonly reject: (reason: unknown) => void;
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

interface QueueBuffer<ValueType> {
  readonly getSize: () => number;
  readonly push: (value: ValueType) => void;
  readonly dequeue: () => ValueType;
  readonly clear: () => void;
}

function createQueueBuffer<ValueType>(): QueueBuffer<ValueType> {
  const items: (ValueType | undefined)[] = [];
  let head = 0;

  function getSize(): number {
    return items.length - head;
  }

  return {
    getSize,
    push(value: ValueType): void {
      items.push(value);
    },
    dequeue(): ValueType {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Caller checks getSize() > 0 before dequeuing; ValueType may itself include undefined
      const value = items[head] as ValueType;
      items[head] = undefined;
      head += 1;
      if (getSize() === 0) {
        items.length = 0;
        head = 0;
      } else if (head >= 64 && head * 2 >= items.length) {
        items.splice(0, head);
        head = 0;
      }
      return value;
    },
    clear(): void {
      items.length = 0;
      head = 0;
    },
  };
}

interface QueueWaiters<ValueType> {
  readonly shiftPullWaiter: () => PullWaiter<ValueType> | undefined;
  readonly addPushWaiter: (waiter: PushWaiter<ValueType>) => void;
  readonly removePushWaiter: (waiter: PushWaiter<ValueType>) => void;
  readonly addPullWaiter: (waiter: PullWaiter<ValueType>) => void;
  readonly removePullWaiter: (waiter: PullWaiter<ValueType>) => void;
  readonly admitPushWaiters: (tryPush: (value: ValueType) => boolean) => void;
  readonly rejectAllPushWaiters: (message: string) => void;
  readonly resolveAllPullWaitersDone: () => void;
  readonly rejectAllPullWaiters: (reason: unknown) => void;
}

function createQueueWaiters<ValueType>(): QueueWaiters<ValueType> {
  const pullWaiters: PullWaiter<ValueType>[] = [];
  const pushWaiters: PushWaiter<ValueType>[] = [];

  return {
    shiftPullWaiter: () => pullWaiters.shift(),
    addPushWaiter(waiter: PushWaiter<ValueType>): void {
      pushWaiters.push(waiter);
    },
    removePushWaiter(waiter: PushWaiter<ValueType>): void {
      removeItem(pushWaiters, waiter);
    },
    addPullWaiter(waiter: PullWaiter<ValueType>): void {
      pullWaiters.push(waiter);
    },
    removePullWaiter(waiter: PullWaiter<ValueType>): void {
      removeItem(pullWaiters, waiter);
    },
    admitPushWaiters(tryPush: (value: ValueType) => boolean): void {
      while (pushWaiters.length > 0) {
        const nextWaiter = pushWaiters[0];
        if (nextWaiter === undefined || !tryPush(nextWaiter.value)) {
          break;
        }
        pushWaiters.shift();
        nextWaiter.resolve();
      }
    },
    rejectAllPushWaiters(message: string): void {
      for (const waiter of pushWaiters.splice(0)) {
        waiter.reject(new QueueClosedError(message));
      }
    },
    resolveAllPullWaitersDone(): void {
      for (const waiter of pullWaiters.splice(0)) {
        waiter.resolve(DONE_RESULT);
      }
    },
    rejectAllPullWaiters(reason: unknown): void {
      for (const waiter of pullWaiters.splice(0)) {
        waiter.reject(reason);
      }
    },
  };
}

interface QueueCore<ValueType> {
  readonly capacity: number;
  readonly overflow: QueueOverflowPolicy;
  readonly getSize: () => number;
  readonly isClosed: () => boolean;
  readonly isSenderClosed: () => boolean;
  readonly isReceiverClosed: () => boolean;
  readonly hasFailure: () => boolean;
  readonly getFailureReason: () => unknown;
  readonly tryPush: (value: ValueType) => boolean;
  readonly dequeueBuffered: () => ValueType | undefined;
  readonly addPushWaiter: (waiter: PushWaiter<ValueType>) => void;
  readonly removePushWaiter: (waiter: PushWaiter<ValueType>) => void;
  readonly addPullWaiter: (waiter: PullWaiter<ValueType>) => void;
  readonly removePullWaiter: (waiter: PullWaiter<ValueType>) => void;
  readonly closeSender: () => void;
  readonly fail: (reason: unknown) => void;
  readonly closeReceiver: () => void;
}

function createQueueCore<ValueType>(
  capacity: number,
  overflow: QueueOverflowPolicy,
  abortScope: Readonly<AbortScope>,
): QueueCore<ValueType> {
  const buffer = createQueueBuffer<ValueType>();
  const waiters = createQueueWaiters<ValueType>();
  let isSenderClosed = false;
  let isReceiverClosed = false;
  let hasFailure = false;
  let failureReason: unknown;

  function tryPush(value: ValueType): boolean {
    if (isSenderClosed || isReceiverClosed || hasFailure) {
      return false;
    }
    const waiter = waiters.shiftPullWaiter();
    if (waiter !== undefined) {
      waiter.resolve({ done: false, value });
      return true;
    }
    if (buffer.getSize() < capacity) {
      buffer.push(value);
      return true;
    }
    if (overflow === QUEUE_OVERFLOW.dropOldest) {
      buffer.dequeue();
      buffer.push(value);
      return true;
    }
    return false;
  }

  return {
    capacity,
    overflow,
    getSize: buffer.getSize,
    isClosed: () => isSenderClosed || isReceiverClosed || hasFailure,
    isSenderClosed: () => isSenderClosed,
    isReceiverClosed: () => isReceiverClosed,
    hasFailure: () => hasFailure,
    getFailureReason: () => failureReason,
    tryPush,
    dequeueBuffered(): ValueType | undefined {
      if (buffer.getSize() === 0) {
        return undefined;
      }
      const value = buffer.dequeue();
      waiters.admitPushWaiters(tryPush);
      if (buffer.getSize() === 0 && isSenderClosed) {
        abortScope[Symbol.dispose]();
      }
      return value;
    },
    addPushWaiter: waiters.addPushWaiter,
    removePushWaiter: waiters.removePushWaiter,
    addPullWaiter: waiters.addPullWaiter,
    removePullWaiter: waiters.removePullWaiter,
    closeSender(): void {
      if (isSenderClosed) {
        return;
      }
      isSenderClosed = true;
      waiters.rejectAllPushWaiters("AsyncQueue sender is closed");
      if (buffer.getSize() === 0) {
        abortScope[Symbol.dispose]();
        waiters.resolveAllPullWaitersDone();
      }
    },
    fail(reason: unknown): void {
      if (isSenderClosed || isReceiverClosed || hasFailure) {
        return;
      }
      isSenderClosed = true;
      hasFailure = true;
      failureReason = reason;
      buffer.clear();
      abortScope[Symbol.dispose]();
      waiters.rejectAllPushWaiters("AsyncQueue failed");
      waiters.rejectAllPullWaiters(reason);
    },
    closeReceiver(): void {
      if (isReceiverClosed) {
        return;
      }
      isReceiverClosed = true;
      buffer.clear();
      abortScope[Symbol.dispose]();
      waiters.rejectAllPushWaiters("AsyncQueue receiver is closed");
      waiters.resolveAllPullWaitersDone();
    },
  };
}

async function pushQueueItem<ValueType>(
  core: QueueCore<ValueType>,
  value: ValueType,
  pushOptions: AsyncQueueOperationOptions | undefined,
): Promise<void> {
  const signal = pushOptions?.signal;
  if (signal?.aborted === true) {
    throw getAbortReason(signal);
  }
  if (core.isClosed()) {
    throw new QueueClosedError();
  }
  if (core.tryPush(value)) {
    return;
  }
  if (core.overflow === QUEUE_OVERFLOW.dropNewest) {
    return;
  }
  if (core.overflow === QUEUE_OVERFLOW.throw) {
    throw new QueueFullError();
  }

  const deferred = Promise.withResolvers<void>();
  const waiter: PushWaiter<ValueType> = {
    value,
    resolve: deferred.resolve,
    reject: deferred.reject,
  };
  core.addPushWaiter(waiter);

  if (signal === undefined) {
    await deferred.promise;
    return;
  }

  using pushScope = createAbortScope({ signal });
  await pushScope.race(deferred.promise, {
    onAbort() {
      core.removePushWaiter(waiter);
    },
  });
}

async function pullQueueItem<ValueType>(
  core: QueueCore<ValueType>,
  pullOptions: AsyncQueueOperationOptions | undefined,
): Promise<IteratorResult<ValueType, void>> {
  const signal = pullOptions?.signal;
  if (signal?.aborted === true) {
    throw getAbortReason(signal);
  }
  if (core.hasFailure()) {
    throw core.getFailureReason();
  }
  if (core.isReceiverClosed()) {
    return DONE_RESULT;
  }
  if (core.getSize() > 0) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- getSize() > 0 guarantees a buffered item; ValueType may itself include undefined
    return { done: false, value: core.dequeueBuffered() as ValueType };
  }
  if (core.isSenderClosed()) {
    return DONE_RESULT;
  }

  const deferred = Promise.withResolvers<IteratorResult<ValueType, void>>();
  const waiter: PullWaiter<ValueType> = {
    resolve: deferred.resolve,
    reject: deferred.reject,
  };
  core.addPullWaiter(waiter);

  if (signal === undefined) {
    return deferred.promise;
  }

  using pullScope = createAbortScope({ signal });
  return await pullScope.race(deferred.promise, {
    onAbort() {
      core.removePullWaiter(waiter);
    },
  });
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
  options?: AsyncQueueOptions,
): readonly [AsyncQueueSender<ValueType>, AsyncQueueReceiver<ValueType>] {
  const { capacity, overflow } = validateQueueOptions(options);
  const abortScope = createAbortScope({ signal: options?.signal });
  const core = createQueueCore<ValueType>(capacity, overflow, abortScope);

  abortScope.onAbort((reason) => {
    core.fail(reason);
  });

  const sender: AsyncQueueSender<ValueType> = {
    get closed(): boolean {
      return core.isClosed();
    },
    get disposed(): boolean {
      return core.isSenderClosed();
    },
    push(value: ValueType, pushOptions?: AsyncQueueOperationOptions): Promise<void> {
      return pushQueueItem(core, value, pushOptions);
    },
    tryPush(value: ValueType): boolean {
      return core.tryPush(value);
    },
    fail(reason: unknown): void {
      core.fail(reason);
    },
    [Symbol.dispose](): void {
      core.closeSender();
    },
  };

  const receiver: AsyncQueueReceiver<ValueType> = {
    get size(): number {
      return core.getSize();
    },
    get capacity(): number {
      return core.capacity;
    },
    get closed(): boolean {
      return (
        core.isReceiverClosed() ||
        core.hasFailure() ||
        (core.isSenderClosed() && core.getSize() === 0)
      );
    },
    get disposed(): boolean {
      return core.isReceiverClosed();
    },
    pull(pullOptions?: AsyncQueueOperationOptions): Promise<IteratorResult<ValueType, void>> {
      return pullQueueItem(core, pullOptions);
    },
    [Symbol.asyncIterator](): AsyncIterator<ValueType, void, void> {
      return {
        next(): Promise<IteratorResult<ValueType, void>> {
          return pullQueueItem(core, undefined);
        },
        return(): Promise<IteratorResult<ValueType, void>> {
          core.closeReceiver();
          return Promise.resolve(DONE_RESULT);
        },
      };
    },
    [Symbol.dispose](): void {
      core.closeReceiver();
    },
  };

  return [sender, receiver] as const;
}
