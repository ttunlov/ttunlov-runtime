/**
 * `ttunlov:concurrency/pool`: Bounded, reusable OS thread / child process
 * worker pool with lazy spawning, idle worker reaping (`idleTimeoutMilliseconds`),
 * warm floor (`minimumWorkers`), automatic crash recovery, and `AsyncDisposable`
 * shutdown.
 *
 * @module
 */
import type { AbortScope } from "ttunlov:async/abort";
import type { TaskPool, TaskPoolRunOptions } from "ttunlov:async/pool";
import type { AsyncQueueSender } from "ttunlov:async/queue";
import type { Worker, WorkerOptions } from "ttunlov:concurrency/workers";
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import type { AsyncDisposable, Disposable } from "ttunlov:shared/types";
import { createAbortScope, getAbortReason } from "ttunlov:async/abort";
import { createTaskPool } from "ttunlov:async/pool";
import { createAsyncQueue } from "ttunlov:async/queue";
import { createListenerRegistry } from "ttunlov:shared/listeners";

export type { TaskPoolRunOptions as WorkerPoolRunOptions } from "ttunlov:async/pool";

/**
 * Error options for `WorkerPoolError`.
 */
export interface WorkerPoolErrorOptions extends ErrorOptions {
  /**
   * Exit code reported by the worker when it terminated unexpectedly.
   */
  readonly exitCode?: number | undefined;
}

/**
 * Thrown when a pooled worker exits unexpectedly mid-job or cannot complete
 * an assigned task.
 *
 * @example
 * ```ts
 * import { WorkerPoolError } from "ttunlov:concurrency/pool";
 *
 * const error = new WorkerPoolError("Worker exited unexpectedly", { exitCode: 1 });
 * console.log(`${error.name}: exitCode=${error.exitCode}`);
 * ```
 */
export class WorkerPoolError extends Error {
  /**
   * Numeric exit status reported by the terminated worker, if available.
   */
  public readonly exitCode: number | undefined;

  public constructor(message = "Worker pool operation failed", options?: WorkerPoolErrorOptions) {
    super(message, options);
    this.name = "WorkerPoolError";
    this.exitCode = options?.exitCode;
  }
}

/**
 * Context passed to a custom `WorkerPoolOptions.execute()` callback.
 *
 * @example
 * ```ts
 * import type { WorkerPoolContext } from "ttunlov:concurrency/pool";
 *
 * async function runHashJob({ worker, input, nextMessage }: WorkerPoolContext<Uint8Array>): Promise<Uint8Array> {
 *   worker.postMessage(input, { transfer: [input.buffer] });
 *   return (await nextMessage()) as Uint8Array;
 * }
 * void runHashJob;
 * ```
 */
export interface WorkerPoolContext<Input> {
  /**
   * Assigned idle `Worker` handle leased exclusively for this job.
   */
  readonly worker: Worker;
  /**
   * Input value passed to `pool.run(input)` or item from `pool.mapAll(items)`.
   */
  readonly input: Input;
  /**
   * Cancellation signal linked to both pool-level and per-call abort signals.
   */
  readonly signal: AbortSignal;
  /**
   * Resolves with the next message posted by this worker, rejecting if the
   * worker exits unexpectedly or `signal` aborts.
   */
  nextMessage(): Promise<unknown>;
  /**
   * Subscribes to messages posted by this worker for the duration of this job.
   *
   * @param handler Callback invoked for each incoming worker message.
   * @returns A `Disposable` subscription handle that removes the handler.
   */
  onMessage(handler: (message: unknown) => void): Disposable;
}

/**
 * Configuration options for `createWorkerPool()`.
 *
 * @example
 * ```ts
 * import type { WorkerPoolOptions } from "ttunlov:concurrency/pool";
 *
 * const options: WorkerPoolOptions<number, number> = {
 *   concurrency: 4,
 *   minimumWorkers: 1,
 *   idleTimeoutMilliseconds: 5_000,
 * };
 * void options;
 * ```
 */
