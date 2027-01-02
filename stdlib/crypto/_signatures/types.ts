/**
 * `ttunlov:crypto/_signatures/types`: Shared internal provider contract for
 * digital signature families. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type { CryptographicDigestAlgorithm } from "ttunlov:crypto/digest";
import type { Disposable } from "ttunlov:shared/types";

/**
 * Supported digital signature algorithms.
 *
 * @example
 * ```ts
 * import { SIGNATURE_ALGORITHMS, generateKeyPair } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * ```
 */
export const SIGNATURE_ALGORITHMS: {
  readonly ed25519: "ed25519";
  readonly ecdsaP256: "ecdsa-p256";
  readonly ecdsaP384: "ecdsa-p384";
  readonly ecdsaP521: "ecdsa-p521";
  readonly rsaPKCS1v15: "rsa-pkcs1-v1_5";
  readonly rsaPSS: "rsa-pss";
} = {
  ed25519: "ed25519",
  ecdsaP256: "ecdsa-p256",
  ecdsaP384: "ecdsa-p384",
  ecdsaP521: "ecdsa-p521",
  rsaPKCS1v15: "rsa-pkcs1-v1_5",
  rsaPSS: "rsa-pss",
} as const;

/**
 * Union of supported digital signature algorithm identifiers.
 *
 * @example
 * ```ts
 * import type { SignatureAlgorithm } from "ttunlov:crypto/signature";
 * import { SIGNATURE_ALGORITHMS } from "ttunlov:crypto/signature";
 *
 * const algorithm: SignatureAlgorithm = SIGNATURE_ALGORITHMS.ed25519;
 * ```
 */
export type SignatureAlgorithm = (typeof SIGNATURE_ALGORITHMS)[keyof typeof SIGNATURE_ALGORITHMS];

/**
 * Subset of {@link SignatureAlgorithm} values supporting raw public key import
 * and export (`Ed25519` and `ECDSA` curves).
 *
 * @example
 * ```ts
 * import type { RawVerifyingKeyAlgorithm } from "ttunlov:crypto/signature";
 * import { SIGNATURE_ALGORITHMS } from "ttunlov:crypto/signature";
 *
 * const algorithm: RawVerifyingKeyAlgorithm = SIGNATURE_ALGORITHMS.ecdsaP256;
 * ```
 */
export type RawVerifyingKeyAlgorithm =
  | typeof SIGNATURE_ALGORITHMS.ed25519
  | typeof SIGNATURE_ALGORITHMS.ecdsaP256
  | typeof SIGNATURE_ALGORITHMS.ecdsaP384
  | typeof SIGNATURE_ALGORITHMS.ecdsaP521;

/**
 * Disposable handle for a native digital signature private key.
 *
 * @example
 * ```ts
 * import type { SigningKey } from "ttunlov:crypto/signature";
 * import { SIGNATURE_ALGORITHMS, generateKeyPair } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * const privateKey: SigningKey = pair.privateKey;
 * ```
 */
