/**
 * Shared native concurrency bridge, worker types, errors, and lifecycle helpers
 * backing `ttunlov:concurrency/threads`, `ttunlov:concurrency/processes`, and
 * `ttunlov:concurrency/workers`.
 *
 * @module
 * @internal
 */
import type { PostMessageOptions } from "ttunlov:runtime/_channels/types";
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import type { AsyncDisposable, Disposable } from "ttunlov:shared/types";
import { decodeChannelPayload, encodeChannelPayload } from "ttunlov:runtime/_channels/operations";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";
import { createListenerRegistry } from "ttunlov:shared/listeners";

export type { PostMessageOptions } from "ttunlov:runtime/_channels/types";

/** Native host bridge contract backing `ttunlov:concurrency/*`. */
export interface ConcurrencyClosureBridge {
  call(operation: string, payloadJSON: string): string;
  isWorker(): boolean;
  setChildWake(handler: () => void): void;
  setWorkerWake(handler: (workerId: number) => void): void;
}

/** Host RPC channel contract for concurrency operations. */
export interface ConcurrencyHostChannel {
  call<Response>(operation: string, payload?: Readonly<Record<string, unknown>>): Response;
  callAsync<Response>(
    operation: string,
    payload?: Readonly<Record<string, unknown>>,
  ): Promise<Response>;
}

/**
 * Rejected by `spawnModule()` or `forkModule()` if thread creation, process launch, or IPC
 * setup fails.
 *
 * Inherited `Error` properties: `cause`, `message`, `name` (always
 * `"WorkerSpawnError"`), and `stack`.
 *
 * @example
 * ```ts
 * import { spawnModule, WorkerSpawnError } from "ttunlov:concurrency/threads";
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
  public constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "WorkerSpawnError";
  }
}

/**
 * Exit callback for `Worker.onExit()`.
 *
 * @param exitCode Numeric exit status reported by the worker.
 *
 * @example
 * ```ts
 * import type { WorkerExitHandler } from "ttunlov:concurrency/workers";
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
 * import type { WorkerMessageHandler } from "ttunlov:concurrency/workers";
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
 * import { spawnModule, type Worker } from "ttunlov:concurrency/threads";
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
  onExit(handler: WorkerExitHandler): Disposable;
  /**
   * Sends a structured-cloned message (with optional `Transferable` list) to
   * the worker.
   *
   * @param message Structured-clonable payload to send.
   * @param options Optional transfer list for zero-copy ownership transfer.
   */
  postMessage(message: unknown, options?: PostMessageOptions): void;
}

/**
 * Options for `spawn()` and `fork()`.
 *
 * @example
 * ```ts
 * import type { WorkerOptions } from "ttunlov:concurrency/workers";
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

/** Creates a typed host RPC channel bound to a concurrency native bridge. */
export function createConcurrencyChannel(bridge: ConcurrencyClosureBridge): ConcurrencyHostChannel {
  return $ttunlov_create_host_channel(bridge, {
    defaultErrorName: "WorkerSpawnError",
    errorConstructors: {
      UnsupportedPlatformError,
      WorkerSpawnError,
    },
  });
}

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
  channel: ConcurrencyHostChannel,
  workerEventDrainers: Map<number, () => void>,
  workerId: number,
  messageHandler: WorkerMessageHandler | undefined,
  exitListeners: ListenerRegistry<WorkerExitHandler>,
): () => void {
  let hasExited = false;
  return function drainWorkerEvents(): void {
    const response = channel.call<{
      readonly messages: readonly string[];
      readonly exited: boolean;
      readonly exitCode: number;
    }>("worker_poll", { workerId });
    for (let messageIndex = 0; messageIndex < response.messages.length; messageIndex += 1) {
      const rawMessage = response.messages[messageIndex];
      if (rawMessage !== undefined && messageHandler !== undefined) {
        const decoded = decodeChannelPayload(rawMessage);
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

async function createWorkerHandle(
  channel: ConcurrencyHostChannel,
  workerEventDrainers: Map<number, () => void>,
  launchOperation: "worker_spawn" | "worker_fork",
  entry: URL,
  options?: WorkerOptions,
): Promise<Worker> {
  const entryId = resolveWorkerEntryId(entry);
  const launchResponse = await channel.callAsync<{ readonly workerId: number }>(launchOperation, {
    entryId,
    args: options?.args ?? [],
  });
  const workerId = launchResponse.workerId;
  const exitListeners: ListenerRegistry<WorkerExitHandler> = createListenerRegistry();
  let isDisposed = false;
  const drainWorkerEvents = createWorkerEventDrainer(
    channel,
    workerEventDrainers,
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
    onExit: exitListeners.add,
    postMessage(message: unknown, postOptions?: PostMessageOptions): void {
      const encoded = encodeChannelPayload(message, postOptions?.transfer);
      channel.call<unknown>("worker_post_to_child", {
        workerId,
        envelope: encoded,
      });
    },
    async [Symbol.asyncDispose](): Promise<void> {
      if (!isDisposed) {
        isDisposed = true;
        workerEventDrainers.delete(workerId);
        await channel.callAsync<unknown>("worker_terminate", { workerId });
        drainWorkerEvents();
      }
    },
  };
}

/**
 * Creates a worker launcher bound to a dedicated thread or process native
 * bridge so unused concurrency backends remain tree-shakeable.
 */
export function createWorkerLauncher(
  bridge: ConcurrencyClosureBridge,
  launchOperation: "worker_spawn" | "worker_fork",
): (entry: URL, options?: WorkerOptions) => Promise<Worker> {
  const channel = createConcurrencyChannel(bridge);
  const workerEventDrainers = new Map<number, () => void>();
  bridge.setWorkerWake(function wakeWorker(workerId: number): void {
    const drainer = workerEventDrainers.get(workerId);
    if (drainer !== undefined) {
      drainer();
    }
  });
  return function launchWorker(entry: URL, options?: WorkerOptions): Promise<Worker> {
    return createWorkerHandle(channel, workerEventDrainers, launchOperation, entry, options);
  };
}
