/**
 * `ttunlov:crypto/_asymmetric-encryptions/types`: Shared internal provider
 * contract for asymmetric encryption families. Not part of the public API
 * surface.
 *
 * @module
 * @internal
 */

import type { CryptographicDigestAlgorithm } from "ttunlov:crypto/digest";
import type { Disposable } from "ttunlov:shared/types";

/**
 * Supported asymmetric encryption algorithms.
 *
 * @example
 * ```ts
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   generateKeyPair,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP);
 * ```
 */
export const ASYMMETRIC_ENCRYPTION_ALGORITHMS: {
  readonly rsaOAEP: "rsa-oaep";
} = {
  rsaOAEP: "rsa-oaep",
} as const;

/**
 * Union of supported asymmetric encryption algorithm identifiers.
 *
 * @example
 * ```ts
 * import type { AsymmetricEncryptionAlgorithm } from "ttunlov:crypto/asymmetric-encryption";
 * import { ASYMMETRIC_ENCRYPTION_ALGORITHMS } from "ttunlov:crypto/asymmetric-encryption";
 *
 * const algorithm: AsymmetricEncryptionAlgorithm = ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP;
 * ```
 */
export type AsymmetricEncryptionAlgorithm =
  (typeof ASYMMETRIC_ENCRYPTION_ALGORITHMS)[keyof typeof ASYMMETRIC_ENCRYPTION_ALGORITHMS];

/**
 * Disposable handle for a native asymmetric encryption public key.
 *
 * @example
 * ```ts
 * import type { AsymmetricEncryptionPublicKey } from "ttunlov:crypto/asymmetric-encryption";
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   generateKeyPair,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP);
 * const publicKey: AsymmetricEncryptionPublicKey = pair.publicKey;
 * ```
 */
