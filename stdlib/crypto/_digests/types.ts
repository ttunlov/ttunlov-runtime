/**
 * `ttunlov:crypto/_digests/types`: Shared internal provider contract for
 * digest families under `stdlib/crypto/_digests/*`. Not part of the public API
 * surface.
 *
 * @module
 * @internal
 */

import type { Disposable } from "ttunlov:shared/types";

/**
 * Supported cryptographic and non-cryptographic digest algorithms.
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS, digest } from "ttunlov:crypto/digest";
 *
 * const sha256 = await digest(DIGEST_ALGORITHMS.sha256, "hello");
 * const fnv64 = await digest(DIGEST_ALGORITHMS.fnv1a64, "hello");
 * ```
 */
export const DIGEST_ALGORITHMS: {
  readonly md5: "md5";
  readonly sha1: "sha-1";
  readonly sha256: "sha-256";
  readonly sha384: "sha-384";
  readonly sha512: "sha-512";
  readonly fnv1a32: "fnv1a-32";
  readonly fnv1a64: "fnv1a-64";
  readonly fnv1a128: "fnv1a-128";
  readonly fnv1a256: "fnv1a-256";
  readonly fnv1a512: "fnv1a-512";
  readonly fnv1a1024: "fnv1a-1024";
} = {
  md5: "md5",
  sha1: "sha-1",
  sha256: "sha-256",
  sha384: "sha-384",
  sha512: "sha-512",
  fnv1a32: "fnv1a-32",
  fnv1a64: "fnv1a-64",
  fnv1a128: "fnv1a-128",
  fnv1a256: "fnv1a-256",
  fnv1a512: "fnv1a-512",
  fnv1a1024: "fnv1a-1024",
} as const;

/**
 * Union of all supported digest algorithm identifiers.
 *
 * @example
 * ```ts
 * import type { DigestAlgorithm } from "ttunlov:crypto/digest";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 *
 * const algorithm: DigestAlgorithm = DIGEST_ALGORITHMS.sha256;
 * ```
 */
export type DigestAlgorithm = (typeof DIGEST_ALGORITHMS)[keyof typeof DIGEST_ALGORITHMS];

/**
 * Narrowed subset of {@link DigestAlgorithm} containing cryptographically
 * secure hash algorithms suitable for HMAC, HKDF, PBKDF2, RSA-OAEP, and
 * digital signatures.
 *
 * @example
 * ```ts
 * import type { CryptographicDigestAlgorithm } from "ttunlov:crypto/digest";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 *
 * const algorithm: CryptographicDigestAlgorithm = DIGEST_ALGORITHMS.sha256;
 * ```
 */
export type CryptographicDigestAlgorithm =
  | typeof DIGEST_ALGORITHMS.sha1
  | typeof DIGEST_ALGORITHMS.sha256
  | typeof DIGEST_ALGORITHMS.sha384
  | typeof DIGEST_ALGORITHMS.sha512;

/**
 * Narrowed subset of {@link DigestAlgorithm} containing fast non-cryptographic
 * hash algorithms (not suitable for security-sensitive operations).
 *
 * @example
 * ```ts
 * import type { NonCryptographicDigestAlgorithm } from "ttunlov:crypto/digest";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 *
 * const algorithm: NonCryptographicDigestAlgorithm = DIGEST_ALGORITHMS.fnv1a64;
 * ```
 */
export type NonCryptographicDigestAlgorithm =
  | typeof DIGEST_ALGORITHMS.md5
  | typeof DIGEST_ALGORITHMS.fnv1a32
  | typeof DIGEST_ALGORITHMS.fnv1a64
  | typeof DIGEST_ALGORITHMS.fnv1a128
  | typeof DIGEST_ALGORITHMS.fnv1a256
  | typeof DIGEST_ALGORITHMS.fnv1a512
  | typeof DIGEST_ALGORITHMS.fnv1a1024;

