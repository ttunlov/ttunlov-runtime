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
import type { Worker, WorkerOptions } from "ttunlov:concurrency/types";
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import type { AsyncDisposable, Disposable } from "ttunlov:shared/types";
import { createAbortScope, getAbortReason } from "ttunlov:async/abort";
import { createTaskPool } from "ttunlov:async/pool";
import { createAsyncQueue } from "ttunlov:async/queue";
import { WorkerPoolError } from "ttunlov:concurrency/errors";
import { createListenerRegistry } from "ttunlov:shared/listeners";

export type { TaskPoolRunOptions as WorkerPoolRunOptions } from "ttunlov:async/pool";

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
  readonly worker: Readonly<Worker>;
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
  readonly nextMessage: () => Promise<unknown>;
  /**
   * Subscribes to messages posted by this worker for the duration of this job.
   *
   * @param handler Callback invoked for each incoming worker message.
   * @returns A `Disposable` subscription handle that removes the handler.
   */
  readonly onMessage: (handler: (message: unknown) => void) => Disposable;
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
  readonly run: (input: Input, options?: TaskPoolRunOptions) => Promise<Output>;
  /**
   * Schedules all `items` across the pool with bounded concurrency, preserving
   * input order. Rejects fast if any item fails.
   *
   * @param items Input iterable to process across workers.
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving with mapped outputs in input order.
   */
  readonly mapAll: (
    items: Readonly<Iterable<Input>>,
    options?: TaskPoolRunOptions,
  ) => Promise<Output[]>;
}

interface PooledWorker {
  readonly worker: Readonly<Worker>;
  readonly isAlive: () => boolean;
  readonly clearIdleTimer: () => void;
  readonly scheduleIdleTimer: (idleTimeoutMilliseconds: number, onTimeout: () => void) => void;
  readonly attachJob: (
    sender: Readonly<AsyncQueueSender<unknown>>,
    listeners: Readonly<ListenerRegistry<(message: unknown) => void>>,
  ) => void;
  readonly detachJob: () => void;
  readonly markRetired: () => void;
}

interface PooledWorkerCollection {
  readonly size: () => number;
  readonly addLive: (pooledWorker: PooledWorker) => void;
  readonly remove: (pooledWorker: PooledWorker) => void;
  readonly pushIdle: (pooledWorker: PooledWorker) => void;
  readonly popIdle: () => PooledWorker | undefined;
  readonly hasIdle: (pooledWorker: PooledWorker) => boolean;
  readonly retire: (pooledWorker: PooledWorker) => Promise<void>;
  readonly retireAll: () => Promise<void>;
}

interface WorkerPoolCoordinator<Input, Output> {
  readonly taskPool: Readonly<TaskPool>;
  readonly abortScope: Readonly<AbortScope>;
  readonly isDisposed: () => boolean;
  readonly getWorkerCount: () => number;
  readonly acquireWorker: () => Promise<PooledWorker>;
  readonly returnWorker: (pooledWorker: PooledWorker) => void;
  readonly retireWorker: (pooledWorker: PooledWorker) => Promise<void>;
  readonly executeJob: (context: WorkerPoolContext<Input>) => Promise<Output>;
  readonly dispose: () => Promise<void>;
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Worker messages are untyped structured-clone payloads; caller supplies Output
  return (await context.nextMessage()) as Output;
}

