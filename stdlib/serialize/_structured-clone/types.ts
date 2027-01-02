/** Shared structured-clone error class, public option types, and internal codec state.
 *
 * @module ttunlov:serialize/_structured-clone/types
 * @internal
 */

/**
 * Thrown when a value cannot be serialized, transferred, or deserialized by
 * the structured-clone codec.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause when `options?.cause` is provided.
 * - `message`: Diagnostic message.
 * - `name`: Always `"StructuredCloneError"`.
 * - `stack`: Error stack trace.
 *
 * @example
 * ```ts
 * import { serialize, StructuredCloneError } from "ttunlov:serialize/structured-clone";
 *
 * try {
 *   serialize(() => "not cloneable");
 * } catch (error: unknown) {
 *   if (error instanceof StructuredCloneError) {
 *     console.log(`Caught ${error.name}: ${error.message}`);
 *   }
 * }
 * ```
 */
export class StructuredCloneError extends Error {
  /**
   * Creates a new `StructuredCloneError` with `name === "StructuredCloneError"`.
   *
   * @param message Diagnostic message.
   * @param options Standard `ErrorOptions` (`{ readonly cause?: unknown }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "StructuredCloneError";
  }
}

/**
 * JSON-encoded string produced by `serialize()` and consumed by `deserialize()`.
 *
 * @example
 * ```ts
 * import type { StructuredClonePayload } from "ttunlov:serialize/structured-clone";
 * import { deserialize, serialize } from "ttunlov:serialize/structured-clone";
 *
 * const payload: StructuredClonePayload = serialize({ ok: true });
 * console.log(deserialize(payload));
 * ```
 */
export type StructuredClonePayload = string;

/**
 * Serialized representation returned by `StructuredCloneOptions.encodeTransferable`.
 *
 * @example
 * ```ts
 * import type { EncodedTransferable } from "ttunlov:serialize/structured-clone";
 *
 * const encoded: EncodedTransferable = { kind: "custom", data: { id: 1 } };
 * console.log(encoded.kind);
 * ```
 */
export interface EncodedTransferable {
  /** Transferable payload passed verbatim to `decodeTransferable`. */
  readonly data: unknown;
  /** Type discriminator identifying how to reconstruct the transferable. */
  readonly kind: string;
}

/**
 * Options accepted by `serialize()` and `clone()`.
 *
 * @example
 * ```ts
 * import type { StructuredCloneOptions } from "ttunlov:serialize/structured-clone";
 * import { clone } from "ttunlov:serialize/structured-clone";
 *
 * const buffer = new ArrayBuffer(8);
 * const options: StructuredCloneOptions = { transfer: [buffer] };
 * const copy = clone({ buffer }, options);
 * console.log(copy.buffer.byteLength);
 * ```
 */
export interface StructuredCloneOptions {
  /**
   * Optional hook invoked for non-primitive objects to encode host-specific
   * transferables (for example `MessagePort` handles). Return `null` to fall
   * back to standard structured-clone serialization.
   */
  readonly encodeTransferable?: (value: unknown) => EncodedTransferable | null;
  /**
   * Optional list of transferable objects to validate and detach on success
   * (such as `ArrayBuffer` instances).
   */
  readonly transfer?: readonly unknown[];
}

/**
 * Options accepted by `deserialize()`.
 *
 * @example
 * ```ts
 * import type { StructuredCloneDeserializeOptions } from "ttunlov:serialize/structured-clone";
 * import { deserialize, serialize } from "ttunlov:serialize/structured-clone";
 *
 * const options: StructuredCloneDeserializeOptions = {
 *   decodeTransferable(kind, data) {
 *     return { kind, data };
 *   },
 * };
 * console.log(deserialize(serialize({ count: 1 }), options));
 * ```
 */
export interface StructuredCloneDeserializeOptions {
  /**
   * Optional hook invoked to reconstruct values previously encoded by
   * `StructuredCloneOptions.encodeTransferable`.
   */
  readonly decodeTransferable?: (kind: string, data: unknown) => unknown;
}

export interface SerializedEnvelope {
  readonly nodes: readonly Readonly<Record<string, unknown>>[];
  readonly root: unknown;
}

export interface SerializeContext {
  readonly encodeTransferable: ((value: unknown) => EncodedTransferable | null) | undefined;
  readonly nodes: Record<string, unknown>[];
  readonly seen: Map<object, number>;
  readonly transferSet: Set<object>;
}

export interface DecodeContext {
  readonly decodeTransferable: ((kind: string, data: unknown) => unknown) | undefined;
  readonly instances: Map<number, unknown>;
  readonly nodes: readonly Readonly<Record<string, unknown>>[];
}

export const detachedBuffers: WeakSet<ArrayBuffer> = new WeakSet<ArrayBuffer>();
