/**
 * Elliptic-curve Diffie-Hellman key agreement (`ECDH`) over NIST `P-256`,
 * `P-384`, and `P-521` curves.
 *
 * @module ttunlov:crypto/exchange/ecdh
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

const P256_ALGORITHM = { name: "ECDH", namedCurve: "P-256" } as const;
const P384_ALGORITHM = { name: "ECDH", namedCurve: "P-384" } as const;
const P521_ALGORITHM = { name: "ECDH", namedCurve: "P-521" } as const;

/** Disposable handle for an `ECDH` private key. */
export interface ECDHPrivateKey extends ExchangePrivateKey {
  readonly [Symbol.toStringTag]: "ECDHPrivateKey";
  /** NIST curve bound to this key. */
  readonly curve: "p-256" | "p-384" | "p-521";
}

/** Disposable handle for an `ECDH` public key. */
export interface ECDHPublicKey extends ExchangePublicKey {
  readonly [Symbol.toStringTag]: "ECDHPublicKey";
  /** NIST curve bound to this key. */
  readonly curve: "p-256" | "p-384" | "p-521";
}

/** Disposable pair of matching `ECDH` private and public keys. */
export type ECDHKeyPair = ExchangeKeyPair<ECDHPrivateKey, ECDHPublicKey>;

function validateMatchingCurve(privateKey: ECDHPrivateKey, peerPublicKey: ECDHPublicKey): void {
  if (privateKey.curve !== peerPublicKey.curve) {
    throw new TypeError(`ECDH curve mismatch: "${privateKey.curve}" vs "${peerPublicKey.curve}"`);
  }
}

/** Generates a fresh `ECDH` `P-256` key pair. @supports native */
export const generateP256KeyPair: GenerateExchangeKeyPairFunction<ECDHPrivateKey, ECDHPublicKey> =
  /* @__PURE__ */ createExchangeKeyPairGenerator<ECDHPrivateKey, ECDHPublicKey>(
    "ECDHPrivateKey",
    "ECDHPublicKey",
    P256_ALGORITHM,
    { curve: "p-256" },
  );

/** Generates a fresh `ECDH` `P-384` key pair. @supports native */
export const generateP384KeyPair: GenerateExchangeKeyPairFunction<ECDHPrivateKey, ECDHPublicKey> =
  /* @__PURE__ */ createExchangeKeyPairGenerator<ECDHPrivateKey, ECDHPublicKey>(
    "ECDHPrivateKey",
    "ECDHPublicKey",
    P384_ALGORITHM,
    { curve: "p-384" },
  );

/** Generates a fresh `ECDH` `P-521` key pair. @supports native */
export const generateP521KeyPair: GenerateExchangeKeyPairFunction<ECDHPrivateKey, ECDHPublicKey> =
  /* @__PURE__ */ createExchangeKeyPairGenerator<ECDHPrivateKey, ECDHPublicKey>(
    "ECDHPrivateKey",
    "ECDHPublicKey",
    P521_ALGORITHM,
    { curve: "p-521" },
  );

/** Imports an `ECDH` `P-256` private key from PKCS#8 DER bytes. @supports native */
export const importP256PrivateKeyPKCS8: ImportExchangePrivateKeyPKCS8Function<ECDHPrivateKey> =
  /* @__PURE__ */ createExchangePrivateKeyPKCS8Importer<ECDHPrivateKey>(
    "ECDHPrivateKey",
    P256_ALGORITHM,
    { curve: "p-256" },
  );

/** Imports an `ECDH` `P-384` private key from PKCS#8 DER bytes. @supports native */
export const importP384PrivateKeyPKCS8: ImportExchangePrivateKeyPKCS8Function<ECDHPrivateKey> =
  /* @__PURE__ */ createExchangePrivateKeyPKCS8Importer<ECDHPrivateKey>(
    "ECDHPrivateKey",
    P384_ALGORITHM,
    { curve: "p-384" },
  );

/** Imports an `ECDH` `P-521` private key from PKCS#8 DER bytes. @supports native */
export const importP521PrivateKeyPKCS8: ImportExchangePrivateKeyPKCS8Function<ECDHPrivateKey> =
  /* @__PURE__ */ createExchangePrivateKeyPKCS8Importer<ECDHPrivateKey>(
    "ECDHPrivateKey",
    P521_ALGORITHM,
    { curve: "p-521" },
  );

/** Imports an `ECDH` `P-256` private key from a JWK object. @supports native */
export const importP256PrivateKeyJWK: ImportExchangePrivateKeyJWKFunction<ECDHPrivateKey> =
  /* @__PURE__ */ createExchangePrivateKeyJWKImporter<ECDHPrivateKey>(
    "ECDHPrivateKey",
    P256_ALGORITHM,
    { curve: "p-256" },
  );

/** Imports an `ECDH` `P-384` private key from a JWK object. @supports native */
export const importP384PrivateKeyJWK: ImportExchangePrivateKeyJWKFunction<ECDHPrivateKey> =
  /* @__PURE__ */ createExchangePrivateKeyJWKImporter<ECDHPrivateKey>(
    "ECDHPrivateKey",
    P384_ALGORITHM,
    { curve: "p-384" },
  );

/** Imports an `ECDH` `P-521` private key from a JWK object. @supports native */
export const importP521PrivateKeyJWK: ImportExchangePrivateKeyJWKFunction<ECDHPrivateKey> =
  /* @__PURE__ */ createExchangePrivateKeyJWKImporter<ECDHPrivateKey>(
    "ECDHPrivateKey",
    P521_ALGORITHM,
    { curve: "p-521" },
  );

