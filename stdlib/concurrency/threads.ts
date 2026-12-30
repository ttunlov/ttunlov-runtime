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
 * import { spawnModule } from "ttunlov:concurrency/threads";
 *
 * const { promise: threadExit, resolve } = Promise.withResolvers<number>();
 *
 * await using threadWorker = await spawnModule(new URL("./double_worker.ts", import.meta.url), {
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
export function spawnModule(entry: URL, options?: WorkerOptions): Promise<Worker> {
  return launchThreadWorker(entry, options);
}

/**
 * Spawns a dedicated OS thread executing an inline entry function. The
 * compiler extracts `entry` into a static worker entry at build time: top-level
 * `import`s from the enclosing module and standard globals work automatically,
 * while capturing outer lexical variables is rejected at compile time.
 *
 * @param entry Inline zero-argument worker function (`() => void | Promise<void>`).
 * @param options Optional startup `args` and `onMessage` handler.
 * @returns Promise resolving to a `Worker` handle.
 * @throws `WorkerSpawnError` When thread creation or channel setup fails.
 * @supports native
 *
 * @example
 * ```ts
 * import { createWorkerPool } from "ttunlov:concurrency/pool";
 * import { spawnFunction } from "ttunlov:concurrency/threads";
 * import { onMessage, postMessage } from "ttunlov:concurrency/workers";
 *
 * await using pool = createWorkerPool<number, number>(
 *   (workerOptions) =>
 *     spawnFunction(() => {
 *       onMessage((value: unknown) => {
 *         postMessage((value as number) * (value as number));
 *       });
 *     }, workerOptions),
 *   { concurrency: 4, idleTimeoutMilliseconds: 5_000 },
 * );
 *
 * const squares = await pool.mapAll([2, 3, 4]);
 * console.log(squares);
 * ```
 */
export function spawnFunction(
  entry: () => void | Promise<void>,
  options?: WorkerOptions,
): Promise<Worker> {
  return launchThreadWorker(entry as unknown as URL, options);
}
