/**
 * Shared digital signature key handle and operation function types for
 * `ttunlov:crypto/signature/*`.
 *
 * @module ttunlov:crypto/signature/types
 */

import type { DigestInput } from "ttunlov:crypto/digest/types";
import type { Disposable } from "ttunlov:shared/types";

/** Disposable handle for a native digital signature private key. */
export interface SigningKey extends Disposable {
  /** Whether the private key material may be exported. */
  readonly isExtractable: boolean;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/** Disposable handle for a native digital signature public key. */
export interface VerifyingKey extends Disposable {
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/** Disposable pair of matching signing private key and verifying public key. */
export interface SignatureKeyPair<
  PrivateKey extends SigningKey = SigningKey,
  PublicKey extends VerifyingKey = VerifyingKey,
> extends Disposable {
  /** Private key used for signing. */
  readonly privateKey: PrivateKey;
  /** Public key used for verifying. */
  readonly publicKey: PublicKey;
  /** `true` when both keys have been disposed. */
  readonly disposed: boolean;
}

/** Base options for generating or importing a {@link SigningKey}. */
export interface SignatureKeyOptions {
  /**
   * Whether the private key can be exported.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/** Factory function type that generates a digital signature key pair. */
export type GenerateSignatureKeyPairFunction<
  PrivateKey extends SigningKey,
  PublicKey extends VerifyingKey,
  Options = SignatureKeyOptions,
> = (options?: Options) => Promise<SignatureKeyPair<PrivateKey, PublicKey>>;

/** Function type that imports a signing private key from PKCS#8 DER bytes. */
export type ImportSigningKeyPKCS8Function<Key extends SigningKey, Options = SignatureKeyOptions> = (
  pkcs8DER: Readonly<Uint8Array>,
  options?: Options,
) => Promise<Key>;

/** Function type that imports a signing private key from a JWK object. */
export type ImportSigningKeyJWKFunction<Key extends SigningKey, Options = SignatureKeyOptions> = (
  jwk: Readonly<Record<string, unknown>>,
  options?: Options,
) => Promise<Key>;

/** Function type that imports a verifying public key from SPKI DER bytes. */
export type ImportVerifyingKeySPKIFunction<
  Key extends VerifyingKey,
  Options = undefined,
> = Options extends undefined
  ? (spkiDER: Readonly<Uint8Array>) => Promise<Key>
  : (spkiDER: Readonly<Uint8Array>, options?: Options) => Promise<Key>;

/** Function type that imports a verifying public key from raw key bytes. */
export type ImportVerifyingKeyRawFunction<Key extends VerifyingKey> = (
  rawPublicKey: Readonly<Uint8Array>,
) => Promise<Key>;

/** Function type that imports a verifying public key from a JWK object. */
export type ImportVerifyingKeyJWKFunction<
  Key extends VerifyingKey,
  Options = undefined,
> = Options extends undefined
  ? (jwk: Readonly<Record<string, unknown>>) => Promise<Key>
  : (jwk: Readonly<Record<string, unknown>>, options?: Options) => Promise<Key>;

/** Function type that exports an extractable signing key as PKCS#8 DER bytes. */
export type ExportSigningKeyPKCS8Function<Key extends SigningKey = SigningKey> = (
  key: Key,
) => Promise<Uint8Array>;

/** Function type that exports an extractable signing key as a JWK object. */
export type ExportSigningKeyJWKFunction<Key extends SigningKey = SigningKey> = (
  key: Key,
) => Promise<Record<string, unknown>>;

/** Function type that exports a verifying key as SPKI DER bytes. */
export type ExportVerifyingKeySPKIFunction<Key extends VerifyingKey = VerifyingKey> = (
  key: Key,
) => Promise<Uint8Array>;

/** Function type that exports a verifying key as raw bytes. */
export type ExportVerifyingKeyRawFunction<Key extends VerifyingKey = VerifyingKey> = (
  key: Key,
) => Promise<Uint8Array>;

/** Function type that exports a verifying key as a JWK object. */
export type ExportVerifyingKeyJWKFunction<Key extends VerifyingKey = VerifyingKey> = (
  key: Key,
) => Promise<Record<string, unknown>>;

/** Function type that signs a message payload using a private key. */
export type SignFunction<Key extends SigningKey, Options = undefined> = Options extends undefined
  ? (privateKey: Key, input: DigestInput) => Promise<Uint8Array>
  : (privateKey: Key, input: DigestInput, options?: Options) => Promise<Uint8Array>;

/** Function type that verifies a digital signature using a public key. */
export type VerifyFunction<
  Key extends VerifyingKey,
  Options = undefined,
> = Options extends undefined
  ? (publicKey: Key, signature: Readonly<Uint8Array>, input: DigestInput) => Promise<boolean>
  : (
      publicKey: Key,
      signature: Readonly<Uint8Array>,
      input: DigestInput,
      options?: Options,
    ) => Promise<boolean>;
