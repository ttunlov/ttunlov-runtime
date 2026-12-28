/**
 * Depth-first directory traversal with symlink cycle detection using injected filesystem callbacks.
 *
 * @module
 * @internal
 */
import type { FileMetadata } from "ttunlov:io/_filesystem/handle";
import type { FileSystemEntry } from "ttunlov:io/types";
import { createAbortError } from "ttunlov:io/_internal";
import { FileSystemTooManyLinksError } from "ttunlov:io/errors";
import { FILE_SYSTEM_ENTRY_KIND } from "ttunlov:io/types";

/**
 * Options for `walkDirectory()`.
 *
 * @example
 * ```ts
 * import type { WalkDirectoryOptions } from "ttunlov:io/filesystem";
 * import { walkDirectory } from "ttunlov:io/filesystem";
 *
 * const options: WalkDirectoryOptions = {
 *   followSymlinks: true,
 *   shouldDescend(entry) {
 *     return entry.name !== ".git";
 *   },
 * };
 * for await (const entry of walkDirectory(".", options)) {
 *   console.log(entry.path);
 * }
 * ```
 */
export interface WalkDirectoryOptions {
  /** Follow symbolic links and detect symlink cycles via `realPath()`. Defaults to `false`. */
  readonly followSymlinks?: boolean;
  /** Yield directory entries in addition to non-directory entries. Defaults to `false`. */
  readonly includeDirectories?: boolean;
  /** Maximum recursion depth (`0` yields only immediate children). Unlimited by default. */
  readonly maximumDepth?: number;
  /** Optional predicate invoked for each directory before recursing into it. */
  readonly shouldDescend?: (entry: FileSystemEntry) => boolean;
  /** Optional cancellation signal. Aborts iteration with `AbortError`. */
  readonly signal?: AbortSignal;
}

export interface WalkDirectoryOperations {
  readonly readDirectory: (path: string) => AsyncIterableIterator<FileSystemEntry>;
  readonly realPath: (path: string) => Promise<string>;
  readonly stat: (path: string) => Promise<FileMetadata>;
}

interface WalkStackFrame {
  readonly canonicalPath?: string;
  readonly depth: number;
  readonly iterator: AsyncIterableIterator<FileSystemEntry>;
}

export async function* walkDirectoryWithOperations(
  rootDirectory: string,
  options: WalkDirectoryOptions | undefined,
  operations: WalkDirectoryOperations,
): AsyncIterableIterator<FileSystemEntry> {
  const followSymlinks = options?.followSymlinks === true;
  const includeDirectories = options?.includeDirectories === true;
  const maximumDepth = options?.maximumDepth;
  const shouldDescend = options?.shouldDescend;
  const signal = options?.signal;

  const stack: WalkStackFrame[] = [];
  const ancestorRealPaths = new Set<string>();

  function maybeDescend(
    entry: FileSystemEntry,
    depth: number,
    canonicalPath: string | undefined,
  ): void {
    const canDescendDepth = maximumDepth === undefined || depth < maximumDepth;
    if (!canDescendDepth || (shouldDescend !== undefined && !shouldDescend(entry))) {
      return;
    }
    if (canonicalPath !== undefined) {
      if (ancestorRealPaths.has(canonicalPath)) {
        throw new FileSystemTooManyLinksError(
          `Symlink cycle detected at '${entry.path}' -> '${canonicalPath}'`,
        );
      }
      ancestorRealPaths.add(canonicalPath);
    }
    stack.push({
      iterator: operations.readDirectory(entry.path),
      depth: depth + 1,
      ...(canonicalPath !== undefined ? { canonicalPath } : {}),
    });
  }

  try {
    if (signal !== undefined && signal.aborted) {
      throw createAbortError(signal);
    }

    let rootCanonicalPath: string | undefined;
    if (followSymlinks) {
      rootCanonicalPath = await operations.realPath(rootDirectory);
      ancestorRealPaths.add(rootCanonicalPath);
    }
    stack.push({
      iterator: operations.readDirectory(rootDirectory),
      depth: 0,
      ...(rootCanonicalPath !== undefined ? { canonicalPath: rootCanonicalPath } : {}),
    });

    while (stack.length > 0) {
      if (signal !== undefined && signal.aborted) {
        throw createAbortError(signal);
      }

      const currentFrame = stack[stack.length - 1];
      if (currentFrame === undefined) {
        break;
      }

      // oxlint-disable-next-line no-await-in-loop
      const step = await currentFrame.iterator.next();
      if (step.done) {
        stack.pop();
        if (currentFrame.canonicalPath !== undefined) {
          ancestorRealPaths.delete(currentFrame.canonicalPath);
        }
        continue;
      }

      const entry = step.value;

      if (entry.kind === FILE_SYSTEM_ENTRY_KIND.symlink && followSymlinks) {
        // oxlint-disable-next-line no-await-in-loop
        const resolvedTarget = await operations.realPath(entry.path);
        if (ancestorRealPaths.has(resolvedTarget)) {
          throw new FileSystemTooManyLinksError(
            `Symlink cycle detected at '${entry.path}' -> '${resolvedTarget}'`,
          );
        }
        // oxlint-disable-next-line no-await-in-loop
        const targetMeta = await operations.stat(resolvedTarget);
        const resolvedEntry: FileSystemEntry = {
          name: entry.name,
          path: entry.path,
          kind: targetMeta.kind,
        };
        if (targetMeta.kind === FILE_SYSTEM_ENTRY_KIND.directory) {
          maybeDescend(resolvedEntry, currentFrame.depth, resolvedTarget);
          if (includeDirectories) {
            yield resolvedEntry;
          }
          continue;
        }
        yield resolvedEntry;
        continue;
      }

      if (entry.kind === FILE_SYSTEM_ENTRY_KIND.directory) {
        const canDescendDepth = maximumDepth === undefined || currentFrame.depth < maximumDepth;
        if (canDescendDepth && (shouldDescend === undefined || shouldDescend(entry))) {
          let canonicalPath: string | undefined;
          if (followSymlinks) {
            // oxlint-disable-next-line no-await-in-loop
            canonicalPath = await operations.realPath(entry.path);
          }
          maybeDescend(entry, currentFrame.depth, canonicalPath);
        }
        if (includeDirectories) {
          yield entry;
        }
        continue;
      }

      yield entry;
    }
  } finally {
    stack.length = 0;
    ancestorRealPaths.clear();
  }
}
