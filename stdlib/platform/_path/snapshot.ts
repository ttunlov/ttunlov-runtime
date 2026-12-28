/**
 * Host platform path bridge, cached directory snapshot, and platform constants.
 *
 * @module
 * @internal
 */
import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_platform_path_bridge: __TtunlovHostChannelBridge;

export interface PlatformPathHostChannel {
  call<TResponse = unknown>(operation: string, payload: unknown): TResponse;
}

/**
 * Thrown when a path or `file:` URL conversion fails validation.
 *
 * @example
 * ```ts
 * import { PathError } from "ttunlov:platform/path";
 * import { toFileURL } from "ttunlov:platform/url";
 *
 * try {
 *   toFileURL("relative/path.txt");
 * } catch (error: unknown) {
 *   if (error instanceof PathError) {
 *     console.error(error.message);
 *   }
 * }
 * ```
 */
export class PathError extends Error {
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PathError";
  }
}

/**
 * Application-scoped standard directory paths.
 *
 * @example
 * ```ts
 * import type { ApplicationDirectories } from "ttunlov:platform/path";
 * import { APPLICATION_DIRECTORIES } from "ttunlov:platform/path";
 *
 * const directories: ApplicationDirectories = APPLICATION_DIRECTORIES;
 * console.log(directories.data, directories.config);
 * ```
 */
export interface ApplicationDirectories {
  /** Evictable application cache directory path. */
  readonly cache: string;
  /** User-editable application configuration directory path. */
  readonly config: string;
  /** Persistent application data directory path. */
  readonly data: string;
  /** Application state directory path. */
  readonly state: string;
}

/**
 * User-scoped desktop directory paths (`null` when unavailable on the current platform).
 *
 * @example
 * ```ts
 * import type { UserDirectories } from "ttunlov:platform/path";
 * import { USER_DIRECTORIES } from "ttunlov:platform/path";
 *
 * const directories: UserDirectories = USER_DIRECTORIES;
 * console.log(directories.home, directories.downloads);
 * ```
 */
export interface UserDirectories {
  /** User desktop directory path, or `null` when unavailable. */
  readonly desktop: string | null;
  /** User documents directory path, or `null` when unavailable. */
  readonly documents: string | null;
  /** User downloads directory path, or `null` when unavailable. */
  readonly downloads: string | null;
  /** User home directory path, or `null` when unavailable. */
  readonly home: string | null;
  /** User music directory path, or `null` when unavailable. */
  readonly music: string | null;
  /** User pictures directory path, or `null` when unavailable. */
  readonly pictures: string | null;
  /** User videos directory path, or `null` when unavailable. */
  readonly videos: string | null;
}

interface PlatformPathSnapshot {
  readonly application: ApplicationDirectories;
  readonly temporary: string;
  readonly user: UserDirectories;
}

let cachedPlatformPathChannel: PlatformPathHostChannel | null = null;
let cachedSnapshot: PlatformPathSnapshot | null = null;

export function getPlatformPathChannel(): PlatformPathHostChannel {
  if (cachedPlatformPathChannel === null) {
    cachedPlatformPathChannel = __ttunlov_create_host_channel(__ttunlov_platform_path_bridge, {
      defaultErrorName: "PathError",
      errorConstructors: {
        Error,
        PathError,
        TypeError,
      },
    });
  }
  return cachedPlatformPathChannel;
}

function getSnapshot(): PlatformPathSnapshot {
  if (cachedSnapshot === null) {
    cachedSnapshot = getPlatformPathChannel().call<PlatformPathSnapshot>("snapshot", {});
  }
  return cachedSnapshot;
}

let cachedIsWindowsPath: boolean | null = null;

export function isWindowsPath(): boolean {
  if (cachedIsWindowsPath === null) {
    cachedIsWindowsPath = getOperatingSystem() === OPERATING_SYSTEM.windows;
  }
  return cachedIsWindowsPath;
}

export function pathSeparator(): "/" | "\\" {
  return isWindowsPath() ? "\\" : "/";
}