export interface WorkerPoolOptions<Input, Output> {
  /**
   * Maximum number of live workers and concurrent tasks (positive integer,
   * defaulting to logical CPU count via `navigator.hardwareConcurrency`).
   */
  readonly concurrency?: number | undefined;
  /**
   * Minimum number of warm idle workers to retain even after
   * `idleTimeoutMilliseconds` elapses.
   *
   * @default `0`
   */
  readonly minimumWorkers?: number | undefined;
  /**
   * Milliseconds an idle worker may stay alive before being terminated to
   * reclaim resources (`0` terminates immediately once no queued tasks remain,
   * `undefined` keeps idle workers until pool disposal).
   */
  readonly idleTimeoutMilliseconds?: number | undefined;
  /**
   * Optional pool-wide `AbortSignal` cancelling queued/active tasks and
   * terminating workers.
   */
  readonly signal?: AbortSignal | undefined;
  /**
   * Optional custom task executor. When omitted, posts `input` directly via
   * `worker.postMessage(input)` and resolves with the worker's next message.
   */
  readonly execute?: ((context: WorkerPoolContext<Input>) => Promise<Output>) | undefined;
}

/**
 * Reusable pool of OS worker threads or forked child processes.
 *
 * @example
 * ```ts
 * import type { WorkerPool } from "ttunlov:concurrency/pool";
 * import { createWorkerPool } from "ttunlov:concurrency/pool";
 * import { spawnModule } from "ttunlov:concurrency/threads";
 *
 * await using pool: WorkerPool<number, number> = createWorkerPool(
 *   (workerOptions) => spawnModule(new URL("./square_worker.ts", import.meta.url), workerOptions),
 *   { concurrency: 4, idleTimeoutMilliseconds: 5_000 },
 * );
 * const squares = await pool.mapAll([2, 3, 4]);
 * console.log(squares);
 * ```
 */
export interface WorkerPool<Input, Output> extends AsyncDisposable {
  /**
   * Maximum number of concurrent tasks / workers.
   */
  readonly concurrency: number;
  /**
   * Number of tasks currently executing on workers.
   */
  readonly activeCount: number;
  /**
   * Number of tasks waiting in the queue for an available worker.
   */
  readonly pendingCount: number;
  /**
   * Number of currently live workers (active + idle).
   */
  readonly workerCount: number;
  /**
   * Schedules a single task with `input` on an available worker.
   *
   * @param input Input value sent to the worker job.
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving with the job output.
   */
  run(input: Input, options?: TaskPoolRunOptions | undefined): Promise<Output>;
  /**
   * Schedules all `items` across the pool with bounded concurrency, preserving
   * input order. Rejects fast if any item fails.
   *
   * @param items Input iterable to process across workers.
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving with mapped outputs in input order.
   */
  mapAll(items: Iterable<Input>, options?: TaskPoolRunOptions | undefined): Promise<Output[]>;
}

interface PooledWorker {
  readonly worker: Worker;
  readonly exitSubscription: Disposable;
  currentJobSender: AsyncQueueSender<unknown> | null;
  currentJobListeners: ListenerRegistry<(message: unknown) => void> | null;
  idleTimerId: ReturnType<typeof setTimeout> | undefined;
  isAlive: boolean;
}

interface WorkerPoolState<Input, Output> {
  readonly createWorker: (workerOptions: WorkerOptions) => Promise<Worker>;
  readonly execute: (context: WorkerPoolContext<Input>) => Promise<Output>;
  readonly taskPool: TaskPool;
  readonly minimumWorkers: number;
  readonly idleTimeoutMilliseconds: number | undefined;
  readonly abortScope: AbortScope;
  readonly liveWorkers: Set<PooledWorker>;
  readonly idleWorkers: PooledWorker[];
  readonly retiringDisposals: Set<Promise<void>>;
  isDisposed: boolean;
}

