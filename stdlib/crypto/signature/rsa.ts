/**
 * RSA digital signatures using `RSA-PSS` and `RSASSA-PKCS1-v1_5`.
 *
 * @module ttunlov:crypto/signature/rsa
 */

import type { DigestFunction, SyncDigestFunction } from "ttunlov:crypto/digest/types";
import type {
  ExportSigningKeyJWKFunction,
  ExportSigningKeyPKCS8Function,
  ExportVerifyingKeyJWKFunction,
  ExportVerifyingKeySPKIFunction,
  GenerateSignatureKeyPairFunction,
  ImportSigningKeyJWKFunction,
  ImportSigningKeyPKCS8Function,
  ImportVerifyingKeyJWKFunction,
  ImportVerifyingKeySPKIFunction,
  SignatureKeyOptions,
  SignatureKeyPair,
  SignFunction,
  SigningKey,
  VerifyFunction,
  VerifyingKey,
} from "ttunlov:crypto/signature/types";
import { resolveNativeHashName } from "ttunlov:crypto/_internal/channels";
import { sha256 } from "ttunlov:crypto/digest/sha";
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
  createVerifyingKeySPKIExporter,
  createVerifyingKeySPKIImporter,
} from "ttunlov:crypto/signature/_internal/operations";

const DEFAULT_RSA_MODULUS_LENGTH_BITS = 2048;

/** Disposable handle for an `RSA-PSS` signing private key. */
export interface RSAPSSSigningKey extends SigningKey {
  readonly [Symbol.toStringTag]: "RSAPSSSigningKey";
}

/** Disposable handle for an `RSA-PSS` verifying public key. */
export interface RSAPSSVerifyingKey extends VerifyingKey {
  readonly [Symbol.toStringTag]: "RSAPSSVerifyingKey";
}

/** Disposable pair of matching `RSA-PSS` signing and verifying keys. */
export type RSAPSSKeyPair = SignatureKeyPair<RSAPSSSigningKey, RSAPSSVerifyingKey>;

/** Disposable handle for an `RSASSA-PKCS1-v1_5` signing private key. */
export interface RSAPKCS1v15SigningKey extends SigningKey {
  readonly [Symbol.toStringTag]: "RSAPKCS1v15SigningKey";
}

/** Disposable handle for an `RSASSA-PKCS1-v1_5` verifying public key. */
export interface RSAPKCS1v15VerifyingKey extends VerifyingKey {
  readonly [Symbol.toStringTag]: "RSAPKCS1v15VerifyingKey";
}

/** Disposable pair of matching `RSASSA-PKCS1-v1_5` signing and verifying keys. */
export type RSAPKCS1v15KeyPair = SignatureKeyPair<RSAPKCS1v15SigningKey, RSAPKCS1v15VerifyingKey>;

/** Union of RSA signing key handle types. */
export type RSASigningKey = RSAPSSSigningKey | RSAPKCS1v15SigningKey;

/** Union of RSA verifying key handle types. */
export type RSAVerifyingKey = RSAPSSVerifyingKey | RSAPKCS1v15VerifyingKey;

/** Options for generating an RSA signature key pair. */
export interface GenerateRSAKeyPairOptions extends SignatureKeyOptions {
  /**
   * Native SHA digest function bound to the RSA key.
   *
   * @default `sha256`
   */
  readonly hash?: DigestFunction | SyncDigestFunction;
  /**
   * RSA modulus size in bits (minimum `1024`).
   *
   * @default `2048`
   */
  readonly modulusLengthBits?: number;
}

/** Options for importing an RSA signing private key. */
export interface ImportRSASigningKeyOptions extends SignatureKeyOptions {
  /**
   * Native SHA digest function bound to the imported RSA key.
   *
   * @default `sha256`
   */
  readonly hash?: DigestFunction | SyncDigestFunction;
}

/** Options for importing an RSA verifying public key. */
export interface ImportRSAVerifyingKeyOptions {
  /**
   * Native SHA digest function bound to the imported RSA key.
   *
   * @default `sha256`
   */
  readonly hash?: DigestFunction | SyncDigestFunction;
}

/** Per-operation options for `RSA-PSS` signing and verification. */
export interface RSAPSSSignOptions {
  /**
   * Salt length in bytes for `RSA-PSS`.
   *
   * @default key hash digest length
   */
  readonly saltLengthBytes?: number;
}

function buildRSAKeyAlgorithm(
  nativeName: "RSA-PSS" | "RSASSA-PKCS1-v1_5",
  options?: {
    readonly hash?: DigestFunction | SyncDigestFunction;
    readonly modulusLengthBits?: number;
  },
): Record<string, unknown> {
  return {
    name: nativeName,
    modulusLength: options?.modulusLengthBits ?? DEFAULT_RSA_MODULUS_LENGTH_BITS,
    hash: resolveNativeHashName(options?.hash ?? sha256),
  };
}

