/**
 * Shared digest input, streaming hasher, and callable digest function types for
 * `ttunlov:crypto/digest/*`.
 *
 * @module ttunlov:crypto/digest/types
 */

import type { Disposable } from "ttunlov:shared/types";

/**
 * Accepted in-memory input types for synchronous digest calls and incremental
 * {@link Hasher.update} chunks.
 *
 * @example
 * ```ts
 * import type { SyncDigestInput } from "ttunlov:crypto/digest/types";
 * import { sha256Sync } from "ttunlov:crypto/digest/sha";
 *
 * const input: SyncDigestInput = "hello world";
 * const hash = sha256Sync(input);
 * ```
 */
export type SyncDigestInput = Readonly<Uint8Array> | ArrayBuffer | string;

/**
 * Accepted input types for asynchronous one-shot digest calls.
 *
 * @example
 * ```ts
 * import type { DigestInput } from "ttunlov:crypto/digest/types";
 * import { sha256 } from "ttunlov:crypto/digest/sha";
 *
 * const input: DigestInput = "hello world";
 * const hash = await sha256(input);
 * ```
 */
export type DigestInput = SyncDigestInput | Blob | ReadableStream<Uint8Array>;

/**
 * Incremental hasher handle supporting streaming updates, synchronous
 * finalization, and explicit disposal via `using`.
 *
 * @example
 * ```ts
 * import type { Hasher } from "ttunlov:crypto/digest/types";
 * import { createSHA256Hasher } from "ttunlov:crypto/digest/sha";
 *
 * using hasher: Hasher = createSHA256Hasher();
 * hasher.update("hello ").update("world");
 * const hash = hasher.finalize();
 * ```
 */
export interface Hasher extends Disposable {
  /** Output digest length in bytes. */
  readonly byteLength: number;
  /** `true` after this hasher has been finalized or disposed. */
  readonly disposed: boolean;
  /**
   * Feeds a binary or UTF-8 string chunk into the running digest state.
   *
   * @param chunk Raw bytes, `ArrayBuffer`, or UTF-8 string to hash.
   * @returns This hasher for method chaining.
   * @throws `TypeError` When this hasher has already been finalized or disposed.
   */
  readonly update: (chunk: SyncDigestInput) => this;
  /**
   * Finalizes the digest synchronously, releases underlying state, and returns
   * the raw hash bytes.
   *
   * @returns Raw digest bytes.
   * @throws `TypeError` When this hasher has already been finalized or disposed.
   */
  readonly finalize: () => Uint8Array;
}

/**
 * Asynchronous one-shot digest function with attached algorithm metadata.
 *
 * @example
 * ```ts
 * import type { DigestFunction } from "ttunlov:crypto/digest/types";
 * import { sha256 } from "ttunlov:crypto/digest/sha";
 *
 * const digest: DigestFunction = sha256;
 * const hash = await digest("hello");
 * ```
 */
export interface DigestFunction {
  /**
   * Computes a one-shot digest over binary data, UTF-8 text, a `Blob`, or a
   * `ReadableStream<Uint8Array>`.
   */
  (input: DigestInput): Promise<Uint8Array>;
  /** Canonical lowercase digest name (for example, `"sha-256"` or `"fnv1a-64"`). */
  readonly name: string;
  /** Output digest length in bytes. */
  readonly byteLength: number;
  /** Internal compression block size in bytes (used by HMAC/HKDF/PBKDF2). */
  readonly blockByteLength: number;
  /** `true` when backed by the native Rust crypto host channel. */
  readonly isNative: boolean;
}

/**
 * Synchronous one-shot digest function with attached algorithm metadata.
 *
 * @example
 * ```ts
 * import type { SyncDigestFunction } from "ttunlov:crypto/digest/types";
 * import { sha256Sync } from "ttunlov:crypto/digest/sha";
 *
 * const digest: SyncDigestFunction = sha256Sync;
 * const hash = digest("hello");
 * ```
 */
export interface SyncDigestFunction {
  /** Computes a synchronous one-shot digest over in-memory bytes or UTF-8 text. */
  (input: SyncDigestInput): Uint8Array;
  /** Canonical lowercase digest name (for example, `"sha-256"` or `"fnv1a-64"`). */
  readonly name: string;
  /** Output digest length in bytes. */
  readonly byteLength: number;
  /** Internal compression block size in bytes (used by HMAC/HKDF/PBKDF2). */
  readonly blockByteLength: number;
  /** `true` when backed by the native Rust crypto host channel. */
  readonly isNative: boolean;
}

/**
 * Factory function that creates a fresh disposable {@link Hasher} instance.
 *
 * @example
 * ```ts
 * import type { HasherFactory } from "ttunlov:crypto/digest/types";
 * import { createSHA256Hasher } from "ttunlov:crypto/digest/sha";
 *
 * const makeHasher: HasherFactory = createSHA256Hasher;
 * using hasher = makeHasher();
 * ```
 */
export type HasherFactory = () => Hasher;
