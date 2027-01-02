/**
 * `ttunlov:io/_internal/errors`: Internal filesystem error mapping and
 * abort-signal assertion helpers shared across `ttunlov:io/*` and
 * `ttunlov:web/filesystem`.
 *
 * @module
 * @internal
 */

import { getAbortReason } from "ttunlov:async/abort";
import {
  FileSystemAbortedError,
  FileSystemAlreadyExistsError,
  FileSystemError,
  FileSystemInvalidStateError,
  FileSystemIsDirectoryError,
  FileSystemNotDirectoryError,
  FileSystemNotEmptyError,
  FileSystemNotFoundError,
  FileSystemPermissionDeniedError,
  FileSystemTooManyLinksError,
  FileSystemTypeMismatchError,
} from "ttunlov:io/errors";

const FILE_SYSTEM_ERROR_CONSTRUCTORS: Readonly<
  Record<string, new (message?: string, options?: Readonly<ErrorOptions>) => FileSystemError>
> = {
  NotFound: FileSystemNotFoundError,
  NotFoundError: FileSystemNotFoundError,
  AlreadyExists: FileSystemAlreadyExistsError,
  AlreadyExistsError: FileSystemAlreadyExistsError,
  PermissionDenied: FileSystemPermissionDeniedError,
  NotAllowedError: FileSystemPermissionDeniedError,
  IsADirectory: FileSystemIsDirectoryError,
  IsDirectory: FileSystemIsDirectoryError,
  NotADirectory: FileSystemNotDirectoryError,
  NotDirectory: FileSystemNotDirectoryError,
  DirectoryNotEmpty: FileSystemNotEmptyError,
  NotEmpty: FileSystemNotEmptyError,
  ELOOP: FileSystemTooManyLinksError,
  TooManyLinks: FileSystemTooManyLinksError,
  InvalidStateError: FileSystemInvalidStateError,
  AbortError: FileSystemAbortedError,
  TypeMismatchError: FileSystemTypeMismatchError,
};

/**
 * Constructs the matching `FileSystemError` subclass for a host RPC error
 * name and optional OS/domain error code.
 *
 * @param errorName Host RPC error name.
 * @param message Human-readable error message.
 * @param errorCode Optional OS or domain-specific error code checked before `errorName`.
 * @returns Matching `FileSystemError` subclass instance.
 */
export function createFileSystemError(
  errorName: string,
  message: string,
  errorCode?: string,
): FileSystemError {
  const ErrorConstructor =
    (errorCode === undefined ? undefined : FILE_SYSTEM_ERROR_CONSTRUCTORS[errorCode]) ??
    FILE_SYSTEM_ERROR_CONSTRUCTORS[errorName] ??
    FileSystemError;
  return new ErrorConstructor(message);
}

/**
 * Maps a `FileSystemError` subclass to its corresponding Web File System Access
 * `DOMException` error name.
 *
 * @param error `FileSystemError` instance to classify.
 * @returns Corresponding `DOMException` name.
 */
export function resolveFileSystemDOMErrorName(error: Readonly<FileSystemError>): string {
  if (error instanceof FileSystemNotFoundError) {
    return "NotFoundError";
  }
  if (error instanceof FileSystemPermissionDeniedError) {
    return "NotAllowedError";
  }
  if (error instanceof FileSystemAlreadyExistsError || error instanceof FileSystemNotEmptyError) {
    return "InvalidModificationError";
  }
  if (
    error instanceof FileSystemTypeMismatchError ||
    error instanceof FileSystemIsDirectoryError ||
    error instanceof FileSystemNotDirectoryError
  ) {
    return "TypeMismatchError";
  }
  if (error instanceof FileSystemInvalidStateError) {
    return "InvalidStateError";
  }
  return "UnknownError";
}

/**
 * Converts a `FileSystemError` to a `DOMException` while passing through
 * existing `DOMException` values and non-filesystem errors unchanged.
 *
 * @param error Caught error value to normalize.
 * @returns `DOMException` for `FileSystemError` instances, otherwise the original value.
 */
export function mapFileSystemErrorToDOMException(error: unknown): unknown {
  if (error instanceof DOMException || !(error instanceof FileSystemError)) {
    return error;
  }
  return new DOMException(error.message, resolveFileSystemDOMErrorName(error));
}

/**
 * Throws immediately when `signal` is already aborted, preferring `signal.reason`
 * over `fallbackError()` (or `getAbortReason(signal)` when omitted).
 *
 * @param signal Optional `AbortSignal` to check.
 * @param fallbackError Optional factory returning the module-specific error when `signal.reason` is `undefined`.
 */
export function assertNotAborted(signal?: AbortSignal, fallbackError?: () => Error): void {
  if (signal?.aborted === true) {
    if (signal.reason !== undefined) {
      // oxlint-disable-next-line typescript/only-throw-error -- preserves arbitrary Web AbortSignal.reason values
      throw signal.reason;
    }
    throw fallbackError === undefined ? getAbortReason(signal) : fallbackError();
  }
}