export interface AsymmetricEncryptionPublicKey extends Disposable {
  /** Asymmetric encryption algorithm bound to this key. */
  readonly algorithm: AsymmetricEncryptionAlgorithm;
  /** Hash algorithm bound to this OAEP key. */
  readonly hash: CryptographicDigestAlgorithm;
  /** RSA modulus length in bits. */
  readonly modulusLengthBits: number;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/**
 * Disposable handle for a native asymmetric decryption private key.
 *
 * @example
 * ```ts
 * import type { AsymmetricEncryptionPrivateKey } from "ttunlov:crypto/asymmetric-encryption";
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   generateKeyPair,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP);
 * const privateKey: AsymmetricEncryptionPrivateKey = pair.privateKey;
 * ```
 */
export interface AsymmetricEncryptionPrivateKey extends Disposable {
  /** Asymmetric encryption algorithm bound to this key. */
  readonly algorithm: AsymmetricEncryptionAlgorithm;
  /** Hash algorithm bound to this OAEP key. */
  readonly hash: CryptographicDigestAlgorithm;
  /** RSA modulus length in bits. */
  readonly modulusLengthBits: number;
  /** Whether the private key material may be exported. */
  readonly isExtractable: boolean;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/**
 * Disposable pair of matching asymmetric encryption public and private keys.
 *
 * @example
 * ```ts
 * import type { AsymmetricEncryptionKeyPair } from "ttunlov:crypto/asymmetric-encryption";
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   generateKeyPair,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair: AsymmetricEncryptionKeyPair = await generateKeyPair(
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP,
 * );
 * ```
 */
export interface AsymmetricEncryptionKeyPair extends Disposable {
  /** Public key used for {@link encrypt}. */
  readonly publicKey: AsymmetricEncryptionPublicKey;
  /** Private key used for {@link decrypt}. */
  readonly privateKey: AsymmetricEncryptionPrivateKey;
  /** `true` when both keys have been disposed. */
  readonly disposed: boolean;
}

/**
 * Options for {@link generateKeyPair}.
 *
 * @example
 * ```ts
 * import type { GenerateRSAOAEPKeyPairOptions } from "ttunlov:crypto/asymmetric-encryption";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 *
 * const options: GenerateRSAOAEPKeyPairOptions = {
 *   hash: DIGEST_ALGORITHMS.sha256,
 *   modulusLengthBits: 2048,
 *   isExtractable: false,
 * };
 * ```
 */
export interface GenerateRSAOAEPKeyPairOptions {
  /**
   * Hash algorithm for OAEP MGF1 and label hashing.
   *
   * @default `"sha-256"`
   */
  readonly hash?: CryptographicDigestAlgorithm;
  /**
   * RSA modulus size in bits (minimum `1024`).
   *
   * @default `2048`
   */
  readonly modulusLengthBits?: number;
  /**
   * Whether the private key can be exported.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/**
 * Options for importing an asymmetric encryption public key.
 *
 * @example
 * ```ts
 * import type { ImportAsymmetricPublicKeyOptions } from "ttunlov:crypto/asymmetric-encryption";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 *
 * const options: ImportAsymmetricPublicKeyOptions = { hash: DIGEST_ALGORITHMS.sha256 };
 * ```
 */
export interface ImportAsymmetricPublicKeyOptions {
  /**
   * Hash algorithm for OAEP.
   *
   * @default `"sha-256"`
   */
  readonly hash?: CryptographicDigestAlgorithm;
}

/**
 * Options for importing an asymmetric decryption private key.
 *
 * @example
 * ```ts
 * import type { ImportAsymmetricPrivateKeyOptions } from "ttunlov:crypto/asymmetric-encryption";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 *
 * const options: ImportAsymmetricPrivateKeyOptions = {
 *   hash: DIGEST_ALGORITHMS.sha256,
 *   isExtractable: false,
 * };
 * ```
 */
export interface ImportAsymmetricPrivateKeyOptions {
  /**
   * Hash algorithm for OAEP.
   *
   * @default `"sha-256"`
   */
  readonly hash?: CryptographicDigestAlgorithm;
  /**
   * Whether the imported private key can be exported.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/**
 * Optional parameters for `RSA-OAEP` {@link encrypt} and {@link decrypt}.
 *
 * @example
 * ```ts
 * import type { RSAOAEPParameters } from "ttunlov:crypto/asymmetric-encryption";
 *
 * const parameters: RSAOAEPParameters = { label: "app-context" };
 * ```
 */
export interface RSAOAEPParameters {
  /**
   * Optional OAEP label bytes or UTF-8 string.
   *
   * @default `new Uint8Array(0)`
   */
  readonly label?: Readonly<Uint8Array> | string;
}

/**
 * Native asymmetric key metadata returned by an asymmetric encryption provider.
 */
export interface AsymmetricKeyMetadata {
  /** Internal key identifier. */
  readonly id: number;
  /** Modulus or key size in bits. */
  readonly modulusLengthBits: number;
}

/**
 * Common internal contract implemented by each asymmetric encryption family
 * under `stdlib/crypto/_asymmetric-encryptions/*`.
 */
export interface AsymmetricEncryptionProvider<Algorithm extends string = string> {
  /** Canonical algorithm identifier (for example, `"rsa-oaep"`). */
  readonly algorithm: Algorithm;
  /** Generates a fresh public/private key pair in native storage. */
  readonly generateKeyPair: (
    hash: CryptographicDigestAlgorithm,
    modulusLengthBits: number | undefined,
    isExtractable: boolean,
  ) => {
    readonly privateKey: AsymmetricKeyMetadata;
    readonly publicKey: AsymmetricKeyMetadata;
  };
  /** Imports a public key from SPKI DER bytes. */
  readonly importPublicKeySPKI: (
    spkiDER: Readonly<Uint8Array>,
    hash: CryptographicDigestAlgorithm,
  ) => AsymmetricKeyMetadata;
  /** Imports a public key from a JWK object. */
  readonly importPublicKeyJWK: (
    jwk: Readonly<Record<string, unknown>>,
    hash: CryptographicDigestAlgorithm,
  ) => AsymmetricKeyMetadata;
  /** Imports a private key from DER-encoded private key bytes. */
  readonly importPrivateKeyPKCS8: (
    pkcs8DER: Readonly<Uint8Array>,
    hash: CryptographicDigestAlgorithm,
    isExtractable: boolean,
  ) => AsymmetricKeyMetadata;
  /** Imports a private key from a JWK object. */
  readonly importPrivateKeyJWK: (
    jwk: Readonly<Record<string, unknown>>,
    hash: CryptographicDigestAlgorithm,
    isExtractable: boolean,
  ) => AsymmetricKeyMetadata;
  /** Encrypts plaintext bytes using `publicKeyId`. */
  readonly encrypt: (
    publicKeyId: number,
    plaintext: Readonly<Uint8Array>,
    label?: Readonly<Uint8Array>,
  ) => Uint8Array;
  /** Decrypts ciphertext bytes using `privateKeyId`. */
  readonly decrypt: (
    privateKeyId: number,
    ciphertext: Readonly<Uint8Array>,
    label?: Readonly<Uint8Array>,
  ) => Uint8Array;
}
