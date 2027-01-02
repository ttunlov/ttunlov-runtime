/**
 * Elliptic-curve digital signatures (`ECDSA`) over NIST `P-256`, `P-384`, and
 * `P-521` curves.
 *
 * @module ttunlov:crypto/signature/ecdsa
 */

import type { DigestFunction, SyncDigestFunction } from "ttunlov:crypto/digest/types";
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
import { resolveNativeHashName } from "ttunlov:crypto/_internal/channels";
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

const P256_ALGORITHM = { name: "ECDSA", namedCurve: "P-256" } as const;
const P384_ALGORITHM = { name: "ECDSA", namedCurve: "P-384" } as const;
const P521_ALGORITHM = { name: "ECDSA", namedCurve: "P-521" } as const;

/** Disposable handle for an `ECDSA` signing private key. */
export interface ECDSASigningKey extends SigningKey {
  readonly [Symbol.toStringTag]: "ECDSASigningKey";
  /** NIST curve bound to this key. */
  readonly curve: "p-256" | "p-384" | "p-521";
}

/** Disposable handle for an `ECDSA` verifying public key. */
export interface ECDSAVerifyingKey extends VerifyingKey {
  readonly [Symbol.toStringTag]: "ECDSAVerifyingKey";
  /** NIST curve bound to this key. */
  readonly curve: "p-256" | "p-384" | "p-521";
}

/** Disposable pair of matching `ECDSA` signing and verifying keys. */
export type ECDSAKeyPair = SignatureKeyPair<ECDSASigningKey, ECDSAVerifyingKey>;

/** Per-operation options for `ECDSA` {@link sign} and {@link verify}. */
export interface ECDSASignOptions {
  /**
   * Native SHA digest function used to hash the message.
   *
   * @default curve-matched `SHA-256`, `SHA-384`, or `SHA-512`
   */
  readonly hash?: DigestFunction | SyncDigestFunction;
}

function defaultNativeHashForCurve(
  curve: "p-256" | "p-384" | "p-521",
): "SHA-256" | "SHA-384" | "SHA-512" {
  if (curve === "p-256") {
    return "SHA-256";
  }
  if (curve === "p-384") {
    return "SHA-384";
  }
  return "SHA-512";
}

function buildECDSAOperationAlgorithm(
  key: { readonly curve: "p-256" | "p-384" | "p-521" },
  options?: ECDSASignOptions,
): Record<string, unknown> {
  return {
    name: "ECDSA",
    hash:
      options?.hash === undefined
        ? defaultNativeHashForCurve(key.curve)
        : resolveNativeHashName(options.hash),
  };
}

/** Generates a fresh `ECDSA` `P-256` key pair. @supports native */
export const generateP256KeyPair: GenerateSignatureKeyPairFunction<
  ECDSASigningKey,
  ECDSAVerifyingKey
> = /* @__PURE__ */ createSignatureKeyPairGenerator<ECDSASigningKey, ECDSAVerifyingKey>(
  "ECDSASigningKey",
  "ECDSAVerifyingKey",
  () => P256_ALGORITHM,
  { curve: "p-256" },
);

/** Generates a fresh `ECDSA` `P-384` key pair. @supports native */
export const generateP384KeyPair: GenerateSignatureKeyPairFunction<
  ECDSASigningKey,
  ECDSAVerifyingKey
> = /* @__PURE__ */ createSignatureKeyPairGenerator<ECDSASigningKey, ECDSAVerifyingKey>(
  "ECDSASigningKey",
  "ECDSAVerifyingKey",
  () => P384_ALGORITHM,
  { curve: "p-384" },
);

/** Generates a fresh `ECDSA` `P-521` key pair. @supports native */
export const generateP521KeyPair: GenerateSignatureKeyPairFunction<
  ECDSASigningKey,
  ECDSAVerifyingKey
> = /* @__PURE__ */ createSignatureKeyPairGenerator<ECDSASigningKey, ECDSAVerifyingKey>(
  "ECDSASigningKey",
  "ECDSAVerifyingKey",
  () => P521_ALGORITHM,
  { curve: "p-521" },
);

