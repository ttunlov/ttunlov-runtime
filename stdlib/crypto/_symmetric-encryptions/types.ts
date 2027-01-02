/**
 * `ttunlov:crypto/_symmetric-encryptions/types`: Shared internal provider
 * contract for symmetric encryption and key-wrapping families. Not part of the
 * public API surface.
 *
 * @module
 * @internal
 */

import type { Disposable } from "ttunlov:shared/types";

/**
 * Supported symmetric encryption and key-wrapping algorithms.
 *
 * @example
 * ```ts
 * import {
 *   SYMMETRIC_ALGORITHMS,
 *   generateSymmetricKey,
 * } from "ttunlov:crypto/symmetric-encryption";
 *
 * using key = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM);
 * ```
 */
export const SYMMETRIC_ALGORITHMS: {
  readonly aesGCM: "aes-gcm";
  readonly aesCBC: "aes-cbc";
  readonly aesCTR: "aes-ctr";
  readonly chaCha20Poly1305: "chacha20-poly1305";
  readonly aesKW: "aes-kw";
} = {
  aesGCM: "aes-gcm",
  aesCBC: "aes-cbc",
  aesCTR: "aes-ctr",
  chaCha20Poly1305: "chacha20-poly1305",
  aesKW: "aes-kw",
} as const;

/**
 * Union of supported symmetric algorithm identifiers.
 *
 * @example
 * ```ts
 * import type { SymmetricAlgorithm } from "ttunlov:crypto/symmetric-encryption";
 * import { SYMMETRIC_ALGORITHMS } from "ttunlov:crypto/symmetric-encryption";
 *
 * const algorithm: SymmetricAlgorithm = SYMMETRIC_ALGORITHMS.aesGCM;
 * ```
 */
export type SymmetricAlgorithm = (typeof SYMMETRIC_ALGORITHMS)[keyof typeof SYMMETRIC_ALGORITHMS];

/**
 * Supported AES key sizes in bits.
 *
 * @example
 * ```ts
 * import type { AESKeyLengthBits } from "ttunlov:crypto/symmetric-encryption";
 *
 * const bits: AESKeyLengthBits = 256;
 * ```
 */
export type AESKeyLengthBits = 128 | 192 | 256;

/**
 * Disposable handle for a native symmetric secret key.
 *
 * @example
 * ```ts
 * import type { SymmetricKey } from "ttunlov:crypto/symmetric-encryption";
 * import {
 *   SYMMETRIC_ALGORITHMS,
 *   generateSymmetricKey,
 * } from "ttunlov:crypto/symmetric-encryption";
 *
 * using key: SymmetricKey = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM);
 * ```
 */