function resolveDefaultWorkerConcurrency(): number {
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.hardwareConcurrency === "number" &&
    Number.isFinite(navigator.hardwareConcurrency) &&
    navigator.hardwareConcurrency > 0
  ) {
    return Math.floor(navigator.hardwareConcurrency);
  }
  return 1;
}

function validateWorkerPoolOptions<Input, Output>(
  concurrency: number,
  options: WorkerPoolOptions<Input, Output> | undefined,
): {
  readonly minimumWorkers: number;
  readonly idleTimeoutMilliseconds: number | undefined;
} {
  const minimumWorkers = options?.minimumWorkers ?? 0;
  if (
    typeof minimumWorkers !== "number" ||
    !Number.isInteger(minimumWorkers) ||
    minimumWorkers < 0 ||
    minimumWorkers > concurrency
  ) {
    throw new RangeError("minimumWorkers must be an integer between 0 and concurrency");
  }

  const idleTimeoutMilliseconds = options?.idleTimeoutMilliseconds;
  if (
    idleTimeoutMilliseconds !== undefined &&
    (typeof idleTimeoutMilliseconds !== "number" ||
      !Number.isFinite(idleTimeoutMilliseconds) ||
      idleTimeoutMilliseconds < 0)
  ) {
    throw new RangeError("idleTimeoutMilliseconds must be a finite non-negative number");
  }

  return { minimumWorkers, idleTimeoutMilliseconds };
}

async function defaultExecute<Input, Output>(context: WorkerPoolContext<Input>): Promise<Output> {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ttunlov WorkerHandle.postMessage is not window.postMessage
  context.worker.postMessage(context.input);
  return (await context.nextMessage()) as Output;
}

function clearWorkerIdleTimer(pooledWorker: PooledWorker): void {
  if (pooledWorker.idleTimerId !== undefined) {
    clearTimeout(pooledWorker.idleTimerId);
    pooledWorker.idleTimerId = undefined;
  }
}

function removeIdleWorker<Input, Output>(
  state: WorkerPoolState<Input, Output>,
  pooledWorker: PooledWorker,
): void {
  const idleIndex = state.idleWorkers.indexOf(pooledWorker);
  if (idleIndex !== -1) {
    state.idleWorkers.splice(idleIndex, 1);
  }
}

function retireWorker<Input, Output>(
  state: WorkerPoolState<Input, Output>,
  pooledWorker: PooledWorker,
): Promise<void> {
  clearWorkerIdleTimer(pooledWorker);
  removeIdleWorker(state, pooledWorker);
  state.liveWorkers.delete(pooledWorker);
  pooledWorker.isAlive = false;
  pooledWorker.exitSubscription[Symbol.dispose]();

  const disposal = (async (): Promise<void> => {
    try {
      await pooledWorker.worker[Symbol.asyncDispose]();
    } catch {
      // Best-effort worker termination during retirement.
    }
  })();
  state.retiringDisposals.add(disposal);
  void disposal.finally(() => {
    state.retiringDisposals.delete(disposal);
  });
  return disposal;
}

async function spawnPooledWorker<Input, Output>(
  state: WorkerPoolState<Input, Output>,
): Promise<PooledWorker> {
  let pooledWorker: PooledWorker | undefined;

  const worker = await state.createWorker({
    onMessage(message: unknown): void {
      if (pooledWorker === undefined) {
        return;
      }
      pooledWorker.currentJobListeners?.notify(message);
      pooledWorker.currentJobSender?.tryPush(message);
    },
  });

  const created: PooledWorker = {
    worker,
    exitSubscription: worker.onExit((exitCode: number): void => {
      if (!created.isAlive) {
        return;
      }
      created.isAlive = false;
      clearWorkerIdleTimer(created);
      removeIdleWorker(state, created);
      state.liveWorkers.delete(created);
      created.currentJobSender?.fail(
        new WorkerPoolError(`Worker exited unexpectedly with code ${exitCode}`, { exitCode }),
      );
    }),
    currentJobSender: null,
    currentJobListeners: null,
    idleTimerId: undefined,
    isAlive: true,
  };

  pooledWorker = created;
  state.liveWorkers.add(created);
  return created;
}

