/* oxlint-disable max-classes-per-file, max-lines */
/**
 * `ttunlov:runtime/concurrency`: Spawns worker threads and desktop child processes with message passing.
 */
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import type { AsyncDisposable, Disposable } from "ttunlov:shared/types";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";
import { createListenerRegistry } from "ttunlov:shared/listeners";

interface ConcurrencyClosureBridge {
  call(operation: string, payloadJSON: string): string;
  decode(encodedJSON: string): unknown;
  encode(value: unknown, transfer?: readonly unknown[]): string;
  isWorker(): boolean;
  setChildWake(handler: () => void): void;
  setWorkerWake(handler: (workerId: number) => void): void;
}

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_runtime_concurrency_bridge: ConcurrencyClosureBridge;

/**
 * Thrown synchronously when worker-side `postMessage()` or `onMessage()` is
 * called on the main runtime (`isWorker === false`).
 *
 * Inherited `Error` properties: `cause`, `message`, `name` (always
 * `"NotInWorkerError"`), and `stack`.
 *
 * @example
 * ```ts
 * import { isWorker, NotInWorkerError, postMessage } from "ttunlov:runtime/concurrency";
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
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "NotInWorkerError";
  }
}

/**
 * Rejected by `spawn()` or `fork()` if thread creation, process launch, or IPC
 * setup fails.
 *
 * Inherited `Error` properties: `cause`, `message`, `name` (always
 * `"WorkerSpawnError"`), and `stack`.
 *
 * @example
 * ```ts
 * import { spawn, WorkerSpawnError } from "ttunlov:runtime/concurrency";
 *
 * try {
 *   await using worker = await spawn(new URL("./worker.ts", import.meta.url));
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
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "WorkerSpawnError";
  }
}

/**
 * Ownership-transfer options for `Worker.postMessage()` and `postMessage()`.
 *
 * @example
 * ```ts
 * import type { PostMessageOptions } from "ttunlov:runtime/concurrency";
 * import { spawn } from "ttunlov:runtime/concurrency";
 *
 * await using worker = await spawn(new URL("./worker.ts", import.meta.url));
 * const payload = new Uint8Array([1, 2, 3, 4]);
 * const options: PostMessageOptions = { transfer: [payload.buffer] };
 * worker.postMessage(payload, options);
 * ```
 */
export interface PostMessageOptions {
  /**
   * `Transferable` objects (`ArrayBuffer`, `MessagePort`, streams) moved to
   * the receiver and detached on the sender.
   */
  readonly transfer?: readonly Transferable[];
}

/**
 * Running `spawn()` thread or `fork()` child process. `[Symbol.asyncDispose]()`
 * signals shutdown, aborts pending worker I/O, and awaits exit.
 *
 * Inherited from `AsyncDisposable`: `readonly disposed: boolean` (`true` once
 * disposal begins) and `[Symbol.asyncDispose](): Promise<void>` (terminates
 * the worker and awaits exit).
 *
 * @example
 * ```ts
 * import type { Worker } from "ttunlov:runtime/concurrency";
 * import { spawn } from "ttunlov:runtime/concurrency";
 *
 * const worker: Worker = await spawn(new URL("./worker.ts", import.meta.url), {
 *   args: ["job-1"],
 *   onMessage(msg: unknown) {
 *     console.log("Reply:", msg);
 *   },
 * });
 *
 * const { promise: exited, resolve } = Promise.withResolvers<number>();
 * using exitSub = worker.onExit((code: number) => {
 *   resolve(code);
 * });
 *
 * worker.postMessage("start");
 * console.log(`Worker exited with ${await exited} (subDisposed=${exitSub.disposed})`);
 * await worker[Symbol.asyncDispose]();
 * ```
 */
export interface Worker extends AsyncDisposable {
  /**
   * Registers an exit handler that fires with the worker's exit code (`0` by
   * default, or the code passed to `exit(code)`).
   *
   * @param handler Callback invoked when the worker exits.
   * @returns `Disposable` subscription.
   */
  onExit(handler: WorkerExitHandler): Disposable;
  /**
   * Sends a structured-cloned message (with optional `Transferable` list) to
   * the worker.
   *
   * @param message Structured-clonable payload.
   * @param options Optional `Transferable` ownership list.
   */
  postMessage(message: unknown, options?: PostMessageOptions): void;
}

