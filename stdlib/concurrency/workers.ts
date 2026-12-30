/**
 * `ttunlov:concurrency/workers`: Worker-side runtime API (`isWorker`,
 * `onMessage`, `postMessage`) and shared worker types for threads and child
 * processes.
 *
 * @module
 */
import type {
  ConcurrencyClosureBridge,
  ConcurrencyHostChannel,
  PostMessageOptions,
  WorkerMessageHandler,
} from "ttunlov:concurrency/_internal";
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import type { Disposable } from "ttunlov:shared/types";
import { createConcurrencyChannel } from "ttunlov:concurrency/_internal";
import { decodeChannelPayload, encodeChannelPayload } from "ttunlov:runtime/_channels/operations";
import { createListenerRegistry } from "ttunlov:shared/listeners";

declare const $ttunlov_concurrency_processes_bridge: ConcurrencyClosureBridge | undefined;
declare const $ttunlov_concurrency_threads_bridge: ConcurrencyClosureBridge | undefined;

export { WorkerSpawnError } from "ttunlov:concurrency/_internal";
export type {
  PostMessageOptions,
  Worker,
  WorkerExitHandler,
  WorkerMessageHandler,
  WorkerOptions,
} from "ttunlov:concurrency/_internal";

/**
 * Thrown synchronously when worker-side `postMessage()` or `onMessage()` is
 * called on the main runtime (`isWorker === false`).
 *
 * Inherited `Error` properties: `cause`, `message`, `name` (always
 * `"NotInWorkerError"`), and `stack`.
 *
 * @example
 * ```ts
 * import { isWorker, NotInWorkerError, postMessage } from "ttunlov:concurrency/workers";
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
  public constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "NotInWorkerError";
  }
}

function resolveActiveChildBridge(): ConcurrencyClosureBridge | undefined {
  if (
    typeof $ttunlov_concurrency_processes_bridge !== "undefined" &&
    $ttunlov_concurrency_processes_bridge.isWorker()
  ) {
    return $ttunlov_concurrency_processes_bridge;
  }
  if (
    typeof $ttunlov_concurrency_threads_bridge !== "undefined" &&
    $ttunlov_concurrency_threads_bridge.isWorker()
  ) {
    return $ttunlov_concurrency_threads_bridge;
  }
  return undefined;
}

const activeChildBridge: ConcurrencyClosureBridge | undefined = resolveActiveChildBridge();
const activeChildChannel: ConcurrencyHostChannel | undefined =
  activeChildBridge === undefined ? undefined : createConcurrencyChannel(activeChildBridge);

/**
 * `true` inside a `spawnModule()` thread or `forkModule()` child process, `false` on the
 * main runtime.
 *
 * @example
 * ```ts
 * import { isWorker } from "ttunlov:concurrency/workers";
 *
 * console.log(`Running in worker: ${isWorker}`);
 * ```
 */
export const isWorker: boolean = activeChildBridge !== undefined;

const workerMessageListeners: ListenerRegistry<WorkerMessageHandler> = createListenerRegistry(
  () => {
    activeChildChannel?.call<unknown>("child_set_keep_alive", { active: true });
    return (): void => {
      activeChildChannel?.call<unknown>("child_set_keep_alive", { active: false });
    };
  },
);

function drainChildMessages(): void {
  if (activeChildChannel === undefined || workerMessageListeners.size() === 0) {
    return;
  }
  const response = activeChildChannel.call<{ readonly messages: readonly string[] }>(
    "child_poll_messages",
    {},
  );
  for (let messageIndex = 0; messageIndex < response.messages.length; messageIndex += 1) {
    const rawMessage = response.messages[messageIndex];
    if (rawMessage === undefined) {
      continue;
    }
    const decoded = decodeChannelPayload(rawMessage);
    workerMessageListeners.notify(decoded);
  }
}

if (activeChildBridge !== undefined) {
  activeChildBridge.setChildWake(drainChildMessages);
}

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
 * import { isWorker, onMessage, postMessage } from "ttunlov:concurrency/workers";
 * import { exit } from "ttunlov:runtime/lifecycle";
 *
 * if (isWorker) {
 *   const subscription = onMessage((incoming: unknown) => {
 *     if (incoming instanceof Uint8Array) {
 *       const doubled = new Uint8Array(incoming.length);
 *       for (let index = 0; index < incoming.length; index += 1) {
 *         doubled[index] = (incoming[index] ?? 0) * 2;
 *       }
 *       postMessage({ result: doubled }, { transfer: [doubled.buffer] });
 *       subscription[Symbol.dispose]();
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
  const subscription = workerMessageListeners.add(handler);
  drainChildMessages();
  return subscription;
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
 * import { isWorker, postMessage } from "ttunlov:concurrency/workers";
 *
 * if (isWorker) {
 *   const result = new Uint8Array([10, 20, 30]);
 *   postMessage({ status: "ready", result }, { transfer: [result.buffer] });
 * }
 * ```
 */
export function postMessage(message: unknown, options?: PostMessageOptions): void {
  if (!isWorker || activeChildChannel === undefined) {
    throw new NotInWorkerError("postMessage() can only be called inside a worker");
  }
  const encoded = encodeChannelPayload(message, options?.transfer);
  activeChildChannel.call<unknown>("child_post_to_parent", { envelope: encoded });
}