function buildRSAPSSOperationAlgorithm(
  _key: RSAPSSSigningKey | RSAPSSVerifyingKey,
  options?: RSAPSSSignOptions,
): Record<string, unknown> {
  return options?.saltLengthBytes === undefined
    ? { name: "RSA-PSS" }
    : { name: "RSA-PSS", saltLength: options.saltLengthBytes };
}

/** Generates a fresh `RSA-PSS` key pair. @supports native */
export const generateRSAPSSKeyPair: GenerateSignatureKeyPairFunction<
  RSAPSSSigningKey,
  RSAPSSVerifyingKey,
  GenerateRSAKeyPairOptions
> = /* @__PURE__ */ createSignatureKeyPairGenerator<
  RSAPSSSigningKey,
  RSAPSSVerifyingKey,
  GenerateRSAKeyPairOptions
>("RSAPSSSigningKey", "RSAPSSVerifyingKey", (options) => buildRSAKeyAlgorithm("RSA-PSS", options));

/** Imports an `RSA-PSS` signing key from PKCS#8 DER bytes. @supports native */
export const importRSAPSSSigningKeyPKCS8: ImportSigningKeyPKCS8Function<
  RSAPSSSigningKey,
  ImportRSASigningKeyOptions
> = /* @__PURE__ */ createSigningKeyPKCS8Importer<RSAPSSSigningKey, ImportRSASigningKeyOptions>(
  "RSAPSSSigningKey",
  (options) => buildRSAKeyAlgorithm("RSA-PSS", options),
);

/** Imports an `RSA-PSS` signing key from a JWK object. @supports native */
export const importRSAPSSSigningKeyJWK: ImportSigningKeyJWKFunction<
  RSAPSSSigningKey,
  ImportRSASigningKeyOptions
> = /* @__PURE__ */ createSigningKeyJWKImporter<RSAPSSSigningKey, ImportRSASigningKeyOptions>(
  "RSAPSSSigningKey",
  (options) => buildRSAKeyAlgorithm("RSA-PSS", options),
);

/** Imports an `RSA-PSS` verifying key from SPKI DER bytes. @supports native */
export const importRSAPSSVerifyingKeySPKI: ImportVerifyingKeySPKIFunction<
  RSAPSSVerifyingKey,
  ImportRSAVerifyingKeyOptions
> = /* @__PURE__ */ createVerifyingKeySPKIImporter<
  RSAPSSVerifyingKey,
  ImportRSAVerifyingKeyOptions
>("RSAPSSVerifyingKey", (options) => buildRSAKeyAlgorithm("RSA-PSS", options));

/** Imports an `RSA-PSS` verifying key from a JWK object. @supports native */
export const importRSAPSSVerifyingKeyJWK: ImportVerifyingKeyJWKFunction<
  RSAPSSVerifyingKey,
  ImportRSAVerifyingKeyOptions
> = /* @__PURE__ */ createVerifyingKeyJWKImporter<RSAPSSVerifyingKey, ImportRSAVerifyingKeyOptions>(
  "RSAPSSVerifyingKey",
  (options) => buildRSAKeyAlgorithm("RSA-PSS", options),
);

/** Signs a message payload using an `RSA-PSS` private key. @supports native */
export const signRSAPSS: SignFunction<RSAPSSSigningKey, RSAPSSSignOptions> =
  /* @__PURE__ */ createMessageSigner<RSAPSSSigningKey, RSAPSSSignOptions>(
    "RSAPSSSigningKey",
    buildRSAPSSOperationAlgorithm,
  );

/** Verifies an `RSA-PSS` signature against a public key and message. @supports native */
export const verifyRSAPSS: VerifyFunction<RSAPSSVerifyingKey, RSAPSSSignOptions> =
  /* @__PURE__ */ createMessageVerifier<RSAPSSVerifyingKey, RSAPSSSignOptions>(
    "RSAPSSVerifyingKey",
    buildRSAPSSOperationAlgorithm,
  );

/** Generates a fresh `RSASSA-PKCS1-v1_5` key pair. @supports native */
export const generateRSAPKCS1v15KeyPair: GenerateSignatureKeyPairFunction<
  RSAPKCS1v15SigningKey,
  RSAPKCS1v15VerifyingKey,
  GenerateRSAKeyPairOptions
> = /* @__PURE__ */ createSignatureKeyPairGenerator<
  RSAPKCS1v15SigningKey,
  RSAPKCS1v15VerifyingKey,
  GenerateRSAKeyPairOptions
