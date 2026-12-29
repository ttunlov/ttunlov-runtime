/**
 * `ttunlov:io/_internal`: Internal path normalization, abort-signal,
 * filesystem error mapping, and observer RPC helpers shared across
 * `ttunlov:io/*` and `ttunlov:web/filesystem`.
 *
 * @module
 * @internal
 */
import {
  FileSystemAbortedError,
  FileSystemAlreadyExistsError,
  FileSystemError,
  FileSystemInvalidStateError,
  FileSystemIsDirectoryError,
  FileSystemNotDirectoryError,
  FileSystemNotEmptyError,
  FileSystemNotFoundError,
  FileSystemPathEscapeError,
  FileSystemPermissionDeniedError,
  FileSystemTooManyLinksError,
  FileSystemTypeMismatchError,
} from "ttunlov:io/errors";

/**
 * Raw filesystem observer change record returned by the host
 * `observer_take_records` RPC operation.
 */
export interface RawObserverRecord {
  readonly changedKind: "file" | "directory" | null;
  readonly changedName: string | null;
  readonly changedPath: string | null;
  readonly relativePathComponents: readonly string[];
  readonly relativePathMovedFrom: readonly string[] | null;
  readonly rootPath: string;
  readonly type: FileSystemChangeType;
}

/**
 * Synchronous JSON-RPC invocation function used by filesystem observer helpers.
 */
export type ObserverRPCCaller = <ResponseType>(
  operation: string,
  payload: Readonly<Record<string, unknown>>,
) => ResponseType;

const FILE_SYSTEM_ERROR_CONSTRUCTORS: Readonly<
  Record<string, new (message?: string, options?: ErrorOptions) => FileSystemError>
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
    (errorCode !== undefined ? FILE_SYSTEM_ERROR_CONSTRUCTORS[errorCode] : undefined) ??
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
export function resolveFileSystemDOMErrorName(error: FileSystemError): string {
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
 * Drains queued {@link RawObserverRecord} entries for `observerId` from the host bridge.
 *
 * @param callRPC Synchronous filesystem RPC caller.
 * @param observerId Host-assigned observer identifier.
 * @returns Queued observer records in arrival order.
 */
export function takeObserverRecords(
  callRPC: ObserverRPCCaller,
  observerId: number,
): readonly RawObserverRecord[] {
  return callRPC<{ readonly records: readonly RawObserverRecord[] }>("observer_take_records", {
    observerId,
  }).records;
}

/**
 * Splits a relative path into normalized non-empty segments, resolving `.` and `..`.
 *
 * When `options.throwOnEscape` is `true`, `..` segments that would traverse above
 * the root throw `FileSystemPathEscapeError`. Otherwise, they are clamped at root.
 *
 * @param rawPath Raw slash- or backslash-delimited path string.
 * @param options Normalization behavior configuration.
 * @returns Normalized array of path segments.
 * @throws `FileSystemPathEscapeError` When `options.throwOnEscape` is `true` and the path escapes root.
 */
export function splitRelativePathSegments(
  rawPath: string,
  options: { readonly throwOnEscape: boolean },
): string[] {
  const normalized = rawPath.replaceAll("\\", "/");
  const rawParts = normalized.split("/");
  const segments: string[] = [];

  for (let index = 0; index < rawParts.length; index += 1) {
    const part = rawParts[index];
    if (part === undefined || part.length === 0 || part === ".") {
      continue;
    }
    if (part === "..") {
      if (segments.length === 0) {
        if (options.throwOnEscape) {
          throw new FileSystemPathEscapeError(`Path escapes virtual filesystem root: ${rawPath}`);
        }
        continue;
      }
      segments.pop();
      continue;
    }
    segments.push(part);
  }

  return segments;
}

/**
 * Returns the abort reason from `signal` when present, or constructs a default
 * `AbortError` `DOMException` (falling back to `FileSystemAbortedError` when
 * `DOMException` is unavailable).
 *
 * @param signal Optional `AbortSignal` whose abort reason should be reused.
 * @returns Error instance representing the aborted operation.
 */
export function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason !== undefined) {
    return signal.reason as Error;
  }
  if (typeof DOMException === "function") {
    return new DOMException("The operation was aborted", "AbortError");
  }
  return new FileSystemAbortedError("The operation was aborted");
}

/**
 * Throws immediately when `signal` is already aborted, preferring `signal.reason`
 * over `fallbackError()` (or `createAbortError(signal)` when omitted).
 *
 * @param signal Optional `AbortSignal` to check.
 * @param fallbackError Optional factory returning the module-specific error when `signal.reason` is `undefined`.
 */
export function assertNotAborted(signal?: AbortSignal, fallbackError?: () => Error): void {
  if (signal?.aborted) {
    if (signal.reason !== undefined) {
      throw signal.reason;
    }
    throw fallbackError === undefined ? createAbortError(signal) : fallbackError();
  }
}