/**
 * Options for `spawn()` and `fork()`.
 *
 * @example
 * ```ts
 * import type { WorkerOptions } from "ttunlov:runtime/concurrency";
 * import { spawn } from "ttunlov:runtime/concurrency";
 *
 * const options: WorkerOptions = {
 *   args: ["compress", "level=6"],
 *   onMessage(msg: unknown) {
 *     console.log("Worker output:", msg);
 *   },
 * };
 *
 * await using worker = await spawn(new URL("./worker.ts", import.meta.url), options);
 * worker.postMessage("begin");
 * ```
 */
export interface WorkerOptions {
  /**
   * Startup arguments exposed via `getArguments()` in `ttunlov:runtime/process` (defaults to
   * `[]`).
   */
  readonly args?: readonly string[];
  /**
   * Handler for messages posted by the worker.
   */
  readonly onMessage?: WorkerMessageHandler;
}

/**
 * Exit callback for `Worker.onExit()`.
 *
 * @param exitCode Numeric exit status reported by the worker.
 * @example
 * ```ts
 * import type { WorkerExitHandler } from "ttunlov:runtime/concurrency";
 * import { spawn } from "ttunlov:runtime/concurrency";
 *
 * function onWorkerExit(exitCode: number): void {
 *   console.log(`Worker finished with status ${exitCode}`);
 * }
 *
 * const handleExit: WorkerExitHandler = onWorkerExit;
 *
 * await using worker = await spawn(new URL("./worker.ts", import.meta.url));
 * using sub = worker.onExit(handleExit);
 * console.log(`Exit listener active: ${!sub.disposed}`);
 * ```
 */
export type WorkerExitHandler = (exitCode: number) => void | Promise<void>;

/**
 * Message callback for `WorkerOptions.onMessage` and worker-side `onMessage()`.
 *
 * @param message Decoded structured-clone payload.
 * @example
 * ```ts
 * import type { WorkerMessageHandler } from "ttunlov:runtime/concurrency";
 * import { isWorker, onMessage } from "ttunlov:runtime/concurrency";
 *
 * function onWorkerMessage(message: unknown): void {
 *   console.log("Received message:", message);
 * }
 *
 * const handleMessage: WorkerMessageHandler = onWorkerMessage;
 *
 * if (isWorker) {
 *   using sub = onMessage(handleMessage);
 *   console.log(`Worker listener active: ${!sub.disposed}`);
 * }
 * ```
 */
export type WorkerMessageHandler = (message: unknown) => void | Promise<void>;

/**
 * `true` inside a `spawn()` thread or `fork()` child process, `false` on the
 * main runtime.
 *
 * @example
 * ```ts
 * import { isWorker } from "ttunlov:runtime/concurrency";
 *
 * console.log(`Running in worker context: ${isWorker}`);
 * ```
 */
export const isWorker: boolean = __ttunlov_runtime_concurrency_bridge.isWorker();

const workerEventDrainers = new Map<number, () => void>();
__ttunlov_runtime_concurrency_bridge.setWorkerWake(function wakeWorker(workerId: number): void {
  const drainer = workerEventDrainers.get(workerId);
  if (drainer !== undefined) {
    drainer();
  }
});

const concurrencyChannel = __ttunlov_create_host_channel(__ttunlov_runtime_concurrency_bridge, {
  defaultErrorName: "WorkerSpawnError",
  errorConstructors: {
    UnsupportedPlatformError,
    NotInWorkerError,
    WorkerSpawnError,
  },
});

function resolveWorkerEntryId(entry: URL): number {
  const urlText = String(entry);
  const prefix = "ttunlov-entry:";
  if (urlText.startsWith(prefix)) {
    const parsedId = Math.trunc(Number(urlText.slice(prefix.length)));
    if (!Number.isNaN(parsedId) && parsedId >= 1) {
      return parsedId;
    }
  }
  throw new WorkerSpawnError("Worker entry must be a statically bundled URL");
}

function createWorkerEventDrainer(
  workerId: number,
  messageHandler: WorkerMessageHandler | undefined,
  exitListeners: ListenerRegistry<WorkerExitHandler>,
): () => void {
  let hasExited = false;
  return function drainWorkerEvents(): void {
    const response = concurrencyChannel.call<{
      readonly messages: readonly string[];
      readonly exited: boolean;
      readonly exitCode: number;
    }>("worker_poll", { workerId });
    for (let messageIndex = 0; messageIndex < response.messages.length; messageIndex += 1) {
      const rawMessage = response.messages[messageIndex];
      if (rawMessage !== undefined && messageHandler !== undefined) {
        const decoded = __ttunlov_runtime_concurrency_bridge.decode(rawMessage);
        void messageHandler(decoded);
      }
    }
    if (response.exited && !hasExited) {
      hasExited = true;
      workerEventDrainers.delete(workerId);
      exitListeners.notify(response.exitCode);
    }
  };
}