/** Imports an `ECDSA` `P-256` signing key from PKCS#8 DER bytes. @supports native */
export const importP256SigningKeyPKCS8: ImportSigningKeyPKCS8Function<ECDSASigningKey> =
  /* @__PURE__ */ createSigningKeyPKCS8Importer<ECDSASigningKey>(
    "ECDSASigningKey",
    () => P256_ALGORITHM,
    { curve: "p-256" },
  );

/** Imports an `ECDSA` `P-384` signing key from PKCS#8 DER bytes. @supports native */
export const importP384SigningKeyPKCS8: ImportSigningKeyPKCS8Function<ECDSASigningKey> =
  /* @__PURE__ */ createSigningKeyPKCS8Importer<ECDSASigningKey>(
    "ECDSASigningKey",
    () => P384_ALGORITHM,
    { curve: "p-384" },
  );

/** Imports an `ECDSA` `P-521` signing key from PKCS#8 DER bytes. @supports native */
export const importP521SigningKeyPKCS8: ImportSigningKeyPKCS8Function<ECDSASigningKey> =
  /* @__PURE__ */ createSigningKeyPKCS8Importer<ECDSASigningKey>(
    "ECDSASigningKey",
    () => P521_ALGORITHM,
    { curve: "p-521" },
  );

/** Imports an `ECDSA` `P-256` signing key from a JWK object. @supports native */
export const importP256SigningKeyJWK: ImportSigningKeyJWKFunction<ECDSASigningKey> =
  /* @__PURE__ */ createSigningKeyJWKImporter<ECDSASigningKey>(
    "ECDSASigningKey",
    () => P256_ALGORITHM,
    { curve: "p-256" },
  );

/** Imports an `ECDSA` `P-384` signing key from a JWK object. @supports native */
export const importP384SigningKeyJWK: ImportSigningKeyJWKFunction<ECDSASigningKey> =
  /* @__PURE__ */ createSigningKeyJWKImporter<ECDSASigningKey>(
    "ECDSASigningKey",
    () => P384_ALGORITHM,
    { curve: "p-384" },
  );

/** Imports an `ECDSA` `P-521` signing key from a JWK object. @supports native */
export const importP521SigningKeyJWK: ImportSigningKeyJWKFunction<ECDSASigningKey> =
  /* @__PURE__ */ createSigningKeyJWKImporter<ECDSASigningKey>(
    "ECDSASigningKey",
    () => P521_ALGORITHM,
    { curve: "p-521" },
  );

/** Imports an `ECDSA` `P-256` verifying key from SPKI DER bytes. @supports native */
export const importP256VerifyingKeySPKI: ImportVerifyingKeySPKIFunction<ECDSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeySPKIImporter<ECDSAVerifyingKey>(
    "ECDSAVerifyingKey",
    () => P256_ALGORITHM,
    { curve: "p-256" },
  );

/** Imports an `ECDSA` `P-384` verifying key from SPKI DER bytes. @supports native */
export const importP384VerifyingKeySPKI: ImportVerifyingKeySPKIFunction<ECDSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeySPKIImporter<ECDSAVerifyingKey>(
    "ECDSAVerifyingKey",
    () => P384_ALGORITHM,
    { curve: "p-384" },
  );

/** Imports an `ECDSA` `P-521` verifying key from SPKI DER bytes. @supports native */
export const importP521VerifyingKeySPKI: ImportVerifyingKeySPKIFunction<ECDSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeySPKIImporter<ECDSAVerifyingKey>(
    "ECDSAVerifyingKey",
    () => P521_ALGORITHM,
    { curve: "p-521" },
  );

/** Imports an uncompressed raw `ECDSA` `P-256` verifying key. @supports native */
export const importP256VerifyingKeyRaw: ImportVerifyingKeyRawFunction<ECDSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyRawImporter<ECDSAVerifyingKey>(
    "ECDSAVerifyingKey",
    P256_ALGORITHM,
    { curve: "p-256" },
  );