/** Imports an `ECDH` `P-256` public key from SPKI DER bytes. @supports native */
export const importP256PublicKeySPKI: ImportExchangePublicKeySPKIFunction<ECDHPublicKey> =
  /* @__PURE__ */ createExchangePublicKeySPKIImporter<ECDHPublicKey>(
    "ECDHPublicKey",
    P256_ALGORITHM,
    { curve: "p-256" },
  );

/** Imports an `ECDH` `P-384` public key from SPKI DER bytes. @supports native */
export const importP384PublicKeySPKI: ImportExchangePublicKeySPKIFunction<ECDHPublicKey> =
  /* @__PURE__ */ createExchangePublicKeySPKIImporter<ECDHPublicKey>(
    "ECDHPublicKey",
    P384_ALGORITHM,
    { curve: "p-384" },
  );

/** Imports an `ECDH` `P-521` public key from SPKI DER bytes. @supports native */
export const importP521PublicKeySPKI: ImportExchangePublicKeySPKIFunction<ECDHPublicKey> =
  /* @__PURE__ */ createExchangePublicKeySPKIImporter<ECDHPublicKey>(
    "ECDHPublicKey",
    P521_ALGORITHM,
    { curve: "p-521" },
  );

/** Imports an uncompressed raw `ECDH` `P-256` public key. @supports native */
export const importP256PublicKeyRaw: ImportExchangePublicKeyRawFunction<ECDHPublicKey> =
  /* @__PURE__ */ createExchangePublicKeyRawImporter<ECDHPublicKey>(
    "ECDHPublicKey",
    P256_ALGORITHM,
    { curve: "p-256" },
  );

/** Imports an uncompressed raw `ECDH` `P-384` public key. @supports native */
export const importP384PublicKeyRaw: ImportExchangePublicKeyRawFunction<ECDHPublicKey> =
  /* @__PURE__ */ createExchangePublicKeyRawImporter<ECDHPublicKey>(
    "ECDHPublicKey",
    P384_ALGORITHM,
    { curve: "p-384" },
  );

/** Imports an uncompressed raw `ECDH` `P-521` public key. @supports native */
export const importP521PublicKeyRaw: ImportExchangePublicKeyRawFunction<ECDHPublicKey> =
  /* @__PURE__ */ createExchangePublicKeyRawImporter<ECDHPublicKey>(
    "ECDHPublicKey",
    P521_ALGORITHM,
    { curve: "p-521" },
  );

/** Imports an `ECDH` `P-256` public key from a JWK object. @supports native */
export const importP256PublicKeyJWK: ImportExchangePublicKeyJWKFunction<ECDHPublicKey> =
  /* @__PURE__ */ createExchangePublicKeyJWKImporter<ECDHPublicKey>(
    "ECDHPublicKey",
    P256_ALGORITHM,
    { curve: "p-256" },
  );

/** Imports an `ECDH` `P-384` public key from a JWK object. @supports native */
export const importP384PublicKeyJWK: ImportExchangePublicKeyJWKFunction<ECDHPublicKey> =
  /* @__PURE__ */ createExchangePublicKeyJWKImporter<ECDHPublicKey>(
    "ECDHPublicKey",
    P384_ALGORITHM,
    { curve: "p-384" },
  );

/** Imports an `ECDH` `P-521` public key from a JWK object. @supports native */
export const importP521PublicKeyJWK: ImportExchangePublicKeyJWKFunction<ECDHPublicKey> =
  /* @__PURE__ */ createExchangePublicKeyJWKImporter<ECDHPublicKey>(
    "ECDHPublicKey",
    P521_ALGORITHM,
    { curve: "p-521" },
  );

/** Exports an extractable `ECDH` private key as PKCS#8 DER bytes. @supports native */
export const exportPrivateKeyPKCS8: ExportExchangePrivateKeyPKCS8Function<ECDHPrivateKey> =
  /* @__PURE__ */ createExchangePrivateKeyPKCS8Exporter<ECDHPrivateKey>();

/** Exports an extractable `ECDH` private key as a JWK object. @supports native */
export const exportPrivateKeyJWK: ExportExchangePrivateKeyJWKFunction<ECDHPrivateKey> =
  /* @__PURE__ */ createExchangePrivateKeyJWKExporter<ECDHPrivateKey>();

/** Exports an `ECDH` public key as SPKI DER bytes. @supports native */
export const exportPublicKeySPKI: ExportExchangePublicKeySPKIFunction<ECDHPublicKey> =
  /* @__PURE__ */ createExchangePublicKeySPKIExporter<ECDHPublicKey>();

/** Exports an uncompressed raw `ECDH` public key. @supports native */
export const exportPublicKeyRaw: ExportExchangePublicKeyRawFunction<ECDHPublicKey> =
  /* @__PURE__ */ createExchangePublicKeyRawExporter<ECDHPublicKey>();

/** Exports an `ECDH` public key as a JWK object. @supports native */
export const exportPublicKeyJWK: ExportExchangePublicKeyJWKFunction<ECDHPublicKey> =
  /* @__PURE__ */ createExchangePublicKeyJWKExporter<ECDHPublicKey>();

/** Derives raw `ECDH` shared secret bytes between matching-curve private and peer public keys. @supports native */
export const deriveSharedSecret: DeriveSharedSecretFunction<ECDHPrivateKey, ECDHPublicKey> =
  /* @__PURE__ */ createSharedSecretDeriver<ECDHPrivateKey, ECDHPublicKey>(
    "ECDHPrivateKey",
    "ECDHPublicKey",
    "ECDH",
    validateMatchingCurve,
  );
