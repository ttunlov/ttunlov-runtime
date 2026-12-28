/**
 * Filesystem event watching and observer wake dispatch built on the filesystem host handle.
 *
 * @module
 * @internal
 */
import type { RawObserverRecord } from "ttunlov:io/_internal";
import type { Disposable } from "ttunlov:shared/types";
import {
  getFilesystemChannel,
  registerFilesystemObserverWake,
  unregisterFilesystemObserverWake,
} from "ttunlov:io/_filesystem/handle";
import { takeObserverRecords } from "ttunlov:io/_internal";
import { join } from "ttunlov:platform/path";

/**
 * Event kind values emitted by `watch()`.
 *
 * @example
 * ```ts
 * import { FILE_SYSTEM_EVENT_KIND, watch } from "ttunlov:io/filesystem";
 *
 * using watcher = watch({
 *   paths: ".",
 *   onEvent(event) {
 *     if (event.kind === FILE_SYSTEM_EVENT_KIND.modified) {
 *       console.log(event.paths);
 *     }
 *   },
 * });
 * console.log(watcher.disposed);
 * ```
 */
export const FILE_SYSTEM_EVENT_KIND: {
  readonly created: "created";
  readonly modified: "modified";
  readonly removed: "removed";
  readonly renamed: "renamed";
} = {
  created: "created",
  modified: "modified",
  removed: "removed",
  renamed: "renamed",
} as const;

/**
 * Kind of filesystem change event emitted by `watch()`.
 *
 * @example
 * ```ts
 * import type { FileSystemEventKind } from "ttunlov:io/filesystem";
 * import { FILE_SYSTEM_EVENT_KIND } from "ttunlov:io/filesystem";
 *
 * const eventKind: FileSystemEventKind = FILE_SYSTEM_EVENT_KIND.created;
 * console.log(eventKind);
 * ```
 */
export type FileSystemEventKind =
  (typeof FILE_SYSTEM_EVENT_KIND)[keyof typeof FILE_SYSTEM_EVENT_KIND];

/**
 * Change event delivered to `WatchOptions.onEvent`.
 *
 * @example
 * ```ts
 * import type { FileSystemEvent } from "ttunlov:io/filesystem";
 * import { watch } from "ttunlov:io/filesystem";
 *
 * using watcher = watch({
 *   paths: ".",
 *   onEvent(event: FileSystemEvent) {
 *     console.log(event.kind, event.paths);
 *   },
 * });
 * console.log(watcher.disposed);
 * ```
 */
export interface FileSystemEvent {
  /** Change category (`"created"`, `"modified"`, `"removed"`, or `"renamed"`). */
  readonly kind: FileSystemEventKind;
  /** Affected path or paths (for `"renamed"`, `[oldPath, newPath]` when available). */
  readonly paths: readonly string[];
}

/**
 * Callback invoked when `watch()` observes a filesystem change event.
 *
 * @example
 * ```ts
 * import type { FileSystemWatchHandler } from "ttunlov:io/filesystem";
 * import { watch } from "ttunlov:io/filesystem";
 *
 * const handleChange: FileSystemWatchHandler = (event) => {
 *   console.log(event.kind, event.paths);
 * };
 * using watcher = watch({ paths: ".", onEvent: handleChange });
 * console.log(watcher.disposed);
 * ```
 */
export type FileSystemWatchHandler = (event: FileSystemEvent) => void;

/**
 * Options for `watch()`.
 *
 * @example
 * ```ts
 * import type { WatchOptions } from "ttunlov:io/filesystem";
 * import { watch } from "ttunlov:io/filesystem";
 *
 * const controller = new AbortController();
 * const options: WatchOptions = {
 *   paths: ".",
 *   recursive: true,
 *   signal: controller.signal,
 *   onEvent(event) {
 *     console.log(event.kind);
 *   },
 * };
 * using watcher = watch(options);
 * console.log(watcher.disposed);
 * ```
 */
export interface WatchOptions {
  /** Callback invoked for each observed `FileSystemEvent`. */
  readonly onEvent: FileSystemWatchHandler;
  /** Single path or array of paths to watch. */
  readonly paths: string | readonly string[];
  /** Watches subdirectories recursively when `true`. */
  readonly recursive?: boolean;
  /** Optional `AbortSignal` that disposes the watcher when aborted. */
  readonly signal?: AbortSignal;
}

