/**
 * `ttunlov:runtime/process`: Reads process identity, startup arguments, executable path,
 * working directory, scheduling priority, and Unix file mode creation mask.
 */
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_runtime_process_bridge: __TtunlovHostChannelBridge;

/**
 * Thrown when a process metadata or scheduling operation fails.
 *
 * @example
 * ```ts
 * import { ProcessError, setWorkingDirectory } from "ttunlov:runtime/process";
 *
 * try {
 *   setWorkingDirectory("/nonexistent/directory");
 * } catch (error: unknown) {
 *   if (error instanceof ProcessError) {
 *     console.error(error.message);
 *   }
 * }
 * ```
 */
export class ProcessError extends Error {
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProcessError";
  }
}

/**
 * Portable process scheduling priority presets (`nice`-compatible scale from `-20` to `19`).
 *
 * @example
 * ```ts
 * import { PROCESS_PRIORITY, setPriority } from "ttunlov:runtime/process";
 *
 * setPriority(PROCESS_PRIORITY.normal);
 * ```
 */
export const PROCESS_PRIORITY = {
  low: 19,
  belowNormal: 10,
  normal: 0,
  aboveNormal: -7,
  high: -14,
  highest: -20,
} as const;

/**
 * Portable process scheduling priority preset value.
 *
 * @example
 * ```ts
 * import type { ProcessPriority } from "ttunlov:runtime/process";
 * import { PROCESS_PRIORITY } from "ttunlov:runtime/process";
 *
 * const priority: ProcessPriority = PROCESS_PRIORITY.belowNormal;
 * console.log(priority);
 * ```
 */
export type ProcessPriority = (typeof PROCESS_PRIORITY)[keyof typeof PROCESS_PRIORITY];

const runtimeProcessChannel = __ttunlov_create_host_channel(__ttunlov_runtime_process_bridge, {
  defaultErrorName: "ProcessError",
  errorConstructors: {
    Error,
    ProcessError,
    TypeError,
    UnsupportedPlatformError,
  },
});

let cachedPID: number | null = null;
let cachedArguments: readonly string[] | null = null;
let cachedExecutablePath: string | null = null;

/**
 * Returns the current operating system process identifier (`PID`).
 *
 * @returns Positive integer process ID.
 * @supports native
 *
 * @example
 * ```ts
 * import { getPID } from "ttunlov:runtime/process";
 *
 * console.log(`PID: ${getPID()}`);
 * ```
 */
export function getPID(): number {
  if (cachedPID === null) {
    cachedPID = runtimeProcessChannel.call<{ readonly pid: number }>("get_pid", {}).pid;
  }
  return cachedPID;
}

/**
 * Returns the parent process identifier (`PPID`), or `0` when unavailable.
 *
 * @returns Non-negative integer parent process ID.
 * @supports native
 *
 * @example
 * ```ts
 * import { getPPID } from "ttunlov:runtime/process";
 *
 * console.log(`PPID: ${getPPID()}`);
 * ```
 */
export function getPPID(): number {
  const response = runtimeProcessChannel.call<{ readonly ppid: number }>("get_ppid", {});
  return response.ppid;
}

/**
 * Returns a frozen array of startup arguments for the current process or worker (excluding the
 * executable path).
 *
 * @returns Frozen array of startup argument strings.
 * @supports native
 *
 * @example
 * ```ts
 * import { getArguments } from "ttunlov:runtime/process";
 *
 * const argumentsList = getArguments();
 * console.log(argumentsList.join(" "));
 * ```
 */
export function getArguments(): readonly string[] {
  if (cachedArguments === null) {
    const response = runtimeProcessChannel.call<{ readonly arguments: readonly string[] }>(
      "get_arguments",
      {},
    );
    cachedArguments = Object.freeze(response.arguments);
  }
  return cachedArguments;
}

/**
 * Returns the resolved filesystem path of the currently running executable.
 *
 * @returns Executable path string.
 * @throws `ProcessError` When the executable path cannot be determined.
 * @supports native
 *
 * @example
 * ```ts
 * import { getExecutablePath } from "ttunlov:runtime/process";
 *
 * console.log(getExecutablePath());
 * ```
 */
