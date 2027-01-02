/**
 * Shared Diffie-Hellman key agreement handle and operation function types for
 * `ttunlov:crypto/exchange/*`.
 *
 * @module ttunlov:crypto/exchange/types
 */

import type { Disposable } from "ttunlov:shared/types";

/** Disposable handle for a native key agreement private key. */
export interface ExchangePrivateKey extends Disposable {
  /** Whether the private key material may be exported. */
  readonly isExtractable: boolean;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/** Disposable handle for a native key agreement public key. */
export interface ExchangePublicKey extends Disposable {
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/** Disposable pair of matching key agreement private and public keys. */
export interface ExchangeKeyPair<
  PrivateKey extends ExchangePrivateKey = ExchangePrivateKey,
  PublicKey extends ExchangePublicKey = ExchangePublicKey,
> extends Disposable {
  /** Local private key used to derive a shared secret. */
  readonly privateKey: PrivateKey;
  /** Shareable public key for peers. */
  readonly publicKey: PublicKey;
  /** `true` when both keys have been disposed. */
  readonly disposed: boolean;
}

/** Options for generating or importing an {@link ExchangePrivateKey}. */
export interface ExchangeKeyOptions {
  /**
   * Whether the private key can be exported.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/** Options for deriving a shared secret. */
export interface DeriveSharedSecretOptions {
  /**
   * Optional number of leading shared-secret bytes to return.
   *
   * @default full curve secret length
   */
  readonly outputByteLength?: number;
}

/** Factory function type that generates a key agreement key pair. */
export type GenerateExchangeKeyPairFunction<
  PrivateKey extends ExchangePrivateKey,
  PublicKey extends ExchangePublicKey,
> = (options?: ExchangeKeyOptions) => Promise<ExchangeKeyPair<PrivateKey, PublicKey>>;

/** Function type that imports a key agreement private key from PKCS#8 DER bytes. */
export type ImportExchangePrivateKeyPKCS8Function<Key extends ExchangePrivateKey> = (
  pkcs8DER: Readonly<Uint8Array>,
  options?: ExchangeKeyOptions,
) => Promise<Key>;

/** Function type that imports a key agreement private key from a JWK object. */
export type ImportExchangePrivateKeyJWKFunction<Key extends ExchangePrivateKey> = (
  jwk: Readonly<Record<string, unknown>>,
  options?: ExchangeKeyOptions,
) => Promise<Key>;

/** Function type that imports a peer public key from SPKI DER bytes. */
export type ImportExchangePublicKeySPKIFunction<Key extends ExchangePublicKey> = (
  spkiDER: Readonly<Uint8Array>,
) => Promise<Key>;

/** Function type that imports a peer public key from raw bytes. */
export type ImportExchangePublicKeyRawFunction<Key extends ExchangePublicKey> = (
  rawPublicKey: Readonly<Uint8Array>,
) => Promise<Key>;

/** Function type that imports a peer public key from a JWK object. */
export type ImportExchangePublicKeyJWKFunction<Key extends ExchangePublicKey> = (
  jwk: Readonly<Record<string, unknown>>,
) => Promise<Key>;

/** Function type that exports an extractable private key as PKCS#8 DER bytes. */
export type ExportExchangePrivateKeyPKCS8Function<
  Key extends ExchangePrivateKey = ExchangePrivateKey,
> = (key: Key) => Promise<Uint8Array>;

/** Function type that exports an extractable private key as a JWK object. */
export type ExportExchangePrivateKeyJWKFunction<
  Key extends ExchangePrivateKey = ExchangePrivateKey,
> = (key: Key) => Promise<Record<string, unknown>>;

/** Function type that exports a public key as SPKI DER bytes. */
export type ExportExchangePublicKeySPKIFunction<Key extends ExchangePublicKey = ExchangePublicKey> =
  (key: Key) => Promise<Uint8Array>;

/** Function type that exports a public key as raw bytes. */
export type ExportExchangePublicKeyRawFunction<Key extends ExchangePublicKey = ExchangePublicKey> =
  (key: Key) => Promise<Uint8Array>;

/** Function type that exports a public key as a JWK object. */
export type ExportExchangePublicKeyJWKFunction<Key extends ExchangePublicKey = ExchangePublicKey> =
  (key: Key) => Promise<Record<string, unknown>>;

/** Function type that derives raw shared secret bytes between a private and peer public key. */
export type DeriveSharedSecretFunction<
  PrivateKey extends ExchangePrivateKey,
  PublicKey extends ExchangePublicKey,
> = (
  privateKey: PrivateKey,
  peerPublicKey: PublicKey,
  options?: DeriveSharedSecretOptions,
) => Promise<Uint8Array>;
