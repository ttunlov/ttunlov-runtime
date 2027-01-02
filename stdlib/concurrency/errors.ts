/**
 * `ttunlov:concurrency/errors`: Structured error classes thrown by
 * `ttunlov:concurrency/{threads,processes,workers,pool}`.
 *
 * @module
 */

/**
 * Rejected by `spawnModule()` or `forkModule()` if thread creation, process launch, or IPC
 * setup fails.
 *
 * Inherited `Error` properties: `cause`, `message`, `name` (always
 * `"WorkerSpawnError"`), and `stack`.
 *
 * @example
 * ```ts
 * import { WorkerSpawnError } from "ttunlov:concurrency/errors";
 * import { spawnModule } from "ttunlov:concurrency/threads";
 *
 * try {
 *   await using worker = await spawnModule(new URL("./worker.ts", import.meta.url));
 *   worker.postMessage("hello");
 * } catch (error: unknown) {
 *   if (error instanceof WorkerSpawnError) {
 *     console.error(`Failed to launch worker: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class WorkerSpawnError extends Error {
  /**
   * Creates a new `WorkerSpawnError` with `name === "WorkerSpawnError"`.
   *
   * @param message Optional diagnostic message.
   * @param options Optional standard `ErrorOptions` (`{ readonly cause?: unknown }`).
   */
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "WorkerSpawnError";
  }
}

/**
 * Thrown synchronously when worker-side `postMessage()` or `onMessage()` is
 * called on the main runtime (`isWorker === false`).
 *
 * Inherited `Error` properties: `cause`, `message`, `name` (always
 * `"NotInWorkerError"`), and `stack`.
 *
 * @example
 * ```ts
 * import { NotInWorkerError } from "ttunlov:concurrency/errors";
 * import { isWorker, postMessage } from "ttunlov:concurrency/workers";
 *
 * try {
 *   if (!isWorker) {
 *     postMessage({ ping: true });
 *   }
 * } catch (error: unknown) {
 *   if (error instanceof NotInWorkerError) {
 *     console.log(`Caught expected main-thread error: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class NotInWorkerError extends Error {
  /**
   * Creates a new `NotInWorkerError` with `name === "NotInWorkerError"`.
   *
   * @param message Optional diagnostic message.
   * @param options Optional standard `ErrorOptions` (`{ readonly cause?: unknown }`).
   */
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "NotInWorkerError";
  }
}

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
 * import { WorkerPoolError } from "ttunlov:concurrency/errors";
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

  public constructor(
    message = "Worker pool operation failed",
    options?: Readonly<WorkerPoolErrorOptions>,
  ) {
    super(message, options);
    this.name = "WorkerPoolError";
    this.exitCode = options?.exitCode;
  }
}
