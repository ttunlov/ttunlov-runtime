/**
 * `ttunlov:concurrency/_internal/bridge`: Shared native concurrency bridge
 * contracts and host RPC channel factory for `ttunlov:concurrency/*`.
 *
 * @module
 * @internal
 */
import { WorkerSpawnError } from "ttunlov:concurrency/errors";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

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