async function acquirePooledWorker<Input, Output>(
  state: WorkerPoolState<Input, Output>,
): Promise<PooledWorker> {
  while (state.idleWorkers.length > 0) {
    const candidate = state.idleWorkers.pop();
    if (candidate !== undefined) {
      clearWorkerIdleTimer(candidate);
      if (candidate.isAlive && !candidate.worker.disposed) {
        return candidate;
      }
      state.liveWorkers.delete(candidate);
    }
  }
  return await spawnPooledWorker(state);
}

function returnWorkerToPool<Input, Output>(
  state: WorkerPoolState<Input, Output>,
  pooledWorker: PooledWorker,
): void {
  if (state.isDisposed || !pooledWorker.isAlive || pooledWorker.worker.disposed) {
    void retireWorker(state, pooledWorker);
    return;
  }

  // If jobs are already waiting in the queue, hand the worker directly to the
  // next waiter without reaping or starting an idle timer.
  if (state.taskPool.pendingCount > 0) {
    state.idleWorkers.push(pooledWorker);
    return;
  }

  const idleTimeout = state.idleTimeoutMilliseconds;
  if (idleTimeout === 0 && state.liveWorkers.size > state.minimumWorkers) {
    void retireWorker(state, pooledWorker);
    return;
  }

  state.idleWorkers.push(pooledWorker);
  if (idleTimeout !== undefined && idleTimeout > 0) {
    pooledWorker.idleTimerId = setTimeout(() => {
      pooledWorker.idleTimerId = undefined;
      if (
        !state.isDisposed &&
        pooledWorker.isAlive &&
        state.idleWorkers.includes(pooledWorker) &&
        state.liveWorkers.size > state.minimumWorkers
      ) {
        void retireWorker(state, pooledWorker);
      }
    }, idleTimeout);
  }
}

async function runWorkerPoolJob<Input, Output>(
  state: WorkerPoolState<Input, Output>,
  input: Input,
  signal: AbortSignal,
): Promise<Output> {
  if (state.isDisposed || state.abortScope.aborted) {
    throw state.abortScope.aborted ? state.abortScope.reason : getAbortReason();
  }

  using jobScope = state.abortScope.fork({ signal });
  jobScope.throwIfAborted();

  const pooledWorker = await jobScope.race(acquirePooledWorker(state), {
    onLateResolve(worker) {
      void retireWorker(state, worker);
    },
  });
  if (jobScope.aborted || state.isDisposed) {
    void retireWorker(state, pooledWorker);
    jobScope.throwIfAborted();
    throw getAbortReason();
  }

  const [jobSender, jobReceiver] = createAsyncQueue<unknown>();
  const jobListeners: ListenerRegistry<(message: unknown) => void> = createListenerRegistry();
  pooledWorker.currentJobSender = jobSender;
  pooledWorker.currentJobListeners = jobListeners;

  const context: WorkerPoolContext<Input> = {
    worker: pooledWorker.worker,
    input,
    signal: jobScope.signal,
    async nextMessage(): Promise<unknown> {
      const next = await jobReceiver.pull({ signal: jobScope.signal });
      if (next.done) {
        throw new WorkerPoolError("Worker message stream closed before replying");
      }
      return next.value;
    },
    onMessage(handler: (message: unknown) => void): Disposable {
      return jobListeners.add(handler);
    },
  };

  let shouldRetireWorker = false;
  try {
    return await jobScope.race(state.execute(context));
  } catch (error: unknown) {
    if (jobScope.aborted || !pooledWorker.isAlive) {
      shouldRetireWorker = true;
    }
    throw error;
  } finally {
    pooledWorker.currentJobSender = null;
    pooledWorker.currentJobListeners = null;
    jobListeners.clear();
    jobSender[Symbol.dispose]();
    jobReceiver[Symbol.dispose]();

    if (shouldRetireWorker) {
      void retireWorker(state, pooledWorker);
    } else {
      returnWorkerToPool(state, pooledWorker);
    }
  }
}