async function createPooledWorker(
  createWorker: (workerOptions: WorkerOptions) => Promise<Worker>,
  onUnexpectedExit: (pooledWorker: PooledWorker) => void,
): Promise<PooledWorker> {
  let currentJobSender: Readonly<AsyncQueueSender<unknown>> | null = null;
  let currentJobListeners: Readonly<ListenerRegistry<(message: unknown) => void>> | null = null;
  let idleTimerId: ReturnType<typeof setTimeout> | undefined;
  let isAlive = true;

  const worker = await createWorker({
    onMessage(message: unknown): void {
      currentJobListeners?.notify(message);
      currentJobSender?.tryPush(message);
    },
  });

  function clearIdleTimer(): void {
    if (idleTimerId !== undefined) {
      clearTimeout(idleTimerId);
      idleTimerId = undefined;
    }
  }

  let exitSubscription: Disposable | undefined;
  const pooledWorker: PooledWorker = {
    worker,
    isAlive: () => isAlive,
    clearIdleTimer,
    scheduleIdleTimer(idleTimeoutMilliseconds: number, onTimeout: () => void): void {
      clearIdleTimer();
      idleTimerId = setTimeout(() => {
        idleTimerId = undefined;
        onTimeout();
      }, idleTimeoutMilliseconds);
    },
    attachJob(
      sender: Readonly<AsyncQueueSender<unknown>>,
      listeners: Readonly<ListenerRegistry<(message: unknown) => void>>,
    ): void {
      currentJobSender = sender;
      currentJobListeners = listeners;
    },
    detachJob(): void {
      currentJobSender = null;
      currentJobListeners = null;
    },
    markRetired(): void {
      clearIdleTimer();
      isAlive = false;
      exitSubscription?.[Symbol.dispose]();
    },
  };

  exitSubscription = worker.onExit((exitCode: number): void => {
    if (!isAlive) {
      return;
    }
    isAlive = false;
    clearIdleTimer();
    onUnexpectedExit(pooledWorker);
    currentJobSender?.fail(
      new WorkerPoolError(`Worker exited unexpectedly with code ${exitCode}`, { exitCode }),
    );
  });

  return pooledWorker;
}

function createPooledWorkerCollection(): PooledWorkerCollection {
  const liveWorkers = new Set<PooledWorker>();
  const idleWorkers: PooledWorker[] = [];
  const retiringDisposals = new Set<Promise<void>>();

  function removeIdle(pooledWorker: PooledWorker): void {
    const idleIndex = idleWorkers.indexOf(pooledWorker);
    if (idleIndex !== -1) {
      idleWorkers.splice(idleIndex, 1);
    }
  }

  function remove(pooledWorker: PooledWorker): void {
    removeIdle(pooledWorker);
    liveWorkers.delete(pooledWorker);
  }

  function retire(pooledWorker: PooledWorker): Promise<void> {
    remove(pooledWorker);
    pooledWorker.markRetired();

    const disposal = (async (): Promise<void> => {
      try {
        await pooledWorker.worker[Symbol.asyncDispose]();
      } catch {
        // Best-effort worker termination during retirement.
      }
    })();
    retiringDisposals.add(disposal);
    void disposal.finally(() => {
      retiringDisposals.delete(disposal);
    });
    return disposal;
  }

  return {
    size: () => liveWorkers.size,
    addLive(pooledWorker: PooledWorker): void {
      liveWorkers.add(pooledWorker);
    },
    remove,
    pushIdle(pooledWorker: PooledWorker): void {
      idleWorkers.push(pooledWorker);
    },
    popIdle: () => idleWorkers.pop(),
    hasIdle: (pooledWorker: PooledWorker) => idleWorkers.includes(pooledWorker),
    retire,
    async retireAll(): Promise<void> {
      for (const pooledWorker of Array.from(liveWorkers)) {
        void retire(pooledWorker);
      }
      await Promise.all(Array.from(retiringDisposals));
    },
  };
}

function createWorkerPoolCoordinator<Input, Output>(
  createWorker: (workerOptions: WorkerOptions) => Promise<Worker>,
  execute: (context: WorkerPoolContext<Input>) => Promise<Output>,
  taskPool: Readonly<TaskPool>,
  minimumWorkers: number,
  idleTimeoutMilliseconds: number | undefined,
  abortScope: Readonly<AbortScope>,
): WorkerPoolCoordinator<Input, Output> {
  const workers = createPooledWorkerCollection();
  let isDisposed = false;

  async function acquireWorker(): Promise<PooledWorker> {
    while (true) {
      const candidate = workers.popIdle();
      if (candidate === undefined) {
        break;
      }
      candidate.clearIdleTimer();
      if (candidate.isAlive() && !candidate.worker.disposed) {
        return candidate;
      }
      workers.remove(candidate);
    }
    const created = await createPooledWorker(createWorker, workers.remove);
    workers.addLive(created);
    return created;
  }

  function returnWorker(pooledWorker: PooledWorker): void {
    if (isDisposed || !pooledWorker.isAlive() || pooledWorker.worker.disposed) {
      void workers.retire(pooledWorker);
      return;
    }

    // If jobs are already waiting in the queue, hand the worker directly to the
    // next waiter without reaping or starting an idle timer.
    if (taskPool.pendingCount > 0) {
      workers.pushIdle(pooledWorker);
      return;
    }

    if (idleTimeoutMilliseconds === 0 && workers.size() > minimumWorkers) {
      void workers.retire(pooledWorker);
      return;
    }

    workers.pushIdle(pooledWorker);
    if (idleTimeoutMilliseconds !== undefined && idleTimeoutMilliseconds > 0) {
      pooledWorker.scheduleIdleTimer(idleTimeoutMilliseconds, () => {
        if (
          !isDisposed &&
          pooledWorker.isAlive() &&
          workers.hasIdle(pooledWorker) &&
          workers.size() > minimumWorkers
        ) {
          void workers.retire(pooledWorker);
        }
      });
    }
  }

  return {
    taskPool,
    abortScope,
    isDisposed: () => isDisposed,
    getWorkerCount: workers.size,
    acquireWorker,
    returnWorker,
    retireWorker: workers.retire,
    executeJob: execute,
    async dispose(): Promise<void> {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      abortScope.abort(getAbortReason());
      taskPool[Symbol.dispose]();
      await workers.retireAll();
      abortScope[Symbol.dispose]();
    },
  };
}

