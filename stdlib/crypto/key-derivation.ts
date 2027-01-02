/**
 * Derives cryptographic keys using `HKDF` and
 * `PBKDF2-HMAC`.
 *
 * @module ttunlov:crypto/key-derivation
 */

import type { CryptographicDigestAlgorithm } from "ttunlov:crypto/digest";
import { bytesFromSource } from "ttunlov:bytes/buffer";
import {
  requireNativeCryptoCiphersChannel,
  resolveNativeHashName,
} from "ttunlov:crypto/_internal/channels";
import { importKeyBytes, releaseNativeKey } from "ttunlov:crypto/_internal/keys";
import { encodeBytes } from "ttunlov:encoding/hex";

const BITS_PER_BYTE = 8;

/**
 * Parameters for {@link deriveHKDF}.
 *
 * @example
 * ```ts
 * import type { HKDFOptions } from "ttunlov:crypto/key-derivation";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 *
 * const options: HKDFOptions = {
 *   hash: DIGEST_ALGORITHMS.sha256,
 *   inputKeyMaterial: new Uint8Array(32),
 *   salt: new Uint8Array(16),
 *   info: "session-key",
 *   outputByteLength: 32,
 * };
 * ```
 */
export interface HKDFOptions {
  /** Hash algorithm used by HKDF-Extract and HKDF-Expand. */
  readonly hash: CryptographicDigestAlgorithm;
  /** Input keying material (raw bytes or UTF-8 string). */
  readonly inputKeyMaterial: Readonly<Uint8Array> | string;
  /**
   * Non-secret salt bytes.
   *
   * @default `new Uint8Array(0)`
   */
  readonly salt?: Readonly<Uint8Array>;
  /**
   * Application-specific context bytes or UTF-8 string.
   *
   * @default `new Uint8Array(0)`
   */
  readonly info?: Readonly<Uint8Array> | string;
  /** Number of output bytes to derive (non-negative integer). */
  readonly outputByteLength: number;
}

/**
 * Parameters for {@link derivePBKDF2}.
 *
 * @example
 * ```ts
 * import type { PBKDF2Options } from "ttunlov:crypto/key-derivation";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 *
 * const options: PBKDF2Options = {
 *   hash: DIGEST_ALGORITHMS.sha256,
 *   password: "correct horse battery staple",
 *   salt: new Uint8Array(16),
 *   iterationCount: 100_000,
 *   outputByteLength: 32,
 * };
 * ```
 */
export interface PBKDF2Options {
  /** Hash algorithm used by PBKDF2-HMAC. */
  readonly hash: CryptographicDigestAlgorithm;
  /** Password bytes or UTF-8 string. */
  readonly password: Readonly<Uint8Array> | string;
  /** Random salt bytes. */
  readonly salt: Readonly<Uint8Array>;
  /** Positive integer iteration count. */
  readonly iterationCount: number;
  /** Positive integer number of output bytes to derive. */
  readonly outputByteLength: number;
}

function validateOutputByteLength(outputByteLength: number, allowZero: boolean): void {
  if (!Number.isInteger(outputByteLength) || outputByteLength < (allowZero ? 0 : 1)) {
    throw new RangeError(
      `Expected ${allowZero ? "non-negative" : "positive"} integer outputByteLength`,
    );
  }
}

/**
 * Derives keying material using `HKDF`.
 *
 * @param options HKDF hash, input keying material, optional salt/info, and output byte length.
 * @returns Derived key bytes.
 * @throws `RangeError` When `outputByteLength` is negative or not an integer.
 * @throws `TypeError` When `hash` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 * import { deriveHKDF } from "ttunlov:crypto/key-derivation";
 *
 * const derived = await deriveHKDF({
 *   hash: DIGEST_ALGORITHMS.sha256,
 *   inputKeyMaterial: new Uint8Array([1, 2, 3, 4]),
 *   salt: new Uint8Array([5, 6, 7, 8]),
 *   info: "example-context",
 *   outputByteLength: 32,
 * });
 * ```
 */
export function deriveHKDF(options: HKDFOptions): Promise<Uint8Array> {
  try {
    const nativeHash = resolveNativeHashName(options.hash);
    validateOutputByteLength(options.outputByteLength, true);
    const inputBytes = bytesFromSource(options.inputKeyMaterial);
    const saltHex = options.salt === undefined ? "" : encodeBytes(options.salt);
    const infoHex = options.info === undefined ? "" : encodeBytes(bytesFromSource(options.info));

    const baseKey = importKeyBytes("raw", inputBytes, { name: "HKDF" }, false, ["deriveBits"]);
    try {
      return Promise.resolve(
        requireNativeCryptoCiphersChannel().callBinary("derive_bits", {
          algorithm: {
            name: "HKDF",
            hash: nativeHash,
            salt: saltHex,
            info: infoHex,
          },
          keyId: baseKey.id,
          length: options.outputByteLength * BITS_PER_BYTE,
        }),
      );
    } finally {
      releaseNativeKey(baseKey.id);
    }
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Derives keying material from a password using `PBKDF2-HMAC`.
 *
 * @param options PBKDF2 hash, password, salt, iteration count, and output byte length.
 * @returns Derived key bytes.
 * @throws `RangeError` When `iterationCount` or `outputByteLength` is not a positive integer.
 * @throws `TypeError` When `hash` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 * import { derivePBKDF2 } from "ttunlov:crypto/key-derivation";
 *
 * const derived = await derivePBKDF2({
 *   hash: DIGEST_ALGORITHMS.sha256,
 *   password: "password",
 *   salt: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
 *   iterationCount: 10_000,
 *   outputByteLength: 32,
 * });
 * ```
 */
export function derivePBKDF2(options: PBKDF2Options): Promise<Uint8Array> {
  try {
    const nativeHash = resolveNativeHashName(options.hash);
    if (!Number.isInteger(options.iterationCount) || options.iterationCount < 1) {
      throw new RangeError("Expected positive integer iterationCount");
    }
    validateOutputByteLength(options.outputByteLength, false);

    const passwordBytes = bytesFromSource(options.password);
    const saltHex = encodeBytes(options.salt);
    const baseKey = importKeyBytes("raw", passwordBytes, { name: "PBKDF2" }, false, ["deriveBits"]);
    try {
      return Promise.resolve(
        requireNativeCryptoCiphersChannel().callBinary("derive_bits", {
          algorithm: {
            name: "PBKDF2",
            hash: nativeHash,
            salt: saltHex,
            iterations: options.iterationCount,
          },
          keyId: baseKey.id,
          length: options.outputByteLength * BITS_PER_BYTE,
        }),
      );
    } finally {
      releaseNativeKey(baseKey.id);
    }
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