/**
 * Creates a reusable `WorkerPool` that launches workers with `createWorker`
 * (such as `spawnModule()` from `ttunlov:concurrency/threads` or `forkModule()`
 * from `ttunlov:concurrency/processes`).
 *
 * @param createWorker Callback launching a worker with the pool-supplied `WorkerOptions`.
 * @param options Concurrency limit, optional `minimumWorkers`, `idleTimeoutMilliseconds`, `signal`, and `execute`.
 * @returns A new `WorkerPool` instance.
 *
 * @example
 * ```ts
 * import { createWorkerPool } from "ttunlov:concurrency/pool";
 * import { spawnModule } from "ttunlov:concurrency/threads";
 *
 * await using pool = createWorkerPool<number, number>(
 *   (workerOptions) => spawnModule(new URL("./square_worker.ts", import.meta.url), workerOptions),
 *   { concurrency: 4, idleTimeoutMilliseconds: 5_000 },
 * );
 *
 * const squares = await pool.mapAll([2, 3, 4]);
 * console.log(squares);
 * ```
 */
export function createWorkerPool<Input, Output>(
  createWorker: (workerOptions: WorkerOptions) => Promise<Worker>,
  options?: WorkerPoolOptions<Input, Output> | undefined,
): WorkerPool<Input, Output> {
  const concurrency = options?.concurrency ?? resolveDefaultWorkerConcurrency();
  const taskPool = createTaskPool({
    concurrency,
    signal: options?.signal,
  });
  let minimumWorkers: number;
  let idleTimeoutMilliseconds: number | undefined;
  try {
    const validated = validateWorkerPoolOptions(taskPool.concurrency, options);
    minimumWorkers = validated.minimumWorkers;
    idleTimeoutMilliseconds = validated.idleTimeoutMilliseconds;
  } catch (error: unknown) {
    taskPool[Symbol.dispose]();
    throw error;
  }

  const state: WorkerPoolState<Input, Output> = {
    createWorker,
    execute: options?.execute ?? defaultExecute,
    taskPool,
    minimumWorkers,
    idleTimeoutMilliseconds,
    abortScope: createAbortScope({ signal: options?.signal }),
    liveWorkers: new Set(),
    idleWorkers: [],
    retiringDisposals: new Set(),
    isDisposed: false,
  };

  async function disposePool(): Promise<void> {
    if (state.isDisposed) {
      return;
    }
    state.isDisposed = true;
    state.abortScope.abort(getAbortReason());
    state.taskPool[Symbol.dispose]();

    const workersToRetire = Array.from(state.liveWorkers);
    for (const pooledWorker of workersToRetire) {
      void retireWorker(state, pooledWorker);
    }
    await Promise.all(Array.from(state.retiringDisposals));
    state.abortScope[Symbol.dispose]();
  }

  return {
    get concurrency(): number {
      return state.taskPool.concurrency;
    },
    get activeCount(): number {
      return state.taskPool.activeCount;
    },
    get pendingCount(): number {
      return state.taskPool.pendingCount;
    },
    get workerCount(): number {
      return state.liveWorkers.size;
    },
    get disposed(): boolean {
      return state.taskPool.disposed;
    },
    run(input: Input, runOptions?: TaskPoolRunOptions | undefined): Promise<Output> {
      return state.taskPool.run(
        (taskSignal) => runWorkerPoolJob(state, input, taskSignal),
        runOptions,
      );
    },
    mapAll(items: Iterable<Input>, runOptions?: TaskPoolRunOptions | undefined): Promise<Output[]> {
      return state.taskPool.mapAll(
        items,
        (item, _index, taskSignal) => runWorkerPoolJob(state, item, taskSignal),
        runOptions,
      );
    },
    [Symbol.asyncDispose](): Promise<void> {
      return disposePool();
    },
  };
}