function mapObserverRecord(record: RawObserverRecord): FileSystemEvent | null {
  let kind: FileSystemEventKind | null = null;
  if (record.type === "appeared") {
    kind = FILE_SYSTEM_EVENT_KIND.created;
  } else if (record.type === "disappeared") {
    kind = FILE_SYSTEM_EVENT_KIND.removed;
  } else if (record.type === "modified") {
    kind = FILE_SYSTEM_EVENT_KIND.modified;
  } else if (record.type === "moved") {
    kind = FILE_SYSTEM_EVENT_KIND.renamed;
  }
  if (kind === null) {
    return null;
  }
  const targetPath =
    record.changedPath ??
    (record.relativePathComponents.length === 0
      ? record.rootPath
      : join(record.rootPath, ...record.relativePathComponents));
  if (kind === FILE_SYSTEM_EVENT_KIND.renamed && record.relativePathMovedFrom !== null) {
    const previousPath =
      record.relativePathMovedFrom.length === 0
        ? record.rootPath
        : join(record.rootPath, ...record.relativePathMovedFrom);
    return { kind, paths: [previousPath, targetPath] };
  }
  return { kind, paths: [targetPath] };
}

/**
 * Watches one or more files or directories for filesystem change events and
 * invokes `options.onEvent` for each observed change.
 *
 * Disposing the returned handle or aborting `options.signal` disconnects the
 * underlying watcher and releases its wake registration.
 *
 * @param options Paths, `onEvent` callback, and optional `recursive` flag and `AbortSignal`.
 * @returns `Disposable` handle that stops watching when disposed.
 * @throws `FileSystemError` When watcher creation or registration fails.
 * @throws `TypeError` When arguments are invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { watch } from "ttunlov:io/filesystem";
 *
 * using watcher = watch({
 *   paths: ".",
 *   recursive: true,
 *   onEvent(event) {
 *     console.log(event.kind, event.paths);
 *   },
 * });
 * console.log(watcher.disposed);
 * ```
 */
export function watch(options: WatchOptions): Disposable {
  if (typeof options.onEvent !== "function") {
    throw new TypeError("Watch onEvent handler must be a function");
  }
  const onEvent = options.onEvent;
  const pathList = typeof options.paths === "string" ? [options.paths] : [...options.paths];
  const isRecursive = options.recursive === true;
  const signal = options.signal;

  if (signal !== undefined && signal.aborted) {
    const alreadyDisposed = __ttunlov_create_disposable(() => {
      // Nothing to release because the signal was already aborted.
    });
    alreadyDisposed[Symbol.dispose]();
    return alreadyDisposed;
  }

  let observerId: number | null = getFilesystemChannel().call<{ readonly observerId: number }>(
    "observer_create",
    {},
  ).observerId;

  function teardown(): void {
    if (signal !== undefined) {
      signal.removeEventListener("abort", handleAbort);
    }
    if (observerId !== null) {
      const activeId = observerId;
      observerId = null;
      unregisterFilesystemObserverWake(activeId);
      try {
        getFilesystemChannel().call<Record<string, never>>("observer_disconnect", {
          observerId: activeId,
        });
      } catch {
        // Closing during teardown should not mask earlier exceptions.
      }
    }
  }

  const disposable = __ttunlov_create_disposable(teardown);

  function handleAbort(): void {
    disposable[Symbol.dispose]();
  }

  function drainRecords(): void {
    if (disposable.disposed || observerId === null) {
      return;
    }
    const channel = getFilesystemChannel();
    const records = takeObserverRecords(
      (operation, payload) => channel.call(operation, payload),
      observerId,
    );
    for (const record of records) {
      if (disposable.disposed) {
        break;
      }
      const mapped = mapObserverRecord(record);
      if (mapped !== null) {
        onEvent(mapped);
      }
    }
  }

  registerFilesystemObserverWake(observerId, drainRecords);
  if (signal !== undefined) {
    signal.addEventListener("abort", handleAbort, { once: true });
  }

  try {
    for (const targetPath of pathList) {
      getFilesystemChannel().call<Record<string, never>>("observer_observe", {
        observerId,
        path: targetPath,
        recursive: isRecursive,
      });
    }
  } catch (error: unknown) {
    disposable[Symbol.dispose]();
    throw error;
  }

  return disposable;
}
