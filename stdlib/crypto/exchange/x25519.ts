/**
 * Diffie-Hellman key agreement using `X25519`.
 *
 * @module ttunlov:crypto/exchange/x25519
 */

import type {
  DeriveSharedSecretFunction,
  ExchangeKeyPair,
  ExchangePrivateKey,
  ExchangePublicKey,
  ExportExchangePrivateKeyJWKFunction,
  ExportExchangePrivateKeyPKCS8Function,
  ExportExchangePublicKeyJWKFunction,
  ExportExchangePublicKeyRawFunction,
  ExportExchangePublicKeySPKIFunction,
  GenerateExchangeKeyPairFunction,
  ImportExchangePrivateKeyJWKFunction,
  ImportExchangePrivateKeyPKCS8Function,
  ImportExchangePublicKeyJWKFunction,
  ImportExchangePublicKeyRawFunction,
  ImportExchangePublicKeySPKIFunction,
} from "ttunlov:crypto/exchange/types";
import {
  createExchangeKeyPairGenerator,
  createExchangePrivateKeyJWKExporter,
  createExchangePrivateKeyJWKImporter,
  createExchangePrivateKeyPKCS8Exporter,
  createExchangePrivateKeyPKCS8Importer,
  createExchangePublicKeyJWKExporter,
  createExchangePublicKeyJWKImporter,
  createExchangePublicKeyRawExporter,
  createExchangePublicKeyRawImporter,
  createExchangePublicKeySPKIExporter,
  createExchangePublicKeySPKIImporter,
  createSharedSecretDeriver,
} from "ttunlov:crypto/exchange/_internal/operations";

const X25519_ALGORITHM = { name: "X25519" } as const;

/** Disposable handle for an `X25519` private key. */
export interface X25519PrivateKey extends ExchangePrivateKey {
  readonly [Symbol.toStringTag]: "X25519PrivateKey";
}

/** Disposable handle for an `X25519` public key. */
export interface X25519PublicKey extends ExchangePublicKey {
  readonly [Symbol.toStringTag]: "X25519PublicKey";
}

/** Disposable pair of matching `X25519` private and public keys. */
export type X25519KeyPair = ExchangeKeyPair<X25519PrivateKey, X25519PublicKey>;

/** Generates a fresh `X25519` key pair. @supports native */
export const generateKeyPair: GenerateExchangeKeyPairFunction<X25519PrivateKey, X25519PublicKey> =
  /* @__PURE__ */ createExchangeKeyPairGenerator<X25519PrivateKey, X25519PublicKey>(
    "X25519PrivateKey",
    "X25519PublicKey",
    X25519_ALGORITHM,
  );

/** Imports an `X25519` private key from PKCS#8 DER bytes. @supports native */
export const importPrivateKeyPKCS8: ImportExchangePrivateKeyPKCS8Function<X25519PrivateKey> =
  /* @__PURE__ */ createExchangePrivateKeyPKCS8Importer<X25519PrivateKey>(
    "X25519PrivateKey",
    X25519_ALGORITHM,
  );

/** Imports an `X25519` private key from a JWK object. @supports native */
export const importPrivateKeyJWK: ImportExchangePrivateKeyJWKFunction<X25519PrivateKey> =
  /* @__PURE__ */ createExchangePrivateKeyJWKImporter<X25519PrivateKey>(
    "X25519PrivateKey",
    X25519_ALGORITHM,
  );

/** Imports an `X25519` public key from SPKI DER bytes. @supports native */
export const importPublicKeySPKI: ImportExchangePublicKeySPKIFunction<X25519PublicKey> =
  /* @__PURE__ */ createExchangePublicKeySPKIImporter<X25519PublicKey>(
    "X25519PublicKey",
    X25519_ALGORITHM,
  );

/** Imports a 32-byte raw `X25519` public key. @supports native */
export const importPublicKeyRaw: ImportExchangePublicKeyRawFunction<X25519PublicKey> =
  /* @__PURE__ */ createExchangePublicKeyRawImporter<X25519PublicKey>(
    "X25519PublicKey",
    X25519_ALGORITHM,
  );

/** Imports an `X25519` public key from a JWK object. @supports native */
export const importPublicKeyJWK: ImportExchangePublicKeyJWKFunction<X25519PublicKey> =
  /* @__PURE__ */ createExchangePublicKeyJWKImporter<X25519PublicKey>(
    "X25519PublicKey",
    X25519_ALGORITHM,
  );

/** Exports an extractable `X25519` private key as PKCS#8 DER bytes. @supports native */
export const exportPrivateKeyPKCS8: ExportExchangePrivateKeyPKCS8Function<X25519PrivateKey> =
  /* @__PURE__ */ createExchangePrivateKeyPKCS8Exporter<X25519PrivateKey>();

/** Exports an extractable `X25519` private key as a JWK object. @supports native */
export const exportPrivateKeyJWK: ExportExchangePrivateKeyJWKFunction<X25519PrivateKey> =
  /* @__PURE__ */ createExchangePrivateKeyJWKExporter<X25519PrivateKey>();

/** Exports an `X25519` public key as SPKI DER bytes. @supports native */
export const exportPublicKeySPKI: ExportExchangePublicKeySPKIFunction<X25519PublicKey> =
  /* @__PURE__ */ createExchangePublicKeySPKIExporter<X25519PublicKey>();

/** Exports a 32-byte raw `X25519` public key. @supports native */
export const exportPublicKeyRaw: ExportExchangePublicKeyRawFunction<X25519PublicKey> =
  /* @__PURE__ */ createExchangePublicKeyRawExporter<X25519PublicKey>();

/** Exports an `X25519` public key as a JWK object. @supports native */
export const exportPublicKeyJWK: ExportExchangePublicKeyJWKFunction<X25519PublicKey> =
  /* @__PURE__ */ createExchangePublicKeyJWKExporter<X25519PublicKey>();

/** Derives raw `X25519` shared secret bytes between a local private key and peer public key. @supports native */
export const deriveSharedSecret: DeriveSharedSecretFunction<X25519PrivateKey, X25519PublicKey> =
  /* @__PURE__ */ createSharedSecretDeriver<X25519PrivateKey, X25519PublicKey>(
    "X25519PrivateKey",
    "X25519PublicKey",
    "X25519",
  );
