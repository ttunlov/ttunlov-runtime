/**
 * Glob-filtered directory traversal for `ttunlov:io/filesystem`.
 *
 * @module
 * @internal
 */
import type { WalkDirectoryOptions } from "ttunlov:io/_filesystem/walk";
import type { FileSystemEntry } from "ttunlov:io/types";
import { walkDirectory } from "ttunlov:io/_filesystem/operations";
import { relative } from "ttunlov:platform/path";
import { createGlobMatcher } from "ttunlov:text/glob";

/**
 * Options for `glob()`.
 */
export interface GlobOptions {
  /** Base directory for relative pattern matching and traversal (defaults to `"."`). */
  readonly baseDirectory?: string;
  /** Follow symbolic links during traversal (defaults to `false`). */
  readonly followSymlinks?: boolean;
  /** Yield matching directory entries in addition to non-directory entries (defaults to `false`). */
  readonly includeDirectories?: boolean;
  /** Optional predicate invoked for each directory before recursing into it. */
  readonly shouldDescend?: (entry: FileSystemEntry) => boolean;
  /** Optional cancellation signal. Aborts iteration with `AbortError`. */
  readonly signal?: AbortSignal;
}

/**
 * Streams `FileSystemEntry` records under `options.baseDirectory` (default `"."`)
 * matching one or more glob patterns.
 *
 * @param patterns Single glob pattern or list of glob patterns.
 * @param options Optional base directory, symlink/recursion controls, and abort signal.
 * @returns Async iterable iterator yielding matching `FileSystemEntry` records.
 * @supports native
 */
export async function* glob(
  patterns: string | readonly string[],
  options?: GlobOptions,
): AsyncIterableIterator<FileSystemEntry> {
  const patternList = typeof patterns === "string" ? [patterns] : patterns;
  if (patternList.length === 0) {
    return;
  }
  const matchers = patternList.map((pattern) => createGlobMatcher(pattern));
  const baseDirectory = options?.baseDirectory ?? ".";
  const walkOptions: WalkDirectoryOptions = {
    ...(options?.followSymlinks === undefined ? {} : { followSymlinks: options.followSymlinks }),
    ...(options?.includeDirectories === undefined
      ? {}
      : { includeDirectories: options.includeDirectories }),
    ...(options?.shouldDescend === undefined ? {} : { shouldDescend: options.shouldDescend }),
    ...(options?.signal === undefined ? {} : { signal: options.signal }),
  };

  for await (const entry of walkDirectory(baseDirectory, walkOptions)) {
    const relativePath = relative(baseDirectory, entry.path).replaceAll("\\", "/");
    const normalizedPath = entry.path.replaceAll("\\", "/");
    if (matchers.some((matcher) => matcher.test(relativePath) || matcher.test(normalizedPath))) {
      yield entry;
    }
  }
}
