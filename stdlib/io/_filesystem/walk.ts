/**
 * Depth-first directory traversal with symlink cycle detection using injected filesystem callbacks.
 *
 * @module ttunlov:io/_filesystem/walk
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

interface WalkTraversalConfig {
  readonly followSymlinks: boolean;
  readonly includeDirectories: boolean;
  readonly maximumDepth: number | undefined;
  readonly operations: WalkDirectoryOperations;
  readonly rootDirectory: string;
  readonly shouldDescend: ((entry: FileSystemEntry) => boolean) | undefined;
  readonly signal: AbortSignal | undefined;
}

interface WalkStack {
  readonly cleanup: () => void;
  readonly config: WalkTraversalConfig;
  readonly currentFrame: () => WalkStackFrame | undefined;
  readonly ensureInitialized: () => Promise<void>;
  readonly isClosed: () => boolean;
  readonly maybeDescend: (
    entry: FileSystemEntry,
    currentDepth: number,
    resolvedCanonicalPath?: string,
  ) => Promise<void>;
  readonly popFrame: () => void;
}

function createWalkStack(config: WalkTraversalConfig): WalkStack {
  const ancestorRealPaths = new Set<string>();
  const stack: WalkStackFrame[] = [];
  let isClosed = false;
  let isInitialized = false;

  const cleanup = (): void => {
    isClosed = true;
    stack.length = 0;
    ancestorRealPaths.clear();
  };

  const maybeDescend = async (
    entry: FileSystemEntry,
    currentDepth: number,
    resolvedCanonicalPath?: string,
  ): Promise<void> => {
    const canDescendDepth = config.maximumDepth === undefined || currentDepth < config.maximumDepth;
    if (!canDescendDepth || (config.shouldDescend !== undefined && !config.shouldDescend(entry))) {
      return;
    }
    const canonicalPath =
      resolvedCanonicalPath ??
      (config.followSymlinks ? await config.operations.realPath(entry.path) : undefined);
    if (canonicalPath !== undefined) {
      if (ancestorRealPaths.has(canonicalPath)) {
        throw new FileSystemTooManyLinksError(
          `Symlink cycle detected at '${entry.path}' -> '${canonicalPath}'`,
        );
      }
      ancestorRealPaths.add(canonicalPath);
    }
    stack.push({
      iterator: config.operations.readDirectory(entry.path),
      depth: currentDepth + 1,
      ...(canonicalPath === undefined ? {} : { canonicalPath }),
    });
  };

  const ensureInitialized = async (): Promise<void> => {
    if (isInitialized) {
      return;
    }
    isInitialized = true;
    let rootCanonicalPath: string | undefined;
    if (config.followSymlinks) {
      rootCanonicalPath = await config.operations.realPath(config.rootDirectory);
      ancestorRealPaths.add(rootCanonicalPath);
    }
    stack.push({
      iterator: config.operations.readDirectory(config.rootDirectory),
      depth: 0,
      ...(rootCanonicalPath === undefined ? {} : { canonicalPath: rootCanonicalPath }),
    });
  };

  return {
    cleanup,
    config,
    currentFrame: () => stack.at(-1),
    ensureInitialized,
    isClosed: () => isClosed,
    maybeDescend,
    popFrame(): void {
      const frame = stack.pop();
      if (frame?.canonicalPath !== undefined) {
        ancestorRealPaths.delete(frame.canonicalPath);
      }
    },
  };
}

async function readNextWalkEntry(walkStack: WalkStack): Promise<IteratorResult<FileSystemEntry>> {
  if (walkStack.isClosed()) {
    return { done: true, value: undefined };
  }
  const { config } = walkStack;
  try {
    if (config.signal !== undefined && config.signal.aborted) {
      throw getAbortReason(config.signal);
    }
    await walkStack.ensureInitialized();

    const currentFrame = walkStack.currentFrame();
    if (currentFrame === undefined) {
      walkStack.cleanup();
      return { done: true, value: undefined };
    }

    const step = await currentFrame.iterator.next();
    if (step.done === true) {
      walkStack.popFrame();
      return await readNextWalkEntry(walkStack);
    }

    const entry = step.value;

    if (entry.kind === FILE_SYSTEM_ENTRY_KIND.symlink && config.followSymlinks) {
      const resolvedTarget = await config.operations.realPath(entry.path);
      const targetMeta = await config.operations.stat(resolvedTarget);
      const resolvedEntry: FileSystemEntry = {
        name: entry.name,
        path: entry.path,
        kind: targetMeta.kind,
      };
      if (targetMeta.kind === FILE_SYSTEM_ENTRY_KIND.directory) {
        await walkStack.maybeDescend(resolvedEntry, currentFrame.depth, resolvedTarget);
        if (config.includeDirectories) {
          return { done: false, value: resolvedEntry };
        }
        return await readNextWalkEntry(walkStack);
      }
      return { done: false, value: resolvedEntry };
    }

    if (entry.kind === FILE_SYSTEM_ENTRY_KIND.directory) {
      await walkStack.maybeDescend(entry, currentFrame.depth);
      if (config.includeDirectories) {
        return { done: false, value: entry };
      }
      return await readNextWalkEntry(walkStack);
    }

    return { done: false, value: entry };
  } catch (error: unknown) {
    walkStack.cleanup();
    throw error;
  }
}

export function walkDirectoryWithOperations(
  rootDirectory: string,
  options: WalkDirectoryOptions | undefined,
  operations: WalkDirectoryOperations,
): AsyncIterableIterator<FileSystemEntry> {
  const walkStack = createWalkStack({
    followSymlinks: options?.followSymlinks === true,
    includeDirectories: options?.includeDirectories === true,
    maximumDepth: options?.maximumDepth,
    operations,
    rootDirectory,
    shouldDescend: options?.shouldDescend,
    signal: options?.signal,
  });

  return {
    [Symbol.asyncIterator](): AsyncIterableIterator<FileSystemEntry> {
      return this;
    },
    next(): Promise<IteratorResult<FileSystemEntry>> {
      return readNextWalkEntry(walkStack);
    },
    return(): Promise<IteratorResult<FileSystemEntry>> {
      walkStack.cleanup();
      return Promise.resolve({ done: true, value: undefined });
    },
    throw(error?: unknown): Promise<IteratorResult<FileSystemEntry>> {
      walkStack.cleanup();
      return Promise.reject(
        error instanceof Error ? error : new Error("Directory walk aborted", { cause: error }),
      );
    },
  };
}
