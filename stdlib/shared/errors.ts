/**
 * `ttunlov:shared/errors`: Provides shared `Error` subclasses used across standard library modules.
 *
 * @module
 */

/**
 * Thrown or rejected when a capability is unsupported by the current platform
 * or execution context.
 *
 * Inherited `Error` properties:
 * - `cause?: unknown`: Underlying cause when `options?.cause` is provided.
 * - `message: string`: Diagnostic message.
 * - `name: string`: Always `"UnsupportedPlatformError"`.
 * - `stack?: string`: Error stack trace.
 *
 * @example
 * ```ts
 * // Handling synchronous throws
 * import { onSignal, SIGNAL } from "ttunlov:runtime/lifecycle";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 *
 * try {
 *   using reloadSub = onSignal(SIGNAL.SIGHUP, () => {
 *     console.log("Received SIGHUP, reloading runtime configuration.");
 *   });
 *   console.log(`SIGHUP listener registered (disposed=${reloadSub.disposed})`);
 * } catch (error: unknown) {
 *   if (error instanceof UnsupportedPlatformError) {
 *     console.log(`Skipping SIGHUP registration: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 *
 * @example
 * ```ts
 * // Handling asynchronous rejections with fallback
 * import type { Worker } from "ttunlov:concurrency/workers";
 * import { forkModule } from "ttunlov:concurrency/processes";
 * import { spawnModule } from "ttunlov:concurrency/threads";
 * import { readText } from "ttunlov:io/filesystem";
 * import { USER_DIRECTORIES } from "ttunlov:platform/path";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 *
 * async function launchIsolatedWorker(): Promise<Worker> {
 *   try {
 *     return await forkModule(new URL("./worker.ts", import.meta.url), {
 *       args: ["isolated-process"],
 *     });
 *   } catch (error: unknown) {
 *     if (error instanceof UnsupportedPlatformError) {
 *       return await spawnModule(new URL("./worker.ts", import.meta.url), {
 *         args: ["fallback-thread"],
 *       });
 *     }
 *     throw error;
 *   }
 * }
 *
 * async function resolveExportDirectory(): Promise<FileSystemDirectoryHandle> {
 *   try {
 *     return await navigator.storage.getDirectory();
 *   } catch (error: unknown) {
 *     if (error instanceof UnsupportedPlatformError) {
 *       return await showDirectoryPicker();
 *     }
 *     throw error;
 *   }
 * }
 *
 * await using worker = await launchIsolatedWorker();
 * const exportDir = await resolveExportDirectory();
 * console.log(`Worker ready (disposed=${worker.disposed}), export folder: ${exportDir.name}`);
 * ```
 *
 * @example
 * ```ts
 * // Constructing `UnsupportedPlatformError` with `cause`
 * import { setPermissions } from "ttunlov:io/filesystem";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 *
 * async function markExecutable(targetPath: string): Promise<void> {
 *   try {
 *     await setPermissions(targetPath, 0o755);
 *   } catch (error: unknown) {
 *     if (error instanceof UnsupportedPlatformError) {
 *       throw new UnsupportedPlatformError(
 *         `File permissions cannot be modified for "${targetPath}" on this platform`,
 *         { cause: error },
 *       );
 *     }
 *     throw error;
 *   }
 * }
 *
 * try {
 *   await markExecutable("./app");
 * } catch (error: unknown) {
 *   if (error instanceof UnsupportedPlatformError) {
 *     console.warn(`${error.name}: ${error.message}`);
 *   }
 * }
 * ```
 */
export class UnsupportedPlatformError extends Error {
  /**
   * Creates a new `UnsupportedPlatformError` with
   * `name === "UnsupportedPlatformError"`.
   *
   * @param message Diagnostic naming the API and platform constraint (defaults to `""`).
   * @param options Standard `ErrorOptions` (`{ readonly cause?: unknown }`).
   */
  constructor(message = "", options?: ErrorOptions | undefined) {
    super(message, options);
    this.name = "UnsupportedPlatformError";
  }
}
