/**
 * Distinct `Error` subclasses shared across
 * `ttunlov:io/*` modules (`IOError`, `FileSystemError`, and its specific
 * filesystem error subclasses).
 *
 * @module ttunlov:io/errors
 */

/**
 * Base error class for all `ttunlov:io/*` operations.
 *
 * @example
 * ```ts
 * import { IOError } from "ttunlov:io/errors";
 *
 * const error = new IOError("I/O failure");
 * console.log(error.name); // "IOError"
 * ```
 */
export class IOError extends Error {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "IOError";
  }
}

/**
 * Base error class for filesystem operations across `ttunlov:io/embedded`,
 * `ttunlov:io/filesystem`, `ttunlov:io/memory`, and `ttunlov:io/vfs`.
 *
 * @example
 * ```ts
 * import { FileSystemError } from "ttunlov:io/errors";
 *
 * const error = new FileSystemError("Filesystem operation failed");
 * ```
 */
export class FileSystemError extends IOError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FileSystemError";
  }
}

/**
 * Thrown when a filesystem operation is cancelled via an `AbortSignal`.
 *
 * @example
 * ```ts
 * import { FileSystemAbortedError } from "ttunlov:io/errors";
 *
 * const error = new FileSystemAbortedError("Read aborted");
 * ```
 */
export class FileSystemAbortedError extends FileSystemError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FileSystemAbortedError";
  }
}

/**
 * Thrown when creating a file or directory that already exists.
 *
 * @example
 * ```ts
 * import { FileSystemAlreadyExistsError } from "ttunlov:io/errors";
 *
 * const error = new FileSystemAlreadyExistsError("File already exists");
 * ```
 */
export class FileSystemAlreadyExistsError extends FileSystemError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FileSystemAlreadyExistsError";
  }
}

/**
 * Thrown when operating on a closed, disposed, or otherwise invalid filesystem
 * handle or archive state.
 *
 * @example
 * ```ts
 * import { FileSystemInvalidStateError } from "ttunlov:io/errors";
 *
 * const error = new FileSystemInvalidStateError("File handle is closed");
 * ```
 */
export class FileSystemInvalidStateError extends FileSystemError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FileSystemInvalidStateError";
  }
}

/**
 * Thrown when a file-only operation targets a directory.
 *
 * @example
 * ```ts
 * import { FileSystemIsDirectoryError } from "ttunlov:io/errors";
 *
 * const error = new FileSystemIsDirectoryError("Path is a directory");
 * ```
 */
export class FileSystemIsDirectoryError extends FileSystemError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FileSystemIsDirectoryError";
  }
}

/**
 * Thrown when a directory-only operation targets a non-directory entry.
 *
 * @example
 * ```ts
 * import { FileSystemNotDirectoryError } from "ttunlov:io/errors";
 *
 * const error = new FileSystemNotDirectoryError("Path is not a directory");
 * ```
 */
export class FileSystemNotDirectoryError extends FileSystemError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FileSystemNotDirectoryError";
  }
}

/**
 * Thrown when attempting to remove a non-empty directory without `recursive: true`.
 *
 * @example
 * ```ts
 * import { FileSystemNotEmptyError } from "ttunlov:io/errors";
 *
 * const error = new FileSystemNotEmptyError("Directory is not empty");
 * ```
 */
export class FileSystemNotEmptyError extends FileSystemError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FileSystemNotEmptyError";
  }
}

/**
 * Thrown when a requested file, directory, or parent entry does not exist.
 *
 * @example
 * ```ts
 * import { FileSystemNotFoundError } from "ttunlov:io/errors";
 *
 * const error = new FileSystemNotFoundError("File not found");
 * ```
 */
export class FileSystemNotFoundError extends FileSystemError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FileSystemNotFoundError";
  }
}

/**
 * Thrown when a relative path attempts to escape a confined virtual filesystem
 * root via `..` traversal.
 *
 * @example
 * ```ts
 * import { FileSystemPathEscapeError } from "ttunlov:io/errors";
 *
 * const error = new FileSystemPathEscapeError("Path escapes root");
 * ```
 */
export class FileSystemPathEscapeError extends FileSystemError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FileSystemPathEscapeError";
  }
}

/**
 * Thrown when the operating system or host policy denies access to a path.
 *
 * @example
 * ```ts
 * import { FileSystemPermissionDeniedError } from "ttunlov:io/errors";
 *
 * const error = new FileSystemPermissionDeniedError("Permission denied");
 * ```
 */
export class FileSystemPermissionDeniedError extends FileSystemError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FileSystemPermissionDeniedError";
  }
}

/**
 * Thrown when symbolic link resolution encounters a cycle or exceeds the
 * traversal limit.
 *
 * @example
 * ```ts
 * import { FileSystemTooManyLinksError } from "ttunlov:io/errors";
 *
 * const error = new FileSystemTooManyLinksError("Symbolic link loop detected");
 * ```
 */
export class FileSystemTooManyLinksError extends FileSystemError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FileSystemTooManyLinksError";
  }
}

/**
 * Thrown when an entry's kind does not match the expected entry kind.
 *
 * @example
 * ```ts
 * import { FileSystemTypeMismatchError } from "ttunlov:io/errors";
 *
 * const error = new FileSystemTypeMismatchError("Expected a file entry");
 * ```
 */
export class FileSystemTypeMismatchError extends FileSystemError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FileSystemTypeMismatchError";
  }
}
