/**
 * Shared native concurrency bridge, worker types, errors, and lifecycle helpers
 * backing `ttunlov:concurrency/threads`, `ttunlov:concurrency/processes`, and
 * `ttunlov:concurrency/workers`.
 *
 * @module
 * @internal
 */
import type {
  PostMessageOptions,
  Worker,
  WorkerExitHandler,
  WorkerMessageHandler,
  WorkerOptions,
} from "ttunlov:concurrency/types";
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import { WorkerSpawnError } from "ttunlov:concurrency/errors";
import { decodeChannelPayload, encodeChannelPayload } from "ttunlov:runtime/_channels/operations";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";
import { createListenerRegistry } from "ttunlov:shared/listeners";

/** Native host bridge contract backing `ttunlov:concurrency/*`. */
export interface ConcurrencyClosureBridge {
  readonly call: (operation: string, payloadJSON: string) => string;
  readonly isWorker: () => boolean;
  readonly setChildWake: (handler: () => void) => void;
  readonly setWorkerWake: (handler: (workerId: number) => void) => void;
}

/** Host RPC channel contract for concurrency operations. */
export interface ConcurrencyHostChannel {
  readonly call: (operation: string, payload?: Readonly<Record<string, unknown>>) => unknown;
  readonly callAsync: <Response>(
    operation: string,
    payload?: Readonly<Record<string, unknown>>,
  ) => Promise<Response>;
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

interface WorkerPollResponse {
  readonly messages: readonly string[];
  readonly exited: boolean;
  readonly exitCode: number;
}

function isWorkerPollResponse(value: unknown): value is WorkerPollResponse {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const messages: unknown = Reflect.get(value, "messages");
  const exited: unknown = Reflect.get(value, "exited");
  const exitCode: unknown = Reflect.get(value, "exitCode");
  return Array.isArray(messages) && typeof exited === "boolean" && typeof exitCode === "number";
}

function createWorkerEventDrainer(
  channel: ConcurrencyHostChannel,
  onExited: () => void,
  workerId: number,
  messageHandler: WorkerMessageHandler | undefined,
  exitListeners: Readonly<ListenerRegistry<WorkerExitHandler>>,
): () => void {
  let hasExited = false;
  return function drainWorkerEvents(): void {
    const rawResponse: unknown = channel.call("worker_poll", { workerId });
    if (!isWorkerPollResponse(rawResponse)) {
      throw new WorkerSpawnError("Invalid worker_poll response from native bridge");
    }
    const response = rawResponse;
    for (let messageIndex = 0; messageIndex < response.messages.length; messageIndex += 1) {
      const rawMessage = response.messages[messageIndex];
      if (rawMessage !== undefined && messageHandler !== undefined) {
        const decoded = decodeChannelPayload(rawMessage);
        void messageHandler(decoded);
      }
    }
    if (response.exited && !hasExited) {
      hasExited = true;
      onExited();
      exitListeners.notify(response.exitCode);
    }
  };
}

async function createWorkerHandle(
  channel: ConcurrencyHostChannel,
  registerDrainer: (workerId: number, drain: () => void) => () => void,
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
  let unregisterDrainer: (() => void) | undefined;
  const drainWorkerEvents = createWorkerEventDrainer(
    channel,
    () => {
      unregisterDrainer?.();
    },
    workerId,
    options?.onMessage,
    exitListeners,
  );

  unregisterDrainer = registerDrainer(workerId, drainWorkerEvents);
  // Drain immediately in case the worker exited before registration completed.
  drainWorkerEvents();

  return {
    get disposed(): boolean {
      return isDisposed;
    },
    onExit: (handler: WorkerExitHandler) => exitListeners.add(handler),
    postMessage(message: unknown, postOptions?: PostMessageOptions): void {
      const encoded = encodeChannelPayload(message, postOptions?.transfer);
      channel.call("worker_post_to_child", {
        workerId,
        envelope: encoded,
      });
    },
    async [Symbol.asyncDispose](): Promise<void> {
      if (!isDisposed) {
        isDisposed = true;
        unregisterDrainer?.();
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
  function registerDrainer(workerId: number, drain: () => void): () => void {
    workerEventDrainers.set(workerId, drain);
    return (): void => {
      workerEventDrainers.delete(workerId);
    };
  }
  bridge.setWorkerWake(function wakeWorker(workerId: number): void {
    const drainer = workerEventDrainers.get(workerId);
    if (drainer !== undefined) {
      drainer();
    }
  });
  return function launchWorker(entry: URL, options?: WorkerOptions): Promise<Worker> {
    return createWorkerHandle(channel, registerDrainer, launchOperation, entry, options);
  };
}