export function getExecutablePath(): string {
  if (cachedExecutablePath === null) {
    cachedExecutablePath = runtimeProcessChannel.call<{ readonly path: string }>(
      "get_executable_path",
      {},
    ).path;
  }
  return cachedExecutablePath;
}

/**
 * Returns the current working directory path of the host process.
 *
 * @returns Working directory path string.
 * @throws `ProcessError` When the current working directory cannot be read.
 * @supports native
 *
 * @example
 * ```ts
 * import { getWorkingDirectory } from "ttunlov:runtime/process";
 *
 * console.log(getWorkingDirectory());
 * ```
 */
export function getWorkingDirectory(): string {
  const response = runtimeProcessChannel.call<{ readonly path: string }>(
    "get_working_directory",
    {},
  );
  return response.path;
}

/**
 * Changes the current working directory of the host process.
 *
 * @param path Target directory path.
 * @throws `ProcessError` When `path` is empty, does not exist, or cannot be entered.
 * @supports native
 *
 * @example
 * ```ts
 * import { setWorkingDirectory } from "ttunlov:runtime/process";
 *
 * setWorkingDirectory("/tmp");
 * ```
 */
export function setWorkingDirectory(path: string): void {
  runtimeProcessChannel.call<Record<string, never>>("set_working_directory", {
    path: String(path),
  });
}

/**
 * Returns the scheduling priority (`nice` value) for `pid`, defaulting to the current process.
 *
 * @param pid Optional target process ID. Defaults to the current process when omitted.
 * @returns Integer priority between `-20` (highest) and `19` (lowest).
 * @throws `ProcessError` When the process ID is invalid or priority lookup fails.
 * @throws `UnsupportedPlatformError` On mobile platforms.
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { getPriority } from "ttunlov:runtime/process";
 *
 * console.log(`Current priority: ${getPriority()}`);
 * ```
 */
export function getPriority(pid?: number): number {
  const response = runtimeProcessChannel.call<{ readonly priority: number }>("get_priority", {
    pid: pid ?? null,
  });
  return response.priority;
}

/**
 * Sets the scheduling priority (`nice` value) for `pid`, defaulting to the current process.
 *
 * @param priority Integer priority between `-20` (highest) and `19` (lowest), or a preset from `PROCESS_PRIORITY`.
 * @param pid Optional target process ID. Defaults to the current process when omitted.
 * @throws `ProcessError` When `priority` is out of range or the OS rejects the change.
 * @throws `UnsupportedPlatformError` On mobile platforms.
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { PROCESS_PRIORITY, setPriority } from "ttunlov:runtime/process";
 *
 * setPriority(PROCESS_PRIORITY.belowNormal);
 * ```
 */
export function setPriority(priority: number, pid?: number): void {
  runtimeProcessChannel.call<Record<string, never>>("set_priority", {
    priority,
    pid: pid ?? null,
  });
}

/**
 * Returns the current Unix file mode creation mask (`umask`) without modifying it.
 *
 * @returns Current octal mask value (`0o000` to `0o777`).
 * @throws `UnsupportedPlatformError` On non-Unix platforms.
 * @supports native linux macos
 *
 * @example
 * ```ts
 * import { getUmask } from "ttunlov:runtime/process";
 *
 * console.log(getUmask().toString(8));
 * ```
 */
export function getUmask(): number {
  const response = runtimeProcessChannel.call<{ readonly mask: number }>("get_umask", {});
  return response.mask;
}

/**
 * Sets the Unix file mode creation mask (`umask`) and returns the previous mask.
 *
 * @param mask New octal mask value (`0o000` to `0o777`).
 * @returns Previous octal mask value.
 * @throws `ProcessError` When `mask` is outside `0o000..=0o777`.
 * @throws `UnsupportedPlatformError` On non-Unix platforms.
 * @supports native linux macos
 *
 * @example
 * ```ts
 * import { setUmask } from "ttunlov:runtime/process";
 *
 * const previous = setUmask(0o027);
 * setUmask(previous);
 * ```
 */
export function setUmask(mask: number): number {
  const response = runtimeProcessChannel.call<{ readonly previous: number }>("set_umask", {
    mask,
  });
  return response.previous;
}
