/**
 * `ttunlov:rpc/errors`: Distinct `Error` subclasses shared across
 * `ttunlov:rpc/*` modules.
 *
 * @module
 */

/**
 * Base error class for all `ttunlov:rpc/*` failures.
 *
 * @example
 * ```ts
 * import { RPCError } from "ttunlov:rpc/errors";
 *
 * const error = new RPCError("RPC operation failed");
 * console.log(error.name);
 * ```
 */
export class RPCError extends Error {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "RPCError";
  }
}

/**
 * Thrown when an RPC transport closes unexpectedly, drops a connection, or
 * encounters a framing failure.
 *
 * @example
 * ```ts
 * import { RPCTransportError } from "ttunlov:rpc/errors";
 *
 * const error = new RPCTransportError("Transport disconnected");
 * console.log(error.name);
 * ```
 */
export class RPCTransportError extends RPCError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "RPCTransportError";
  }
}

/**
 * Thrown when an RPC value cannot be serialized or an incoming protocol
 * message is malformed or exceeds configured session limits.
 *
 * @example
 * ```ts
 * import { RPCSerializationError } from "ttunlov:rpc/errors";
 *
 * const error = new RPCSerializationError("Unsupported value in RPC payload");
 * console.log(error.name);
 * ```
 */
export class RPCSerializationError extends RPCError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "RPCSerializationError";
  }
}

/**
 * Thrown when a remote target does not expose the requested property or the
 * resolved property is not callable.
 *
 * @example
 * ```ts
 * import { RPCMethodNotFoundError } from "ttunlov:rpc/errors";
 *
 * const error = new RPCMethodNotFoundError("Method 'users.archive' was not found");
 * console.log(error.name);
 * ```
 */
export class RPCMethodNotFoundError extends RPCError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "RPCMethodNotFoundError";
  }
}

/**
 * Thrown when attempting to use a disposed RPC stub, pipelined promise, or
 * closed session.
 *
 * @example
 * ```ts
 * import { RPCDisposedError } from "ttunlov:rpc/errors";
 *
 * const error = new RPCDisposedError("Cannot invoke a method on a disposed RPC stub");
 * console.log(error.name);
 * ```
 */
export class RPCDisposedError extends RPCError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "RPCDisposedError";
  }
}

/**
 * Constructor options for `RPCRemoteError`.
 *
 * @example
 * ```ts
 * import type { RPCRemoteErrorOptions } from "ttunlov:rpc/errors";
 * import { RPCRemoteError } from "ttunlov:rpc/errors";
 *
 * const options: RPCRemoteErrorOptions = { remoteName: "InsufficientFundsError" };
 * const error = new RPCRemoteError("Not enough balance", options);
 * console.log(error.remoteName);
 * ```
 */
export interface RPCRemoteErrorOptions extends Readonly<ErrorOptions> {
  /** Original `.name` of the non-built-in error thrown on the remote peer. */
  readonly remoteName?: string;
}

/**
 * Thrown when a remote peer rejects a call with a custom (non-built-in) error.
 * Preserves the remote error's `name` and `message` without exposing remote
 * stack traces.
 *
 * @example
 * ```ts
 * import { RPCRemoteError } from "ttunlov:rpc/errors";
 *
 * const error = new RPCRemoteError("Not enough balance", {
 *   remoteName: "InsufficientFundsError",
 * });
 * console.log(error.remoteName, error.message);
 * ```
 */
export class RPCRemoteError extends RPCError {
  /** Original `.name` of the error thrown on the remote peer. */
  public readonly remoteName: string;

  public constructor(message?: string, options?: RPCRemoteErrorOptions) {
    super(message, options);
    this.name = "RPCRemoteError";
    this.remoteName = options?.remoteName ?? "Error";
  }
}