async function runWorkerPoolJob<Input, Output>(
  coordinator: WorkerPoolCoordinator<Input, Output>,
  input: Input,
  signal: AbortSignal,
): Promise<Output> {
  if (coordinator.isDisposed() || coordinator.abortScope.aborted) {
    throw coordinator.abortScope.aborted ? coordinator.abortScope.reason : getAbortReason();
  }

  using jobScope = coordinator.abortScope.fork({ signal });
  jobScope.throwIfAborted();

  const pooledWorker = await jobScope.race(coordinator.acquireWorker(), {
    onLateResolve(worker) {
      void coordinator.retireWorker(worker);
    },
  });
  if (jobScope.aborted || coordinator.isDisposed()) {
    void coordinator.retireWorker(pooledWorker);
    jobScope.throwIfAborted();
    throw getAbortReason();
  }

  const [jobSender, jobReceiver] = createAsyncQueue<unknown>();
  const jobListeners: ListenerRegistry<(message: unknown) => void> = createListenerRegistry();
  pooledWorker.attachJob(jobSender, jobListeners);

  const context: WorkerPoolContext<Input> = {
    worker: pooledWorker.worker,
    input,
    signal: jobScope.signal,
    async nextMessage(): Promise<unknown> {
      const next = await jobReceiver.pull({ signal: jobScope.signal });
      if (next.done === true) {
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
    return await jobScope.race(coordinator.executeJob(context));
  } catch (error: unknown) {
    if (jobScope.aborted || !pooledWorker.isAlive()) {
      shouldRetireWorker = true;
    }
    throw error;
  } finally {
    pooledWorker.detachJob();
    jobListeners.clear();
    jobSender[Symbol.dispose]();
    jobReceiver[Symbol.dispose]();

    if (shouldRetireWorker) {
      void coordinator.retireWorker(pooledWorker);
    } else {
      coordinator.returnWorker(pooledWorker);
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
  options?: WorkerPoolOptions<Input, Output>,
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

  const coordinator = createWorkerPoolCoordinator<Input, Output>(
    createWorker,
    options?.execute ?? defaultExecute,
    taskPool,
    minimumWorkers,
    idleTimeoutMilliseconds,
    createAbortScope({ signal: options?.signal }),
  );

  return {
    get concurrency(): number {
      return coordinator.taskPool.concurrency;
    },
    get activeCount(): number {
      return coordinator.taskPool.activeCount;
    },
    get pendingCount(): number {
      return coordinator.taskPool.pendingCount;
    },
    get workerCount(): number {
      return coordinator.getWorkerCount();
    },
    get disposed(): boolean {
      return coordinator.taskPool.disposed;
    },
    run(input: Input, runOptions?: TaskPoolRunOptions): Promise<Output> {
      return coordinator.taskPool.run(
        (taskSignal) => runWorkerPoolJob(coordinator, input, taskSignal),
        runOptions,
      );
    },
    mapAll(items: Readonly<Iterable<Input>>, runOptions?: TaskPoolRunOptions): Promise<Output[]> {
      return coordinator.taskPool.mapAll(
        items,
        (item, _index, taskSignal) => runWorkerPoolJob(coordinator, item, taskSignal),
        runOptions,
      );
    },
    [Symbol.asyncDispose](): Promise<void> {
      return coordinator.dispose();
    },
  };
}