export interface SymmetricKey extends Disposable {
  /** Symmetric algorithm bound to this key. */
  readonly algorithm: SymmetricAlgorithm;
  /** Key size in bits. */
  readonly keyLengthBits: number;
  /** Whether the key material may be exported or wrapped. */
  readonly isExtractable: boolean;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/**
 * Options for {@link generateSymmetricKey}.
 *
 * @example
 * ```ts
 * import type { GenerateSymmetricKeyOptions } from "ttunlov:crypto/symmetric-encryption";
 *
 * const options: GenerateSymmetricKeyOptions = { keyLengthBits: 256, isExtractable: false };
 * ```
 */
export interface GenerateSymmetricKeyOptions {
  /**
   * AES key length in bits (ignored for `ChaCha20-Poly1305`).
   *
   * @default `256`
   */
  readonly keyLengthBits?: AESKeyLengthBits;
  /**
   * Whether the generated key can be exported or wrapped.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/**
 * Options for importing or unwrapping a symmetric key.
 *
 * @example
 * ```ts
 * import type { ImportSymmetricKeyOptions } from "ttunlov:crypto/symmetric-encryption";
 *
 * const options: ImportSymmetricKeyOptions = { isExtractable: true };
 * ```
 */
export interface ImportSymmetricKeyOptions {
  /**
   * Whether the imported key can be exported or wrapped.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/**
 * Parameters for `AES-GCM` encryption and decryption.
 *
 * @example
 * ```ts
 * import type { AESGCMParameters } from "ttunlov:crypto/symmetric-encryption";
 *
 * const parameters: AESGCMParameters = {
 *   initializationVector: new Uint8Array(12),
 *   tagLengthBits: 128,
 * };
 * ```
 */
export interface AESGCMParameters {
  /** Unique 12-byte or 16-byte nonce. */
  readonly initializationVector: Readonly<Uint8Array>;
  /**
   * Optional additional authenticated data.
   *
   * @default `new Uint8Array(0)`
   */
  readonly additionalAuthenticatedData?: Readonly<Uint8Array>;
  /**
   * Authentication tag size in bits.
   *
   * @default `128`
   */
  readonly tagLengthBits?: 32 | 64 | 96 | 104 | 112 | 120 | 128;
}

/**
 * Parameters for `AES-CBC` encryption and decryption.
 *
 * @example
 * ```ts
 * import type { AESCBCParameters } from "ttunlov:crypto/symmetric-encryption";
 *
 * const parameters: AESCBCParameters = {
 *   initializationVector: new Uint8Array(16),
 * };
 * ```
 */
export interface AESCBCParameters {
  /** 16-byte initialization vector. */
  readonly initializationVector: Readonly<Uint8Array>;
}

/**
 * Parameters for `AES-CTR` encryption and decryption.
 *
 * @example
 * ```ts
 * import type { AESCTRParameters } from "ttunlov:crypto/symmetric-encryption";
 *
 * const parameters: AESCTRParameters = {
 *   counter: new Uint8Array(16),
 *   counterLengthBits: 64,
 * };
 * ```
 */
export interface AESCTRParameters {
  /** 16-byte initial counter block. */
  readonly counter: Readonly<Uint8Array>;
  /**
   * Number of right-most counter bits incremented per block (`1` to `128`).
   *
   * @default `64`
   */
  readonly counterLengthBits?: number;
}

/**
 * Parameters for `ChaCha20-Poly1305` encryption and decryption.
 *
 * @example
 * ```ts
 * import type { ChaCha20Poly1305Parameters } from "ttunlov:crypto/symmetric-encryption";
 *
 * const parameters: ChaCha20Poly1305Parameters = {
 *   initializationVector: new Uint8Array(12),
 * };
 * ```
 */
export interface ChaCha20Poly1305Parameters {
  /** Unique 12-byte nonce. */
  readonly initializationVector: Readonly<Uint8Array>;
  /**
   * Optional additional authenticated data.
   *
   * @default `new Uint8Array(0)`
   */
  readonly additionalAuthenticatedData?: Readonly<Uint8Array>;
}

/**
 * Cipher parameter object accepted by {@link encrypt} and {@link decrypt}.
 *
 * @example
 * ```ts
 * import type { SymmetricCipherParameters } from "ttunlov:crypto/symmetric-encryption";
 *
 * const parameters: SymmetricCipherParameters = {
 *   initializationVector: new Uint8Array(12),
 * };
 * ```
 */
export type SymmetricCipherParameters =
  | AESGCMParameters
  | AESCBCParameters
  | AESCTRParameters
  | ChaCha20Poly1305Parameters;

/**
 * Native key handle metadata returned by a symmetric encryption provider.
 */
export interface SymmetricKeyRecord {
  /** Internal key identifier. */
  readonly id: number;
  /** Key size in bits. */
  readonly keyLengthBits: number;
}

/**
 * Common internal contract implemented by each symmetric encryption family
 * under `stdlib/crypto/_symmetric-encryptions/*`.
 */
export interface SymmetricEncryptionProvider<Algorithm extends string = string> {
  /** Canonical algorithm identifier (for example, `"aes-gcm"`). */
  readonly algorithm: Algorithm;
  /** Canonical native crypto algorithm name (for example, `"AES-GCM"`). */
  readonly nativeAlgorithmName: string;
  /** Native key usages granted when generating, importing, or unwrapping keys. */
  readonly allowedUsages: readonly string[];
  /** Whether this algorithm supports `encrypt` and `decrypt`. */
  readonly supportsCipherOperations: boolean;
  /** Whether this algorithm supports `wrapKey` and `unwrapKey`. */
  readonly supportsKeyWrap: boolean;
  /** Generates a fresh native secret key. */
  readonly generateKey: (
    keyLengthBits: number | undefined,
    isExtractable: boolean,
  ) => SymmetricKeyRecord;
  /** Imports raw secret key bytes into native storage. */
  readonly importRawKey: (
    rawKey: Readonly<Uint8Array>,
    isExtractable: boolean,
  ) => SymmetricKeyRecord;
  /** Imports a JWK secret key into native storage. */
  readonly importJWKKey: (
    jwk: Readonly<Record<string, unknown>>,
    isExtractable: boolean,
  ) => SymmetricKeyRecord;
  /** Encrypts plaintext bytes using `keyId` and cipher-specific parameters. */
  readonly encrypt: (
    keyId: number,
    parameters: unknown,
    plaintext: Readonly<Uint8Array>,
  ) => Uint8Array;
  /** Decrypts ciphertext bytes using `keyId` and cipher-specific parameters. */
  readonly decrypt: (
    keyId: number,
    parameters: unknown,
    ciphertext: Readonly<Uint8Array>,
  ) => Uint8Array;
}
