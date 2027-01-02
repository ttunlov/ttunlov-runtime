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
} from "ttunlov:concurrency/_internal/bridge";
import type { PostMessageOptions, WorkerMessageHandler } from "ttunlov:concurrency/types";
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import type { Disposable } from "ttunlov:shared/types";
import { createConcurrencyChannel } from "ttunlov:concurrency/_internal/bridge";
import { NotInWorkerError } from "ttunlov:concurrency/errors";
import { decodeChannelPayload, encodeChannelPayload } from "ttunlov:runtime/_channels/operations";
import { createListenerRegistry } from "ttunlov:shared/listeners";

declare const $ttunlov_concurrency_processes_bridge: ConcurrencyClosureBridge | undefined;
declare const $ttunlov_concurrency_threads_bridge: ConcurrencyClosureBridge | undefined;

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
    activeChildChannel?.call("child_set_keep_alive", { active: true });
    return (): void => {
      activeChildChannel?.call("child_set_keep_alive", { active: false });
    };
  },
);

function drainChildMessages(): void {
  if (activeChildChannel === undefined || workerMessageListeners.size() === 0) {
    return;
  }
  const rawResponse: unknown = activeChildChannel.call("child_poll_messages", {});
  const messages: unknown =
    typeof rawResponse === "object" && rawResponse !== null
      ? Reflect.get(rawResponse, "messages")
      : undefined;
  if (!Array.isArray(messages)) {
    return;
  }
  for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
    const rawMessage: unknown = messages[messageIndex];
    if (typeof rawMessage !== "string") {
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
  activeChildChannel.call("child_post_to_parent", { envelope: encoded });
}
