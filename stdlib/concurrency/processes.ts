/**
 * `ttunlov:concurrency/processes`: Spawns isolated desktop child OS processes
 * running statically bundled entry points over IPC.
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

declare const $ttunlov_concurrency_processes_bridge: ConcurrencyClosureBridge;

const launchProcessWorker = createWorkerLauncher(
  $ttunlov_concurrency_processes_bridge,
  "worker_fork",
);

/**
 * Spawns an isolated child OS process running `entry` over IPC. Transferred
 * `Channel`s and `MessagePort`s cross process boundaries, and `Broadcast` /
 * `BroadcastChannel` routes across the entire process tree.
 *
 * @param entry Written as `new URL("<specifier>", import.meta.url)` pointing to
 *   a local `.ts`, `.svelte.ts`, or `.js` module with an explicit extension.
 * @param options Optional startup `args` and `onMessage` handler.
 * @returns Promise resolving to a `Worker` handle.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`). Never falls back to `spawnModule()`.
 * @throws `WorkerSpawnError` When process creation or IPC setup fails.
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { forkModule } from "ttunlov:concurrency/processes";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 *
 * try {
 *   const { promise: processExit, resolve } = Promise.withResolvers<number>();
 *
 *   await using processWorker = await forkModule(new URL("./double_worker.ts", import.meta.url), {
 *     args: ["proc-worker"],
 *     onMessage(message: unknown) {
 *       console.log("Forked worker message:", message);
 *     },
 *   });
 *
 *   using exitSub = processWorker.onExit((code: number) => {
 *     resolve(code);
 *   });
 *
 *   processWorker.postMessage(new Uint8Array([1, 3, 5]));
 *   console.log(`Forked worker exited with ${await processExit} (subDisposed=${exitSub.disposed})`);
 * } catch (error: unknown) {
 *   if (error instanceof UnsupportedPlatformError) {
 *     console.log("forkModule() is unavailable on mobile platforms.");
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export function forkModule(entry: URL, options?: WorkerOptions): Promise<Worker> {
  return launchProcessWorker(entry, options);
}

/**
 * Spawns an isolated child OS process executing an inline entry function over
 * IPC. The compiler extracts `entry` into a static worker entry at build time:
 * top-level `import`s from the enclosing module and standard globals work
 * automatically, while capturing outer lexical variables is rejected at compile
 * time.
 *
 * @param entry Inline zero-argument worker function (`() => void | Promise<void>`).
 * @param options Optional startup `args` and `onMessage` handler.
 * @returns Promise resolving to a `Worker` handle.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`). Never falls back to `spawnFunction()`.
 * @throws `WorkerSpawnError` When process creation or IPC setup fails.
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { forkFunction } from "ttunlov:concurrency/processes";
 * import { onMessage, postMessage } from "ttunlov:concurrency/workers";
 * import { exit } from "ttunlov:runtime/lifecycle";
 *
 * await using processWorker = await forkFunction(
 *   () => {
 *     onMessage((message: unknown) => {
 *       postMessage(`echo:${String(message)}`);
 *       exit(0);
 *     });
 *   },
 *   {
 *     onMessage(reply: unknown) {
 *       console.log("Forked worker replied:", reply);
 *     },
 *   },
 * );
 *
 * processWorker.postMessage("hello");
 * ```
 */
export function forkFunction(
  entry: () => void | Promise<void>,
  options?: WorkerOptions,
): Promise<Worker> {
  return launchProcessWorker(entry as unknown as URL, options);
}