function createWorkerHandle(
  mode: "spawn" | "fork",
  entry: URL,
  options?: WorkerOptions,
): Promise<Worker> {
  let entryId: number;
  try {
    entryId = resolveWorkerEntryId(entry);
  } catch (error: unknown) {
    return Promise.reject(error);
  }
  return concurrencyChannel
    .callAsync<{ readonly workerId: number }>(mode === "spawn" ? "worker_spawn" : "worker_fork", {
      entryId,
      args: options?.args ?? [],
    })
    .then((launchResponse) => {
      const workerId = launchResponse.workerId;
      const exitListeners: ListenerRegistry<WorkerExitHandler> = createListenerRegistry();
      let isDisposed = false;
      const drainWorkerEvents = createWorkerEventDrainer(
        workerId,
        options?.onMessage,
        exitListeners,
      );

      workerEventDrainers.set(workerId, drainWorkerEvents);
      // Drain immediately in case the worker exited before registration completed.
      drainWorkerEvents();

      return {
        get disposed(): boolean {
          return isDisposed;
        },
        onExit(handler: WorkerExitHandler): Disposable {
          return exitListeners.add(handler);
        },
        postMessage(message: unknown, postOptions?: PostMessageOptions): void {
          const encoded = __ttunlov_runtime_concurrency_bridge.encode(
            message,
            postOptions?.transfer,
          );
          concurrencyChannel.call<unknown>("worker_post_to_child", {
            workerId,
            envelope: encoded,
          });
        },
        [Symbol.asyncDispose](): Promise<void> {
          if (!isDisposed) {
            isDisposed = true;
            workerEventDrainers.delete(workerId);
            return concurrencyChannel
              .callAsync<unknown>("worker_terminate", { workerId })
              .then(() => {
                drainWorkerEvents();
              });
          }
          return Promise.resolve();
        },
      };
    });
}

/**
 * Spawns a dedicated OS thread with its own heap and event loop running
 * `entry`. `exit(code)` inside the worker ends only that thread and delivers
 * `code` to `worker.onExit`.
 *
 * @param entry Written as `new URL("<specifier>", import.meta.url)` pointing to
 *   a local `.ts`, `.svelte.ts`, or `.js` module with an explicit extension.
 * @param options Optional startup `args` and `onMessage` handler.
 * @returns Promise resolving to a `Worker` handle.
 * @throws `WorkerSpawnError` When thread creation or channel setup fails.
 * @supports native
 *
 * @example
 * ```ts
 * import { spawn } from "ttunlov:runtime/concurrency";
 *
 * const { promise: threadExit, resolve } = Promise.withResolvers<number>();
 *
 * await using threadWorker = await spawn(new URL("./double_worker.ts", import.meta.url), {
 *   args: ["thread-worker"],
 *   onMessage(msg: unknown) {
 *     console.log("Thread worker message:", msg);
 *   },
 * });
 *
 * using exitSub = threadWorker.onExit((code: number) => {
 *   resolve(code);
 * });
 *
 * const input = new Uint8Array([2, 4, 6, 8]);
 * threadWorker.postMessage(input, { transfer: [input.buffer] });
 * console.log(`Thread worker exited with ${await threadExit} (subDisposed=${exitSub.disposed})`);
 * ```
 */
export function spawn(entry: URL, options?: WorkerOptions): Promise<Worker> {
  return createWorkerHandle("spawn", entry, options);
}

