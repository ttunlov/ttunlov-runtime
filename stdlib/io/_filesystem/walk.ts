/**
 * Depth-first directory traversal with symlink cycle detection using injected filesystem callbacks.
 *
 * @module
 * @internal
 */
import type { FileMetadata } from "ttunlov:io/_filesystem/handle";
import type { FileSystemEntry } from "ttunlov:io/types";
import { getAbortReason } from "ttunlov:async/abort";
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
  /**
   * Follow symbolic links and detect symlink cycles via `realPath()`.
   *
   * @default `false`
   */
  readonly followSymlinks?: boolean;
  /**
   * Yield directory entries in addition to non-directory entries.
   *
   * @default `false`
   */
  readonly includeDirectories?: boolean;
  /**
   * Maximum recursion depth (`0` yields only immediate children). Unlimited when omitted.
   *
   * @default `undefined`
   */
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

interface WalkTraversalState {
  readonly ancestorRealPaths: Set<string>;
  readonly followSymlinks: boolean;
  readonly includeDirectories: boolean;
  isClosed: boolean;
  isInitialized: boolean;
  readonly maximumDepth: number | undefined;
  readonly operations: WalkDirectoryOperations;
  readonly rootDirectory: string;
  readonly shouldDescend: ((entry: FileSystemEntry) => boolean) | undefined;
  readonly signal: AbortSignal | undefined;
  readonly stack: WalkStackFrame[];
}

function cleanupWalkState(state: WalkTraversalState): void {
  state.isClosed = true;
  state.stack.length = 0;
  state.ancestorRealPaths.clear();
}

async function maybeDescend(
  state: WalkTraversalState,
  entry: FileSystemEntry,
  currentDepth: number,
  resolvedCanonicalPath?: string,
): Promise<void> {
  const canDescendDepth = state.maximumDepth === undefined || currentDepth < state.maximumDepth;
  if (!canDescendDepth || (state.shouldDescend !== undefined && !state.shouldDescend(entry))) {
    return;
  }
  const canonicalPath =
    resolvedCanonicalPath ??
    (state.followSymlinks ? await state.operations.realPath(entry.path) : undefined);
  if (canonicalPath !== undefined) {
    if (state.ancestorRealPaths.has(canonicalPath)) {
      throw new FileSystemTooManyLinksError(
        `Symlink cycle detected at '${entry.path}' -> '${canonicalPath}'`,
      );
    }
    state.ancestorRealPaths.add(canonicalPath);
  }
  state.stack.push({
    iterator: state.operations.readDirectory(entry.path),
    depth: currentDepth + 1,
    ...(canonicalPath === undefined ? {} : { canonicalPath }),
  });
}

async function ensureWalkInitialized(state: WalkTraversalState): Promise<void> {
  if (state.isInitialized) {
    return;
  }
  state.isInitialized = true;
  let rootCanonicalPath: string | undefined;
  if (state.followSymlinks) {
    rootCanonicalPath = await state.operations.realPath(state.rootDirectory);
    state.ancestorRealPaths.add(rootCanonicalPath);
  }
  state.stack.push({
    iterator: state.operations.readDirectory(state.rootDirectory),
    depth: 0,
    ...(rootCanonicalPath === undefined ? {} : { canonicalPath: rootCanonicalPath }),
  });
}

async function readNextWalkEntry(
  state: WalkTraversalState,
): Promise<IteratorResult<FileSystemEntry>> {
  if (state.isClosed) {
    return { done: true, value: undefined };
  }
  try {
    if (state.signal !== undefined && state.signal.aborted) {
      throw getAbortReason(state.signal);
    }
    await ensureWalkInitialized(state);

    const currentFrame = state.stack.at(-1);
    if (currentFrame === undefined) {
      cleanupWalkState(state);
      return { done: true, value: undefined };
    }

    const step = await currentFrame.iterator.next();
    if (step.done) {
      state.stack.pop();
      if (currentFrame.canonicalPath !== undefined) {
        state.ancestorRealPaths.delete(currentFrame.canonicalPath);
      }
      return await readNextWalkEntry(state);
    }

    const entry = step.value;

    if (entry.kind === FILE_SYSTEM_ENTRY_KIND.symlink && state.followSymlinks) {
      const resolvedTarget = await state.operations.realPath(entry.path);
      const targetMeta = await state.operations.stat(resolvedTarget);
      const resolvedEntry: FileSystemEntry = {
        name: entry.name,
        path: entry.path,
        kind: targetMeta.kind,
      };
      if (targetMeta.kind === FILE_SYSTEM_ENTRY_KIND.directory) {
        await maybeDescend(state, resolvedEntry, currentFrame.depth, resolvedTarget);
        if (state.includeDirectories) {
          return { done: false, value: resolvedEntry };
        }
        return await readNextWalkEntry(state);
      }
      return { done: false, value: resolvedEntry };
    }

    if (entry.kind === FILE_SYSTEM_ENTRY_KIND.directory) {
      await maybeDescend(state, entry, currentFrame.depth);
      if (state.includeDirectories) {
        return { done: false, value: entry };
      }
      return await readNextWalkEntry(state);
    }

    return { done: false, value: entry };
  } catch (error: unknown) {
    cleanupWalkState(state);
    throw error;
  }
}

export function walkDirectoryWithOperations(
  rootDirectory: string,
  options: WalkDirectoryOptions | undefined,
  operations: WalkDirectoryOperations,
): AsyncIterableIterator<FileSystemEntry> {
  const state: WalkTraversalState = {
    ancestorRealPaths: new Set<string>(),
    followSymlinks: options?.followSymlinks === true,
    includeDirectories: options?.includeDirectories === true,
    isClosed: false,
    isInitialized: false,
    maximumDepth: options?.maximumDepth,
    operations,
    rootDirectory,
    shouldDescend: options?.shouldDescend,
    signal: options?.signal,
    stack: [],
  };

  return {
    [Symbol.asyncIterator](): AsyncIterableIterator<FileSystemEntry> {
      return this;
    },
    next(): Promise<IteratorResult<FileSystemEntry>> {
      return readNextWalkEntry(state);
    },
    return(): Promise<IteratorResult<FileSystemEntry>> {
      cleanupWalkState(state);
      return Promise.resolve({ done: true, value: undefined });
    },
    throw(error?: unknown): Promise<IteratorResult<FileSystemEntry>> {
      cleanupWalkState(state);
      return Promise.reject(error);
    },
  };
}
