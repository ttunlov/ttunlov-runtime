/**
 * Shared symmetric key handle and cipher function types for
 * `ttunlov:crypto/symmetric-encryption/*`.
 *
 * @module ttunlov:crypto/symmetric-encryption/types
 */

import type { Disposable } from "ttunlov:shared/types";

/**
 * Disposable handle for a native symmetric secret key.
 */
export interface SymmetricKey extends Disposable {
  /** Key size in bits. */
  readonly keyLengthBits: number;
  /** Whether the key material may be exported or wrapped. */
  readonly isExtractable: boolean;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/**
 * Options for importing or unwrapping a symmetric key.
 */
export interface ImportSymmetricKeyOptions {
  /**
   * Whether the imported key can be exported or wrapped.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/** Factory function type that generates a fresh symmetric key. */
export type GenerateSymmetricKeyFunction<
  Key extends SymmetricKey,
  Options = ImportSymmetricKeyOptions,
> = (options?: Options) => Promise<Key>;

/** Function type that imports raw secret key bytes as a symmetric key. */
export type ImportSymmetricKeyFunction<Key extends SymmetricKey> = (
  rawKey: Readonly<Uint8Array>,
  options?: ImportSymmetricKeyOptions,
) => Promise<Key>;

/** Function type that imports a JSON Web Key (JWK) as a symmetric key. */
export type ImportSymmetricKeyJWKFunction<Key extends SymmetricKey> = (
  jwk: Readonly<Record<string, unknown>>,
  options?: ImportSymmetricKeyOptions,
) => Promise<Key>;

/** Function type that exports an extractable symmetric key as raw bytes. */
export type ExportSymmetricKeyFunction<Key extends SymmetricKey = SymmetricKey> = (
  key: Key,
) => Promise<Uint8Array>;

/** Function type that exports an extractable symmetric key as a JWK object. */
export type ExportSymmetricKeyJWKFunction<Key extends SymmetricKey = SymmetricKey> = (
  key: Key,
) => Promise<Record<string, unknown>>;

/** Function type that encrypts plaintext bytes or UTF-8 text with a symmetric key. */
export type SymmetricEncryptFunction<Key extends SymmetricKey, Parameters> = (
  key: Key,
  parameters: Parameters,
  plaintext: Readonly<Uint8Array> | string,
) => Promise<Uint8Array>;

/** Function type that decrypts ciphertext bytes with a symmetric key. */
export type SymmetricDecryptFunction<Key extends SymmetricKey, Parameters> = (
  key: Key,
  parameters: Parameters,
  ciphertext: Readonly<Uint8Array>,
) => Promise<Uint8Array>;