export function comparableSegment(segment: string): string {
  return isWindowsPath() ? segment.toLowerCase() : segment;
}

export function currentWorkingDirectory(): string {
  return getPlatformPathChannel().call<{ readonly path: string }>("current_working_directory", {})
    .path;
}

function resolveDelimiter(): ":" | ";" {
  return isWindowsPath() ? ";" : ":";
}

function resolveNullDevicePath(): "/dev/null" | "\\\\.\\nul" {
  return isWindowsPath() ? "\\\\.\\nul" : "/dev/null";
}

function resolveTemporaryDirectory(): string {
  return getSnapshot().temporary;
}

function resolveApplicationDirectories(): ApplicationDirectories {
  return Object.freeze({ ...getSnapshot().application });
}

function resolveUserDirectories(): UserDirectories {
  return Object.freeze({ ...getSnapshot().user });
}

/**
 * Native path segment separator (`"/"` on Unix, `"\\"` on Windows).
 *
 * @example
 * ```ts
 * import { SEPARATOR } from "ttunlov:platform/path";
 *
 * console.log(["assets", "logo.png"].join(SEPARATOR));
 * ```
 */
export const SEPARATOR: "/" | "\\" = /* #__PURE__ */ pathSeparator();

/**
 * Native `PATH` environment variable delimiter (`":"` on Unix, `";"` on Windows).
 *
 * @example
 * ```ts
 * import { get } from "ttunlov:platform/environment";
 * import { DELIMITER } from "ttunlov:platform/path";
 *
 * const pathEntries = (get("PATH") ?? "").split(DELIMITER);
 * console.log(pathEntries.length);
 * ```
 */
export const DELIMITER: ":" | ";" = /* #__PURE__ */ resolveDelimiter();

/**
 * Operating system null device path (`"/dev/null"` on Unix, `"\\\\.\\nul"` on Windows).
 *
 * @example
 * ```ts
 * import { NULL_DEVICE_PATH } from "ttunlov:platform/path";
 *
 * console.log(NULL_DEVICE_PATH);
 * ```
 */
export const NULL_DEVICE_PATH: "/dev/null" | "\\\\.\\nul" = /* #__PURE__ */ resolveNullDevicePath();

/**
 * Operating system temporary directory path.
 *
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { readDirectory } from "ttunlov:io/filesystem";
 * import { TEMPORARY_DIRECTORY } from "ttunlov:platform/path";
 *
 * for await (const entry of readDirectory(TEMPORARY_DIRECTORY)) {
 *   console.log(entry.name);
 * }
 * ```
 */
export const TEMPORARY_DIRECTORY: string = /* #__PURE__ */ resolveTemporaryDirectory();

/**
 * Frozen application-scoped standard directory paths (`data`, `config`, `state`, `cache`).
 *
 * @example
 * ```ts
 * import { createDirectory } from "ttunlov:io/filesystem";
 * import { APPLICATION_DIRECTORIES } from "ttunlov:platform/path";
 *
 * await createDirectory(APPLICATION_DIRECTORIES.cache, { recursive: true });
 * console.log(APPLICATION_DIRECTORIES.cache);
 * ```
 */
export const APPLICATION_DIRECTORIES: ApplicationDirectories =
  /* #__PURE__ */ resolveApplicationDirectories();

/**
 * Frozen user-scoped desktop directory paths (`home`, `desktop`, `documents`, `downloads`,
 * `music`, `pictures`, `videos`), with `null` values on platforms where a directory is unavailable.
 *
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { readDirectory } from "ttunlov:io/filesystem";
 * import { USER_DIRECTORIES } from "ttunlov:platform/path";
 *
 * if (USER_DIRECTORIES.downloads !== null) {
 *   for await (const entry of readDirectory(USER_DIRECTORIES.downloads)) {
 *     console.log(entry.name);
 *   }
 * }
 * ```
 */
export const USER_DIRECTORIES: UserDirectories = /* #__PURE__ */ resolveUserDirectories();