/**
 * Accepted in-memory input types for synchronous {@link digestSync} calls.
 *
 * @example
 * ```ts
 * import type { SyncDigestInput } from "ttunlov:crypto/digest";
 * import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";
 *
 * const input: SyncDigestInput = "hello world";
 * const hash = digestSync(DIGEST_ALGORITHMS.sha256, input);
 * ```
 */
export type SyncDigestInput = Readonly<Uint8Array> | ArrayBuffer | string;

/**
 * Accepted input types for one-shot {@link digest} calls.
 *
 * @example
 * ```ts
 * import type { DigestInput } from "ttunlov:crypto/digest";
 * import { DIGEST_ALGORITHMS, digest } from "ttunlov:crypto/digest";
 *
 * const input: DigestInput = "hello world";
 * const hash = await digest(DIGEST_ALGORITHMS.sha256, input);
 * ```
 */
export type DigestInput =
  | Readonly<Uint8Array>
  | ArrayBuffer
  | string
  | Blob
  | ReadableStream<Uint8Array>;

/**
 * Incremental hasher handle supporting streaming updates and explicit disposal
 * via `using`.
 *
 * @example
 * ```ts
 * import type { Hasher } from "ttunlov:crypto/digest";
 * import { DIGEST_ALGORITHMS, createHasher } from "ttunlov:crypto/digest";
 *
 * using hasher: Hasher = createHasher(DIGEST_ALGORITHMS.sha256);
 * hasher.update("hello ").update("world");
 * const hash = await hasher.finalize();
 * ```
 */
export interface Hasher extends Disposable {
  /** Digest algorithm configured for this hasher. */
  readonly algorithm: DigestAlgorithm;
  /** Output digest length in bytes. */
  readonly byteLength: number;
  /** `true` after this hasher has been finalized or disposed. */
  readonly disposed: boolean;
  /**
   * Feeds a binary or UTF-8 string chunk into the running digest state.
   *
   * @param chunk Raw bytes or UTF-8 string to hash.
   * @returns This hasher for method chaining.
   * @throws `TypeError` When this hasher has already been finalized or disposed.
   */
  readonly update: (chunk: Readonly<Uint8Array> | string) => this;
  /**
   * Finalizes the digest, releases underlying state, and returns the raw hash
   * bytes.
   *
   * @returns Raw digest bytes.
   * @throws `TypeError` When this hasher has already been finalized or disposed.
   */
  readonly finalize: () => Promise<Uint8Array>;
}

/**
 * Incremental hasher handle returned by a {@link DigestProvider}.
 */
export interface DigestProviderHasher<Algorithm extends string = string> extends Disposable {
  /** Digest algorithm configured for this hasher. */
  readonly algorithm: Algorithm;
  /** Output digest length in bytes. */
  readonly byteLength: number;
  /** `true` after this hasher has been finalized or disposed. */
  readonly disposed: boolean;
  /** Feeds a binary or UTF-8 string chunk into the running digest state. */
  readonly update: (chunk: Readonly<Uint8Array> | string) => this;
  /** Finalizes the digest, releases underlying state, and returns the raw hash bytes. */
  readonly finalize: () => Promise<Uint8Array>;
}

/**
 * Common internal contract implemented by each digest family under
 * `stdlib/crypto/_digests/*`.
 */
export interface DigestProvider<Algorithm extends string = string> {
  /** Canonical algorithm identifier (for example, `"sha-256"` or `"fnv1a-64"`). */
  readonly algorithm: Algorithm;
  /** Output digest size in bytes. */
  readonly byteLength: number;
  /** Creates a new disposable incremental hasher for this algorithm. */
  readonly createHasher: () => DigestProviderHasher<Algorithm>;
  /** Computes a synchronous one-shot digest over a contiguous byte buffer. */
  readonly digestBytes: (bytes: Readonly<Uint8Array>) => Uint8Array;
}
