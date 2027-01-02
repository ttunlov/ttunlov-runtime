/**
 * Disposable temporary directory and file creation using injected filesystem callbacks.
 *
 * @module ttunlov:io/_filesystem/temporary
 * @internal
 */
import type { FileHandle, OpenFileOptions } from "ttunlov:io/_filesystem/handle";
import type { FileSystemCreateDirectoryOptions, FileSystemRemoveOptions } from "ttunlov:io/types";
import type { AsyncDisposable } from "ttunlov:shared/types";
import { createRetryPolicy, RetryExhaustedError } from "ttunlov:async/retry";
import { FileSystemAlreadyExistsError, FileSystemError } from "ttunlov:io/errors";
import { join, TEMPORARY_DIRECTORY } from "ttunlov:platform/path";

/**
 * Options for `createTemporaryDirectory()`.
 *
 * @example
 * ```ts
 * import type { TemporaryDirectoryOptions } from "ttunlov:io/filesystem";
 * import { createTemporaryDirectory } from "ttunlov:io/filesystem";
 *
 * const options: TemporaryDirectoryOptions = { prefix: "build-" };
 * await using temporaryDirectory = await createTemporaryDirectory(options);
 * console.log(temporaryDirectory.path);
 * ```
 */
export interface TemporaryDirectoryOptions {
  /**
   * Parent directory in which to create the temporary directory.
   *
   * @default `TEMPORARY_DIRECTORY`
   */
  readonly parentDirectory?: string;
  /**
   * Filename prefix for the generated directory.
   *
   * @default `"ttunlov-"`
   */
  readonly prefix?: string;
}

/**
 * Disposable temporary directory created by `createTemporaryDirectory()`.
 *
 * @example
 * ```ts
 * import type { TemporaryDirectory } from "ttunlov:io/filesystem";
 * import { createTemporaryDirectory } from "ttunlov:io/filesystem";
 *
 * await using temporaryDirectory: TemporaryDirectory = await createTemporaryDirectory();
 * console.log(temporaryDirectory.path, temporaryDirectory.disposed);
 * ```
 */
export interface TemporaryDirectory extends AsyncDisposable {
  /** `true` once `[Symbol.asyncDispose]()` has completed. */
  readonly disposed: boolean;
  /** Path to the created temporary directory. */
  readonly path: string;
  /** Recursively removes the directory (idempotent, ignores already-removed paths). */
  [Symbol.asyncDispose](): Promise<void>;
}

/**
 * Options for `createTemporaryFile()`.
 *
 * @example
 * ```ts
 * import type { TemporaryFileOptions } from "ttunlov:io/filesystem";
 * import { createTemporaryFile } from "ttunlov:io/filesystem";
 *
 * const options: TemporaryFileOptions = { prefix: "draft-", suffix: ".txt" };
 * await using temporaryFile = await createTemporaryFile(options);
 * console.log(temporaryFile.path);
 * ```
 */
export interface TemporaryFileOptions {
  /**
   * Parent directory in which to create the temporary file.
   *
   * @default `TEMPORARY_DIRECTORY`
   */
  readonly parentDirectory?: string;
  /**
   * Filename prefix for the generated file.
   *
   * @default `"ttunlov-"`
   */
  readonly prefix?: string;
  /**
   * Optional filename suffix or extension (for example `".ts"`).
   *
   * @default `""`
   */
  readonly suffix?: string;
}

/**
 * Disposable temporary file created by `createTemporaryFile()`.
 *
 * @example
 * ```ts
 * import type { TemporaryFile } from "ttunlov:io/filesystem";
 * import { createTemporaryFile } from "ttunlov:io/filesystem";
 *
 * await using temporaryFile: TemporaryFile = await createTemporaryFile({ suffix: ".txt" });
 * console.log(temporaryFile.path, temporaryFile.disposed);
 * ```
 */
export interface TemporaryFile extends AsyncDisposable {
  /** `true` once `[Symbol.asyncDispose]()` has completed. */
  readonly disposed: boolean;
  /** Open read/write handle to the created temporary file. */
  readonly handle: FileHandle;
  /** Path to the created temporary file. */
  readonly path: string;
  /** Closes `handle` and removes `path` (idempotent, ignores already-removed paths). */
  [Symbol.asyncDispose](): Promise<void>;
}

