/**
 * `ttunlov:shared/errors`: Provides shared `Error` subclasses used across standard library modules.
 */

/**
 * Thrown or rejected when a `ttunlov:*` capability is unsupported by the host
 * OS or thread context.
 *
 * | Module                        | API                                        | Delivery                | Triggering Platform / Context                                                                                                                                                                                    |
 * | :---------------------------- | :----------------------------------------- | :---------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
 * | `ttunlov:runtime/lifecycle`   | `onSignal(signal, handler)`                | Thrown synchronously    | Always on `android` and `ios`, inside `spawn()` worker threads (`isWorker === true`), on `macos`/`linux` for `SIGNAL.SIGBREAK`, and on `windows` for `SIGNAL.SIGHUP`, `SIGNAL.SIGUSR1`, and `SIGNAL.SIGUSR2`. |
 * | `ttunlov:runtime/concurrency` | `fork(entry, options?)`                    | Rejected asynchronously | Always on `android` and `ios`.                                                                                                                                                                                   |
 * | `ttunlov:runtime/process`     | `getPriority(pid?)`, `setPriority(...)`    | Thrown synchronously    | Always on `android` and `ios`.                                                                                                                                                                                   |
 * | `ttunlov:runtime/process`     | `getUmask()`, `setUmask(mask)`             | Thrown synchronously    | Always on non-Unix platforms (`windows`, `android`, and `ios`).                                                                                                                                                  |
 * | `ttunlov:io/ffi`              | `openLibrary()`, `createCallback()`, etc.  | Thrown synchronously    | Always on `android` and `ios`.                                                                                                                                                                                   |
 * | `ttunlov:io/shell`            | `spawn(command, options?)`, `exec(...)`    | Thrown / rejected       | Always on `android` and `ios`.                                                                                                                                                                                   |
 * | `ttunlov:io/filesystem`       | `setPermissions(path, mode)`               | Rejected asynchronously | Always on `windows`, `android`, and `ios`.                                                                                                                                                                       |
 * | `ttunlov:app/menu`             | `setApplicationMenu(menu)`                 | Rejected asynchronously | Always on `android` and `ios` (and unavailable in `spawn()` worker threads).                                                                                                                                     |
 * | `ttunlov:app/menu`             | `showContextMenu(window, menu, position?)` | Rejected asynchronously | Always on `android` and `ios`.                                                                                                                                                                                   |
 * | `ttunlov:app/tray`             | `createTrayIcon(options)`                  | Rejected asynchronously | Always on `android` and `ios`.                                                                                                                                                                                   |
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
 *     console.log("Received SIGHUP; reloading runtime configuration.");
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
 * import type { Worker } from "ttunlov:runtime/concurrency";
 * import { readText } from "ttunlov:io/filesystem";
 * import { USER_DIRECTORIES } from "ttunlov:platform/path";
 * import { fork, spawn } from "ttunlov:runtime/concurrency";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 *
 * async function launchIsolatedWorker(): Promise<Worker> {
 *   try {
 *     return await fork(new URL("./worker.ts", import.meta.url), {
 *       args: ["isolated-process"],
 *     });
 *   } catch (error: unknown) {
 *     if (error instanceof UnsupportedPlatformError) {
 *       return await spawn(new URL("./worker.ts", import.meta.url), {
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
   * @param message Diagnostic naming the API and platform constraint.
   * @param options Standard `ErrorOptions` (`{ readonly cause?: unknown }`).
   * @default ""
   */
  constructor(message = "", options?: ErrorOptions | undefined) {
    super(message, options);
    this.name = "UnsupportedPlatformError";
    if (
      options !== undefined &&
      options !== null &&
      typeof options === "object" &&
      "cause" in options &&
      this.cause === undefined
    ) {
      this.cause = options.cause;
    }
  }
}