/** Imports an uncompressed raw `ECDSA` `P-384` verifying key. @supports native */
export const importP384VerifyingKeyRaw: ImportVerifyingKeyRawFunction<ECDSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyRawImporter<ECDSAVerifyingKey>(
    "ECDSAVerifyingKey",
    P384_ALGORITHM,
    { curve: "p-384" },
  );

/** Imports an uncompressed raw `ECDSA` `P-521` verifying key. @supports native */
export const importP521VerifyingKeyRaw: ImportVerifyingKeyRawFunction<ECDSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyRawImporter<ECDSAVerifyingKey>(
    "ECDSAVerifyingKey",
    P521_ALGORITHM,
    { curve: "p-521" },
  );

/** Imports an `ECDSA` `P-256` verifying key from a JWK object. @supports native */
export const importP256VerifyingKeyJWK: ImportVerifyingKeyJWKFunction<ECDSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyJWKImporter<ECDSAVerifyingKey>(
    "ECDSAVerifyingKey",
    () => P256_ALGORITHM,
    { curve: "p-256" },
  );

/** Imports an `ECDSA` `P-384` verifying key from a JWK object. @supports native */
export const importP384VerifyingKeyJWK: ImportVerifyingKeyJWKFunction<ECDSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyJWKImporter<ECDSAVerifyingKey>(
    "ECDSAVerifyingKey",
    () => P384_ALGORITHM,
    { curve: "p-384" },
  );

/** Imports an `ECDSA` `P-521` verifying key from a JWK object. @supports native */
export const importP521VerifyingKeyJWK: ImportVerifyingKeyJWKFunction<ECDSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyJWKImporter<ECDSAVerifyingKey>(
    "ECDSAVerifyingKey",
    () => P521_ALGORITHM,
    { curve: "p-521" },
  );

/** Exports an extractable `ECDSA` signing key as PKCS#8 DER bytes. @supports native */
export const exportSigningKeyPKCS8: ExportSigningKeyPKCS8Function<ECDSASigningKey> =
  /* @__PURE__ */ createSigningKeyPKCS8Exporter<ECDSASigningKey>();

/** Exports an extractable `ECDSA` signing key as a JWK object. @supports native */
export const exportSigningKeyJWK: ExportSigningKeyJWKFunction<ECDSASigningKey> =
  /* @__PURE__ */ createSigningKeyJWKExporter<ECDSASigningKey>();

/** Exports an `ECDSA` verifying key as SPKI DER bytes. @supports native */
export const exportVerifyingKeySPKI: ExportVerifyingKeySPKIFunction<ECDSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeySPKIExporter<ECDSAVerifyingKey>();

/** Exports an uncompressed raw `ECDSA` verifying public key. @supports native */
export const exportVerifyingKeyRaw: ExportVerifyingKeyRawFunction<ECDSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyRawExporter<ECDSAVerifyingKey>();

/** Exports an `ECDSA` verifying key as a JWK object. @supports native */
export const exportVerifyingKeyJWK: ExportVerifyingKeyJWKFunction<ECDSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyJWKExporter<ECDSAVerifyingKey>();

/** Signs a message payload using an `ECDSA` private key. @supports native */
export const sign: SignFunction<ECDSASigningKey, ECDSASignOptions> =
  /* @__PURE__ */ createMessageSigner<ECDSASigningKey, ECDSASignOptions>(
    "ECDSASigningKey",
    buildECDSAOperationAlgorithm,
  );

/** Verifies an `ECDSA` signature against a public key and message. @supports native */
export const verify: VerifyFunction<ECDSAVerifyingKey, ECDSASignOptions> =
  /* @__PURE__ */ createMessageVerifier<ECDSAVerifyingKey, ECDSASignOptions>(
    "ECDSAVerifyingKey",
    buildECDSAOperationAlgorithm,
  );