export interface SigningKey extends Disposable {
  /** Signature algorithm bound to this key. */
  readonly algorithm: SignatureAlgorithm;
  /** Whether the private key material may be exported. */
  readonly isExtractable: boolean;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/**
 * Disposable handle for a native digital signature public key.
 *
 * @example
 * ```ts
 * import type { VerifyingKey } from "ttunlov:crypto/signature";
 * import { SIGNATURE_ALGORITHMS, generateKeyPair } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * const publicKey: VerifyingKey = pair.publicKey;
 * ```
 */
export interface VerifyingKey extends Disposable {
  /** Signature algorithm bound to this key. */
  readonly algorithm: SignatureAlgorithm;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/**
 * Disposable pair of matching signing private key and verifying public key.
 *
 * @example
 * ```ts
 * import type { SignatureKeyPair } from "ttunlov:crypto/signature";
 * import { SIGNATURE_ALGORITHMS, generateKeyPair } from "ttunlov:crypto/signature";
 *
 * using pair: SignatureKeyPair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * ```
 */
export interface SignatureKeyPair extends Disposable {
  /** Private key used for {@link sign}. */
  readonly privateKey: SigningKey;
  /** Public key used for {@link verify}. */
  readonly publicKey: VerifyingKey;
  /** `true` when both keys have been disposed. */
  readonly disposed: boolean;
}

/**
 * Options for {@link generateKeyPair}.
 *
 * @example
 * ```ts
 * import type { GenerateSignatureKeyPairOptions } from "ttunlov:crypto/signature";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 *
 * const options: GenerateSignatureKeyPairOptions = {
 *   hash: DIGEST_ALGORITHMS.sha256,
 *   modulusLengthBits: 2048,
 *   isExtractable: false,
 * };
 * ```
 */
export interface GenerateSignatureKeyPairOptions {
  /**
   * Hash algorithm bound to RSA keys (ignored for Ed25519/ECDSA).
   *
   * @default `"sha-256"`
   */
  readonly hash?: CryptographicDigestAlgorithm;
  /**
   * RSA modulus size in bits (minimum `1024`, ignored for Ed25519/ECDSA).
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
 * Options for importing a {@link SigningKey}.
 *
 * @example
 * ```ts
 * import type { ImportSigningKeyOptions } from "ttunlov:crypto/signature";
 *
 * const options: ImportSigningKeyOptions = { isExtractable: false };
 * ```
 */
export interface ImportSigningKeyOptions {
  /**
   * Hash algorithm bound to imported RSA keys.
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
 * Options for importing a {@link VerifyingKey}.
 *
 * @example
 * ```ts
 * import type { ImportVerifyingKeyOptions } from "ttunlov:crypto/signature";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 *
 * const options: ImportVerifyingKeyOptions = { hash: DIGEST_ALGORITHMS.sha256 };
 * ```
 */
export interface ImportVerifyingKeyOptions {
  /**
   * Hash algorithm bound to imported RSA keys.
   *
   * @default `"sha-256"`
   */
  readonly hash?: CryptographicDigestAlgorithm;
}

/**
 * Per-operation options for {@link sign} and {@link verify}.
 *
 * @example
 * ```ts
 * import type { SignOptions } from "ttunlov:crypto/signature";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 *
 * const options: SignOptions = { hash: DIGEST_ALGORITHMS.sha256, saltLengthBytes: 32 };
 * ```
 */
export interface SignOptions {
  /**
   * Hash algorithm for ECDSA signing and verification.
   *
   * @default curve-matched SHA-256, SHA-384, or SHA-512
   */
  readonly hash?: CryptographicDigestAlgorithm;
  /**
   * Salt length in bytes for `RSA-PSS`.
   *
   * @default key hash digest length
   */
  readonly saltLengthBytes?: number;
}

/**
 * Optional key generation / import parameters for signature providers.
 */
export interface SignatureProviderKeyOptions {
  /** Hash algorithm bound to RSA keys (ignored for curve-based algorithms). */
  readonly hash?: CryptographicDigestAlgorithm;
  /** RSA modulus size in bits (ignored for curve-based algorithms). */
  readonly modulusLengthBits?: number;
}

/**
 * Optional per-operation parameters for signature sign/verify calls.
 */
export interface SignatureProviderOperationOptions {
  /** Per-call ECDSA hash algorithm. */
  readonly hash?: CryptographicDigestAlgorithm;
  /** Salt length in bytes for RSA-PSS. */
  readonly saltLengthBytes?: number;
}

/**
 * Common internal contract implemented by each digital signature family under
 * `stdlib/crypto/_signatures/*`.
 */
export interface SignatureProvider<Algorithm extends string = string> {
  /** Canonical algorithm identifier (for example, `"ed25519"`). */
  readonly algorithm: Algorithm;
  /** Whether this algorithm supports raw public key import and export. */
  readonly supportsRawPublicKey: boolean;
  /** Generates a fresh signing/verifying key pair in native storage. */
  readonly generateKeyPair: (
    isExtractable: boolean,
    options?: SignatureProviderKeyOptions,
  ) => { readonly privateKeyId: number; readonly publicKeyId: number };
  /** Imports a signing private key from DER-encoded private key bytes. */
  readonly importSigningKeyPKCS8: (
    pkcs8DER: Readonly<Uint8Array>,
    isExtractable: boolean,
    options?: SignatureProviderKeyOptions,
  ) => number;
  /** Imports a signing private key from a JWK object. */
  readonly importSigningKeyJWK: (
    jwk: Readonly<Record<string, unknown>>,
    isExtractable: boolean,
    options?: SignatureProviderKeyOptions,
  ) => number;
  /** Imports a verifying public key from SPKI DER bytes. */
  readonly importVerifyingKeySPKI: (
    spkiDER: Readonly<Uint8Array>,
    options?: SignatureProviderKeyOptions,
  ) => number;
  /** Imports a verifying public key from raw bytes. */
  readonly importVerifyingKeyRaw: (rawPublicKey: Readonly<Uint8Array>) => number;
  /** Imports a verifying public key from a JWK object. */
  readonly importVerifyingKeyJWK: (
    jwk: Readonly<Record<string, unknown>>,
    options?: SignatureProviderKeyOptions,
  ) => number;
  /** Signs `messageBytes` using `privateKeyId`. */
  readonly sign: (
    privateKeyId: number,
    messageBytes: Readonly<Uint8Array>,
    options?: SignatureProviderOperationOptions,
  ) => Uint8Array;
  /** Verifies `signature` over `messageBytes` using `publicKeyId`. */
  readonly verify: (
    publicKeyId: number,
    signature: Readonly<Uint8Array>,
    messageBytes: Readonly<Uint8Array>,
    options?: SignatureProviderOperationOptions,
  ) => boolean;
}
