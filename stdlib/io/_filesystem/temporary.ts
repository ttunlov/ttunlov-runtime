/**
 * Disposable temporary directory and file creation using injected filesystem callbacks.
 *
 * @module
 * @internal
 */
import type { FileHandle, OpenFileOptions } from "ttunlov:io/_filesystem/handle";
import type { FileSystemCreateDirectoryOptions, FileSystemRemoveOptions } from "ttunlov:io/types";
import type { AsyncDisposable } from "ttunlov:shared/types";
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
  /** Parent directory in which to create the temporary directory. Defaults to `TEMPORARY_DIRECTORY`. */
  readonly parentDirectory?: string;
  /** Filename prefix for the generated directory. Defaults to `"ttunlov-"`. */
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
  /** Parent directory in which to create the temporary file. Defaults to `TEMPORARY_DIRECTORY`. */
  readonly parentDirectory?: string;
  /** Filename prefix for the generated file. Defaults to `"ttunlov-"`. */
  readonly prefix?: string;
  /** Optional filename suffix or extension (for example `".ts"`). Defaults to `""`. */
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

interface TemporaryCreateAttemptContext<ResultType> {
  readonly createAtPath: (candidatePath: string) => Promise<ResultType>;
  readonly failureMessage: string;
  readonly parentDirectory: string;
  readonly prefix: string;
  readonly suffix: string;
}

async function attemptCreateUniqueTemporary<ResultType>(
  context: TemporaryCreateAttemptContext<ResultType>,
  attempt: number,
  lastError: unknown,
): Promise<{ readonly path: string; readonly value: ResultType }> {
  if (attempt >= MAX_TEMPORARY_CREATE_ATTEMPTS) {
    throw lastError instanceof Error ? lastError : new FileSystemError(context.failureMessage);
  }
  const candidatePath = join(
    context.parentDirectory,
    `${context.prefix}${generateTemporaryToken()}${context.suffix}`,
  );
  try {
    const value = await context.createAtPath(candidatePath);
    return { path: candidatePath, value };
  } catch (error: unknown) {
    if (!isAlreadyExistsError(error)) {
      throw error;
    }
    return attemptCreateUniqueTemporary(context, attempt + 1, error);
  }
}

function createUniqueTemporary<ResultType>(
  options: { readonly prefix?: string; readonly parentDirectory?: string } | undefined,
  suffix: string,
  failureMessage: string,
  createAtPath: (candidatePath: string) => Promise<ResultType>,
): Promise<{ readonly path: string; readonly value: ResultType }> {
  try {
    const prefix = options?.prefix ?? "ttunlov-";
    const parentDirectory = options?.parentDirectory ?? TEMPORARY_DIRECTORY;
    return attemptCreateUniqueTemporary(
      { createAtPath, failureMessage, parentDirectory, prefix, suffix },
      0,
      undefined,
    );
  } catch (error: unknown) {
    return Promise.reject(error);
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
