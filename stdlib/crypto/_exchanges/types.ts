/**
 * `ttunlov:crypto/_exchanges/types`: Shared internal provider contract for
 * Diffie-Hellman key agreement families. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type { Disposable } from "ttunlov:shared/types";

/**
 * Supported Diffie-Hellman key agreement algorithms.
 *
 * @example
 * ```ts
 * import { EXCHANGE_ALGORITHMS, generateKeyPair } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * ```
 */
export const EXCHANGE_ALGORITHMS: {
  readonly x25519: "x25519";
  readonly ecdhP256: "ecdh-p256";
  readonly ecdhP384: "ecdh-p384";
  readonly ecdhP521: "ecdh-p521";
} = {
  x25519: "x25519",
  ecdhP256: "ecdh-p256",
  ecdhP384: "ecdh-p384",
  ecdhP521: "ecdh-p521",
} as const;

/**
 * Union of supported key agreement algorithm identifiers.
 *
 * @example
 * ```ts
 * import type { ExchangeAlgorithm } from "ttunlov:crypto/exchange";
 * import { EXCHANGE_ALGORITHMS } from "ttunlov:crypto/exchange";
 *
 * const algorithm: ExchangeAlgorithm = EXCHANGE_ALGORITHMS.x25519;
 * ```
 */
export type ExchangeAlgorithm = (typeof EXCHANGE_ALGORITHMS)[keyof typeof EXCHANGE_ALGORITHMS];

/**
 * Disposable handle for a native key agreement private key.
 *
 * @example
 * ```ts
 * import type { ExchangePrivateKey } from "ttunlov:crypto/exchange";
 * import { EXCHANGE_ALGORITHMS, generateKeyPair } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * const privateKey: ExchangePrivateKey = pair.privateKey;
 * ```
 */
export interface ExchangePrivateKey extends Disposable {
  /** Key agreement algorithm bound to this key. */
  readonly algorithm: ExchangeAlgorithm;
  /** Whether the private key material may be exported. */
  readonly isExtractable: boolean;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/**
 * Disposable handle for a native key agreement public key.
 *
 * @example
 * ```ts
 * import type { ExchangePublicKey } from "ttunlov:crypto/exchange";
 * import { EXCHANGE_ALGORITHMS, generateKeyPair } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * const publicKey: ExchangePublicKey = pair.publicKey;
 * ```
 */
export interface ExchangePublicKey extends Disposable {
  /** Key agreement algorithm bound to this key. */
  readonly algorithm: ExchangeAlgorithm;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/**
 * Disposable pair of matching key agreement private and public keys.
 *
 * @example
 * ```ts
 * import type { ExchangeKeyPair } from "ttunlov:crypto/exchange";
 * import { EXCHANGE_ALGORITHMS, generateKeyPair } from "ttunlov:crypto/exchange";
 *
 * using pair: ExchangeKeyPair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * ```
 */
export interface ExchangeKeyPair extends Disposable {
  /** Local private key for {@link deriveSharedSecret}. */
  readonly privateKey: ExchangePrivateKey;
  /** Shareable public key for peers. */
  readonly publicKey: ExchangePublicKey;
  /** `true` when both keys have been disposed. */
  readonly disposed: boolean;
}

/**
 * Options for generating or importing an {@link ExchangePrivateKey}.
 *
 * @example
 * ```ts
 * import type { ExchangeKeyOptions } from "ttunlov:crypto/exchange";
 *
 * const options: ExchangeKeyOptions = { isExtractable: false };
 * ```
 */
export interface ExchangeKeyOptions {
  /**
   * Whether the private key can be exported.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/**
 * Options for {@link deriveSharedSecret}.
 *
 * @example
 * ```ts
 * import type { DeriveSharedSecretOptions } from "ttunlov:crypto/exchange";
 *
 * const options: DeriveSharedSecretOptions = { outputByteLength: 32 };
 * ```
 */
export interface DeriveSharedSecretOptions {
  /**
   * Optional number of leading shared-secret bytes to return.
   *
   * @default full curve secret length
   */
  readonly outputByteLength?: number;
}

/**
 * Common internal contract implemented by each key agreement family under
 * `stdlib/crypto/_exchanges/*`.
 */
export interface ExchangeProvider<Algorithm extends string = string> {
  /** Canonical algorithm identifier (for example, `"x25519"`). */
  readonly algorithm: Algorithm;
  /** Generates a fresh key agreement key pair in native storage. */
  readonly generateKeyPair: (isExtractable: boolean) => {
    readonly privateKeyId: number;
    readonly publicKeyId: number;
  };
  /** Imports a private key from DER-encoded private key bytes. */
  readonly importPrivateKeyPKCS8: (
    pkcs8DER: Readonly<Uint8Array>,
    isExtractable: boolean,
  ) => number;
  /** Imports a private key from a JWK object. */
  readonly importPrivateKeyJWK: (
    jwk: Readonly<Record<string, unknown>>,
    isExtractable: boolean,
  ) => number;
  /** Imports a peer public key from SPKI DER bytes. */
  readonly importPublicKeySPKI: (spkiDER: Readonly<Uint8Array>) => number;
  /** Imports a peer public key from raw bytes. */
  readonly importPublicKeyRaw: (rawPublicKey: Readonly<Uint8Array>) => number;
  /** Imports a peer public key from a JWK object. */
  readonly importPublicKeyJWK: (jwk: Readonly<Record<string, unknown>>) => number;
  /** Derives raw shared secret bytes between `privateKeyId` and `peerPublicKeyId`. */
  readonly deriveSharedSecret: (
    privateKeyId: number,
    peerPublicKeyId: number,
    outputByteLength?: number,
  ) => Uint8Array;
}