export interface TemporaryDirectoryOperations {
  readonly createDirectory: (
    path: string,
    options?: FileSystemCreateDirectoryOptions,
  ) => Promise<void>;
  readonly remove: (path: string, options?: FileSystemRemoveOptions) => Promise<void>;
}

export interface TemporaryFileOperations {
  readonly openFile: (path: string, options?: OpenFileOptions) => Promise<FileHandle>;
  readonly remove: (path: string, options?: FileSystemRemoveOptions) => Promise<void>;
}

const MAX_TEMPORARY_CREATE_ATTEMPTS = 32;

function generateTemporaryToken(): string {
  const timestamp = Date.now().toString(36);
  const randomPart = Math.random().toString(36).slice(2, 10);
  const extraPart = Math.random().toString(36).slice(2, 6);
  return `${timestamp}-${randomPart}${extraPart}`;
}

function isAlreadyExistsError(error: unknown): boolean {
  if (error instanceof FileSystemAlreadyExistsError) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("AlreadyExists") || message.includes("File exists");
}

const TEMPORARY_CREATE_RETRY_POLICY = createRetryPolicy({
  maximumAttempts: MAX_TEMPORARY_CREATE_ATTEMPTS,
  initialDelayMilliseconds: 0,
  shouldRetry: isAlreadyExistsError,
});

async function createUniqueTemporary<ResultType>(
  options: { readonly prefix?: string; readonly parentDirectory?: string } | undefined,
  suffix: string,
  failureMessage: string,
  createAtPath: (candidatePath: string) => Promise<ResultType>,
): Promise<{ readonly path: string; readonly value: ResultType }> {
  const prefix = options?.prefix ?? "ttunlov-";
  const parentDirectory = options?.parentDirectory ?? TEMPORARY_DIRECTORY;
  try {
    return await TEMPORARY_CREATE_RETRY_POLICY.run(async () => {
      const candidatePath = join(parentDirectory, `${prefix}${generateTemporaryToken()}${suffix}`);
      const value = await createAtPath(candidatePath);
      return { path: candidatePath, value };
    });
  } catch (error: unknown) {
    if (error instanceof RetryExhaustedError) {
      throw error.cause instanceof Error ? error.cause : new FileSystemError(failureMessage);
    }
    throw error;
  }
}

export async function createTemporaryDirectoryWithOperations(
  options: TemporaryDirectoryOptions | undefined,
  operations: TemporaryDirectoryOperations,
): Promise<TemporaryDirectory> {
  const { path: directoryPath } = await createUniqueTemporary(
    options,
    "",
    "Failed to create unique temporary directory",
    async (candidatePath) => {
      await operations.createDirectory(candidatePath, { recursive: false });
    },
  );
  let isDisposed = false;

  return {
    get path(): string {
      return directoryPath;
    },
    get disposed(): boolean {
      return isDisposed;
    },
    async [Symbol.asyncDispose](): Promise<void> {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      try {
        await operations.remove(directoryPath, { recursive: true });
      } catch {
        // Ignore cleanup errors if the directory was already removed.
      }
    },
  };
}

export async function createTemporaryFileWithOperations(
  options: TemporaryFileOptions | undefined,
  operations: TemporaryFileOperations,
): Promise<TemporaryFile> {
  const { path: filePath, value: fileHandle } = await createUniqueTemporary(
    options,
    options?.suffix ?? "",
    "Failed to create unique temporary file",
    (candidatePath) =>
      operations.openFile(candidatePath, {
        createNew: true,
        read: true,
        write: true,
      }),
  );
  let isDisposed = false;

  return {
    get path(): string {
      return filePath;
    },
    get handle(): FileHandle {
      return fileHandle;
    },
    get disposed(): boolean {
      return isDisposed;
    },
    async [Symbol.asyncDispose](): Promise<void> {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      try {
        await fileHandle[Symbol.asyncDispose]();
      } catch {
        // Ignore close errors if the handle was already closed.
      }
      try {
        await operations.remove(filePath);
      } catch {
        // Ignore cleanup errors if the file was already removed.
      }
    },
  };
}
