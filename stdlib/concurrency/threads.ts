/**
 * `ttunlov:concurrency/threads`: Spawns dedicated OS worker threads running
 * statically bundled entry points with structured-clone message passing.
 *
 * @module
 */
import type {
  ConcurrencyClosureBridge,
  Worker,
  WorkerOptions,
} from "ttunlov:concurrency/_internal";
import { createWorkerLauncher } from "ttunlov:concurrency/_internal";

export { WorkerSpawnError } from "ttunlov:concurrency/_internal";
export type {
  PostMessageOptions,
  Worker,
  WorkerExitHandler,
  WorkerMessageHandler,
  WorkerOptions,
} from "ttunlov:concurrency/_internal";

declare const $ttunlov_concurrency_threads_bridge: ConcurrencyClosureBridge;

const launchThreadWorker = createWorkerLauncher(
  $ttunlov_concurrency_threads_bridge,
  "worker_spawn",
);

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
 * import { spawn } from "ttunlov:concurrency/threads";
 *
 * const { promise: threadExit, resolve } = Promise.withResolvers<number>();
 *
 * await using threadWorker = await spawn(new URL("./double_worker.ts", import.meta.url), {
 *   args: ["thread-worker"],
 *   onMessage(message: unknown) {
 *     console.log("Thread worker message:", message);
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
  return launchThreadWorker(entry, options);
}
