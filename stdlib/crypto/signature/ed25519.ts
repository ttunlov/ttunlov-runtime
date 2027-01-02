/**
 * Digital signatures using `Ed25519`.
 *
 * @module ttunlov:crypto/signature/ed25519
 */

import type {
  ExportSigningKeyJWKFunction,
  ExportSigningKeyPKCS8Function,
  ExportVerifyingKeyJWKFunction,
  ExportVerifyingKeyRawFunction,
  ExportVerifyingKeySPKIFunction,
  GenerateSignatureKeyPairFunction,
  ImportSigningKeyJWKFunction,
  ImportSigningKeyPKCS8Function,
  ImportVerifyingKeyJWKFunction,
  ImportVerifyingKeyRawFunction,
  ImportVerifyingKeySPKIFunction,
  SignatureKeyPair,
  SignFunction,
  SigningKey,
  VerifyFunction,
  VerifyingKey,
} from "ttunlov:crypto/signature/types";
import {
  createMessageSigner,
  createMessageVerifier,
  createSignatureKeyPairGenerator,
  createSigningKeyJWKExporter,
  createSigningKeyJWKImporter,
  createSigningKeyPKCS8Exporter,
  createSigningKeyPKCS8Importer,
  createVerifyingKeyJWKExporter,
  createVerifyingKeyJWKImporter,
  createVerifyingKeyRawExporter,
  createVerifyingKeyRawImporter,
  createVerifyingKeySPKIExporter,
  createVerifyingKeySPKIImporter,
} from "ttunlov:crypto/signature/_internal/operations";

const ED25519_ALGORITHM = { name: "Ed25519" } as const;

/** Disposable handle for an `Ed25519` signing private key. */
export interface Ed25519SigningKey extends SigningKey {
  readonly [Symbol.toStringTag]: "Ed25519SigningKey";
}

/** Disposable handle for an `Ed25519` verifying public key. */
export interface Ed25519VerifyingKey extends VerifyingKey {
  readonly [Symbol.toStringTag]: "Ed25519VerifyingKey";
}

/** Disposable pair of matching `Ed25519` signing and verifying keys. */
export type Ed25519KeyPair = SignatureKeyPair<Ed25519SigningKey, Ed25519VerifyingKey>;

/** Generates a fresh `Ed25519` key pair. @supports native */
export const generateKeyPair: GenerateSignatureKeyPairFunction<
  Ed25519SigningKey,
  Ed25519VerifyingKey
> = /* @__PURE__ */ createSignatureKeyPairGenerator<Ed25519SigningKey, Ed25519VerifyingKey>(
  "Ed25519SigningKey",
  "Ed25519VerifyingKey",
  () => ED25519_ALGORITHM,
);

/** Imports an `Ed25519` signing key from PKCS#8 DER bytes. @supports native */
export const importSigningKeyPKCS8: ImportSigningKeyPKCS8Function<Ed25519SigningKey> =
  /* @__PURE__ */ createSigningKeyPKCS8Importer<Ed25519SigningKey>(
    "Ed25519SigningKey",
    () => ED25519_ALGORITHM,
  );

/** Imports an `Ed25519` signing key from a JWK object. @supports native */
export const importSigningKeyJWK: ImportSigningKeyJWKFunction<Ed25519SigningKey> =
  /* @__PURE__ */ createSigningKeyJWKImporter<Ed25519SigningKey>(
    "Ed25519SigningKey",
    () => ED25519_ALGORITHM,
  );

/** Imports an `Ed25519` verifying key from SPKI DER bytes. @supports native */
export const importVerifyingKeySPKI: ImportVerifyingKeySPKIFunction<Ed25519VerifyingKey> =
  /* @__PURE__ */ createVerifyingKeySPKIImporter<Ed25519VerifyingKey>(
    "Ed25519VerifyingKey",
    () => ED25519_ALGORITHM,
  );

/** Imports a 32-byte raw `Ed25519` verifying public key. @supports native */
export const importVerifyingKeyRaw: ImportVerifyingKeyRawFunction<Ed25519VerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyRawImporter<Ed25519VerifyingKey>(
    "Ed25519VerifyingKey",
    ED25519_ALGORITHM,
  );

/** Imports an `Ed25519` verifying key from a JWK object. @supports native */
export const importVerifyingKeyJWK: ImportVerifyingKeyJWKFunction<Ed25519VerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyJWKImporter<Ed25519VerifyingKey>(
    "Ed25519VerifyingKey",
    () => ED25519_ALGORITHM,
  );

/** Exports an extractable `Ed25519` signing key as PKCS#8 DER bytes. @supports native */
export const exportSigningKeyPKCS8: ExportSigningKeyPKCS8Function<Ed25519SigningKey> =
  /* @__PURE__ */ createSigningKeyPKCS8Exporter<Ed25519SigningKey>();

/** Exports an extractable `Ed25519` signing key as a JWK object. @supports native */
export const exportSigningKeyJWK: ExportSigningKeyJWKFunction<Ed25519SigningKey> =
  /* @__PURE__ */ createSigningKeyJWKExporter<Ed25519SigningKey>();

/** Exports an `Ed25519` verifying key as SPKI DER bytes. @supports native */
export const exportVerifyingKeySPKI: ExportVerifyingKeySPKIFunction<Ed25519VerifyingKey> =
  /* @__PURE__ */ createVerifyingKeySPKIExporter<Ed25519VerifyingKey>();

/** Exports a 32-byte raw `Ed25519` verifying public key. @supports native */
export const exportVerifyingKeyRaw: ExportVerifyingKeyRawFunction<Ed25519VerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyRawExporter<Ed25519VerifyingKey>();

/** Exports an `Ed25519` verifying key as a JWK object. @supports native */
export const exportVerifyingKeyJWK: ExportVerifyingKeyJWKFunction<Ed25519VerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyJWKExporter<Ed25519VerifyingKey>();

/** Signs a message payload using an `Ed25519` private key. @supports native */
export const sign: SignFunction<Ed25519SigningKey> =
  /* @__PURE__ */ createMessageSigner<Ed25519SigningKey>(
    "Ed25519SigningKey",
    () => ED25519_ALGORITHM,
  );

/** Verifies an `Ed25519` signature against a public key and message. @supports native */
export const verify: VerifyFunction<Ed25519VerifyingKey> =
  /* @__PURE__ */ createMessageVerifier<Ed25519VerifyingKey>(
    "Ed25519VerifyingKey",
    () => ED25519_ALGORITHM,
  );