>("RSAPKCS1v15SigningKey", "RSAPKCS1v15VerifyingKey", (options) =>
  buildRSAKeyAlgorithm("RSASSA-PKCS1-v1_5", options),
);

/** Imports an `RSASSA-PKCS1-v1_5` signing key from PKCS#8 DER bytes. @supports native */
export const importRSAPKCS1v15SigningKeyPKCS8: ImportSigningKeyPKCS8Function<
  RSAPKCS1v15SigningKey,
  ImportRSASigningKeyOptions
> = /* @__PURE__ */ createSigningKeyPKCS8Importer<
  RSAPKCS1v15SigningKey,
  ImportRSASigningKeyOptions
>("RSAPKCS1v15SigningKey", (options) => buildRSAKeyAlgorithm("RSASSA-PKCS1-v1_5", options));

/** Imports an `RSASSA-PKCS1-v1_5` signing key from a JWK object. @supports native */
export const importRSAPKCS1v15SigningKeyJWK: ImportSigningKeyJWKFunction<
  RSAPKCS1v15SigningKey,
  ImportRSASigningKeyOptions
> = /* @__PURE__ */ createSigningKeyJWKImporter<RSAPKCS1v15SigningKey, ImportRSASigningKeyOptions>(
  "RSAPKCS1v15SigningKey",
  (options) => buildRSAKeyAlgorithm("RSASSA-PKCS1-v1_5", options),
);

/** Imports an `RSASSA-PKCS1-v1_5` verifying key from SPKI DER bytes. @supports native */
export const importRSAPKCS1v15VerifyingKeySPKI: ImportVerifyingKeySPKIFunction<
  RSAPKCS1v15VerifyingKey,
  ImportRSAVerifyingKeyOptions
> = /* @__PURE__ */ createVerifyingKeySPKIImporter<
  RSAPKCS1v15VerifyingKey,
  ImportRSAVerifyingKeyOptions
>("RSAPKCS1v15VerifyingKey", (options) => buildRSAKeyAlgorithm("RSASSA-PKCS1-v1_5", options));

/** Imports an `RSASSA-PKCS1-v1_5` verifying key from a JWK object. @supports native */
export const importRSAPKCS1v15VerifyingKeyJWK: ImportVerifyingKeyJWKFunction<
  RSAPKCS1v15VerifyingKey,
  ImportRSAVerifyingKeyOptions
> = /* @__PURE__ */ createVerifyingKeyJWKImporter<
  RSAPKCS1v15VerifyingKey,
  ImportRSAVerifyingKeyOptions
>("RSAPKCS1v15VerifyingKey", (options) => buildRSAKeyAlgorithm("RSASSA-PKCS1-v1_5", options));

/** Signs a message payload using an `RSASSA-PKCS1-v1_5` private key. @supports native */
export const signRSAPKCS1v15: SignFunction<RSAPKCS1v15SigningKey> =
  /* @__PURE__ */ createMessageSigner<RSAPKCS1v15SigningKey>("RSAPKCS1v15SigningKey", () => ({
    name: "RSASSA-PKCS1-v1_5",
  }));

/** Verifies an `RSASSA-PKCS1-v1_5` signature against a public key and message. @supports native */
export const verifyRSAPKCS1v15: VerifyFunction<RSAPKCS1v15VerifyingKey> =
  /* @__PURE__ */ createMessageVerifier<RSAPKCS1v15VerifyingKey>("RSAPKCS1v15VerifyingKey", () => ({
    name: "RSASSA-PKCS1-v1_5",
  }));

/** Exports an extractable RSA signing key as PKCS#8 DER bytes. @supports native */
export const exportSigningKeyPKCS8: ExportSigningKeyPKCS8Function<RSASigningKey> =
  /* @__PURE__ */ createSigningKeyPKCS8Exporter<RSASigningKey>();

/** Exports an extractable RSA signing key as a JWK object. @supports native */
export const exportSigningKeyJWK: ExportSigningKeyJWKFunction<RSASigningKey> =
  /* @__PURE__ */ createSigningKeyJWKExporter<RSASigningKey>();

/** Exports an RSA verifying key as SPKI DER bytes. @supports native */
export const exportVerifyingKeySPKI: ExportVerifyingKeySPKIFunction<RSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeySPKIExporter<RSAVerifyingKey>();

/** Exports an RSA verifying key as a JWK object. @supports native */
export const exportVerifyingKeyJWK: ExportVerifyingKeyJWKFunction<RSAVerifyingKey> =
  /* @__PURE__ */ createVerifyingKeyJWKExporter<RSAVerifyingKey>();
