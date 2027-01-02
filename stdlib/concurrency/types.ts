/**
 * `ttunlov:concurrency/types`: Shared worker handle, option, and callback
 * types for `ttunlov:concurrency/{threads,processes,workers,pool}`.
 *
 * @module
 */
import type { PostMessageOptions } from "ttunlov:runtime/_channels/types";
import type { AsyncDisposable, Disposable } from "ttunlov:shared/types";

export type { PostMessageOptions } from "ttunlov:runtime/_channels/types";

/**
 * Exit callback for `Worker.onExit()`.
 *
 * @param exitCode Numeric exit status reported by the worker.
 *
 * @example
 * ```ts
 * import type { WorkerExitHandler } from "ttunlov:concurrency/types";
 *
 * const handleExit: WorkerExitHandler = (exitCode) => {
 *   console.log(`Worker exited with status ${exitCode}`);
 * };
 * ```
 */
export type WorkerExitHandler = (exitCode: number) => void | Promise<void>;

/**
 * Message callback for `WorkerOptions.onMessage` and worker-side `onMessage()`.
 *
 * @param message Decoded structured-clone payload.
 *
 * @example
 * ```ts
 * import type { WorkerMessageHandler } from "ttunlov:concurrency/types";
 *
 * const handleMessage: WorkerMessageHandler = (message) => {
 *   console.log(message);
 * };
 * ```
 */
export type WorkerMessageHandler = (message: unknown) => void | Promise<void>;

/**
 * Running `spawnModule()` thread or `forkModule()` child process. `[Symbol.asyncDispose]()`
 * signals shutdown, aborts pending worker I/O, and awaits exit.
 *
 * Inherited from `AsyncDisposable`: `readonly disposed: boolean` (`true` once
 * disposal begins) and `[Symbol.asyncDispose](): Promise<void>` (terminates
 * the worker and awaits exit).
 *
 * @example
 * ```ts
 * import type { Worker } from "ttunlov:concurrency/types";
 * import { spawnModule } from "ttunlov:concurrency/threads";
 *
 * await using worker: Worker = await spawnModule(new URL("./worker.ts", import.meta.url));
 * worker.postMessage("ping");
 * ```
 */
export interface Worker extends AsyncDisposable {
  /**
   * Registers an exit handler that fires with the worker's exit code (`0` by
   * default, or the code passed to `exit(code)`).
   *
   * @param handler Callback invoked with the worker exit status.
   * @returns A `Disposable` subscription handle that removes the handler.
   */
  readonly onExit: (handler: WorkerExitHandler) => Disposable;
  /**
   * Sends a structured-cloned message (with optional `Transferable` list) to
   * the worker.
   *
   * @param message Structured-clonable payload to send.
   * @param options Optional transfer list for zero-copy ownership transfer.
   */
  readonly postMessage: (message: unknown, options?: PostMessageOptions) => void;
}

/**
 * Options for `spawnModule()`, `spawnFunction()`, `forkModule()`, and
 * `forkFunction()`.
 *
 * @example
 * ```ts
 * import type { WorkerOptions } from "ttunlov:concurrency/types";
 *
 * const options: WorkerOptions = {
 *   args: ["--mode=fast"],
 *   onMessage(message) {
 *     console.log(message);
 *   },
 * };
 * ```
 */
export interface WorkerOptions {
  /**
   * Startup arguments exposed via `getArguments()` in `ttunlov:runtime/process`.
   *
   * @default `[]`
   */
  readonly args?: readonly string[];
  /**
   * Handler for messages posted by the worker.
   */
  readonly onMessage?: WorkerMessageHandler;
}