/**
 * Spawns an isolated child OS process running `entry` over IPC. Transferred
 * `MessagePort`s cross process boundaries, and `BroadcastChannel` routes
 * across the entire process tree.
 *
 * @param entry Written as `new URL("<specifier>", import.meta.url)` pointing to
 *   a local `.ts`, `.svelte.ts`, or `.js` module with an explicit extension.
 * @param options Optional startup `args` and `onMessage` handler.
 * @returns Promise resolving to a `Worker` handle.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`). Never falls back to `spawn()`.
 * @throws `WorkerSpawnError` When process creation or IPC setup fails.
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { fork } from "ttunlov:runtime/concurrency";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 *
 * try {
 *   const { promise: procExit, resolve } = Promise.withResolvers<number>();
 *
 *   await using procWorker = await fork(new URL("./double_worker.ts", import.meta.url), {
 *     args: ["proc-worker"],
 *     onMessage(msg: unknown) {
 *       console.log("Forked worker message:", msg);
 *     },
 *   });
 *
 *   using exitSub = procWorker.onExit((code: number) => {
 *     resolve(code);
 *   });
 *
 *   procWorker.postMessage(new Uint8Array([1, 3, 5]));
 *   console.log(`Forked worker exited with ${await procExit} (subDisposed=${exitSub.disposed})`);
 * } catch (error: unknown) {
 *   if (error instanceof UnsupportedPlatformError) {
 *     console.log("fork() is unavailable on mobile platforms.");
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export function fork(entry: URL, options?: WorkerOptions): Promise<Worker> {
  return createWorkerHandle("fork", entry, options);
}

const workerMessageListeners: ListenerRegistry<WorkerMessageHandler> = createListenerRegistry();

function drainChildMessages(): void {
  if (workerMessageListeners.size() === 0) {
    return;
  }
  const response = concurrencyChannel.call<{ readonly messages: readonly string[] }>(
    "child_poll_messages",
    {},
  );
  for (let messageIndex = 0; messageIndex < response.messages.length; messageIndex += 1) {
    const rawMessage = response.messages[messageIndex];
    if (rawMessage === undefined) {
      continue;
    }
    const decoded = __ttunlov_runtime_concurrency_bridge.decode(rawMessage);
    workerMessageListeners.notify(decoded);
  }
}

__ttunlov_runtime_concurrency_bridge.setChildWake(drainChildMessages);

/**
 * Subscribes inside a worker to messages sent by the parent via
 * `worker.postMessage()`.
 *
 * @param handler Invoked per incoming message.
 * @returns `Disposable` subscription.
 * @throws `NotInWorkerError` When called synchronously on the main runtime (`isWorker === false`).
 * @supports native
 *
 * @example
 * ```ts
 * import { isWorker, onMessage, postMessage } from "ttunlov:runtime/concurrency";
 * import { exit } from "ttunlov:runtime/lifecycle";
 *
 * if (isWorker) {
 *   const sub = onMessage((incoming: unknown) => {
 *     if (incoming instanceof Uint8Array) {
 *       const doubled = new Uint8Array(incoming.length);
 *       for (let i = 0; i < incoming.length; i += 1) {
 *         doubled[i] = (incoming[i] ?? 0) * 2;
 *       }
 *       postMessage({ result: doubled }, { transfer: [doubled.buffer] });
 *       sub[Symbol.dispose]();
 *       exit(0);
 *     }
 *   });
 * }
 * ```
 */
export function onMessage(handler: WorkerMessageHandler): Disposable {
  if (!isWorker) {
    throw new NotInWorkerError("onMessage() can only be called inside a worker");
  }
  const wasEmpty = workerMessageListeners.size() === 0;
  const subscription = workerMessageListeners.add(handler);
  if (wasEmpty) {
    concurrencyChannel.call<unknown>("child_set_keep_alive", { active: true });
  }
  drainChildMessages();
  return __ttunlov_create_disposable((): void => {
    subscription[Symbol.dispose]();
    if (workerMessageListeners.size() === 0) {
      concurrencyChannel.call<unknown>("child_set_keep_alive", { active: false });
    }
  });
}

/**
 * Sends a message from a worker to the parent's `WorkerOptions.onMessage`
 * handler.
 *
 * @param message Structured-clonable payload.
 * @param options Optional `Transferable` ownership list.
 * @throws `NotInWorkerError` When called synchronously on the main runtime (`isWorker === false`).
 * @supports native
 *
 * @example
 * ```ts
 * import { isWorker, postMessage } from "ttunlov:runtime/concurrency";
 *
 * if (isWorker) {
 *   const result = new Uint8Array([10, 20, 30]);
 *   postMessage({ status: "ready", result }, { transfer: [result.buffer] });
 * }
 * ```
 */
export function postMessage(message: unknown, options?: PostMessageOptions): void {
  if (!isWorker) {
    throw new NotInWorkerError("postMessage() can only be called inside a worker");
  }
  const encoded = __ttunlov_runtime_concurrency_bridge.encode(message, options?.transfer);
  concurrencyChannel.call<unknown>("child_post_to_parent", { envelope: encoded });
}
