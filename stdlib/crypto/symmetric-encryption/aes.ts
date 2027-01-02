/**
 * AES symmetric encryption (`AES-GCM`, `AES-CBC`, `AES-CTR`) and key wrapping
 * (`AES-KW`).
 *
 * @module ttunlov:crypto/symmetric-encryption/aes
 */

import type {
  ExportSymmetricKeyFunction,
  ExportSymmetricKeyJWKFunction,
  GenerateSymmetricKeyFunction,
  ImportSymmetricKeyFunction,
  ImportSymmetricKeyJWKFunction,
  ImportSymmetricKeyOptions,
  SymmetricDecryptFunction,
  SymmetricEncryptFunction,
  SymmetricKey,
} from "ttunlov:crypto/symmetric-encryption/types";
import {
  createAESKWKeyUnwrapper,
  createAESKWKeyWrapper,
  createSymmetricDecrypter,
  createSymmetricEncrypter,
  createSymmetricKeyExporter,
  createSymmetricKeyGenerator,
  createSymmetricKeyImporter,
  createSymmetricKeyJWKExporter,
  createSymmetricKeyJWKImporter,
} from "ttunlov:crypto/symmetric-encryption/_internal/operations";
import { encodeBytes } from "ttunlov:encoding/hex";

const DEFAULT_AES_KEY_LENGTH_BITS = 256;
const AES_CIPHER_USAGES: readonly string[] = ["encrypt", "decrypt", "wrapKey", "unwrapKey"];
const AES_KW_USAGES: readonly string[] = ["wrapKey", "unwrapKey"];

/** Supported AES key sizes in bits. */
export type AESKeyLengthBits = 128 | 192 | 256;

/** Options for generating an AES secret key. */
export interface AESKeyOptions extends ImportSymmetricKeyOptions {
  /**
   * AES key length in bits.
   *
   * @default `256`
   */
  readonly keyLengthBits?: AESKeyLengthBits;
}

/** Disposable handle for an `AES-GCM` secret key. */
export interface AESGCMKey extends SymmetricKey {
  readonly [Symbol.toStringTag]: "AESGCMKey";
}

/** Disposable handle for an `AES-CBC` secret key. */
export interface AESCBCKey extends SymmetricKey {
  readonly [Symbol.toStringTag]: "AESCBCKey";
}

/** Disposable handle for an `AES-CTR` secret key. */
export interface AESCTRKey extends SymmetricKey {
  readonly [Symbol.toStringTag]: "AESCTRKey";
}

/** Disposable handle for an `AES-KW` key-encryption key. */
export interface AESKWKey extends SymmetricKey {
  readonly [Symbol.toStringTag]: "AESKWKey";
}

/** Union of all AES key handle types. */
export type AESKey = AESGCMKey | AESCBCKey | AESCTRKey | AESKWKey;

/** Parameters for `AES-GCM` encryption and decryption. */
export interface AESGCMParameters {
  /** Unique 12-byte or 16-byte nonce. */
  readonly initializationVector: Readonly<Uint8Array>;
  /**
   * Optional additional authenticated data.
   *
   * @default `new Uint8Array(0)`
   */
  readonly additionalAuthenticatedData?: Readonly<Uint8Array>;
  /**
   * Authentication tag size in bits.
   *
   * @default `128`
   */
  readonly tagLengthBits?: 32 | 64 | 96 | 104 | 112 | 120 | 128;
}

/** Parameters for `AES-CBC` encryption and decryption. */
export interface AESCBCParameters {
  /** 16-byte initialization vector. */
  readonly initializationVector: Readonly<Uint8Array>;
}

/** Parameters for `AES-CTR` encryption and decryption. */
export interface AESCTRParameters {
  /** 16-byte initial counter block. */
  readonly counter: Readonly<Uint8Array>;
  /**
   * Number of right-most counter bits incremented per block (`1` to `128`).
   *
   * @default `64`
   */
  readonly counterLengthBits?: number;
}

function buildAESKeyAlgorithm(
  nativeName: "AES-GCM" | "AES-CBC" | "AES-CTR" | "AES-KW",
  options?: AESKeyOptions,
): { readonly algorithm: Record<string, unknown>; readonly keyLengthBits: number } {
  const keyLengthBits = options?.keyLengthBits ?? DEFAULT_AES_KEY_LENGTH_BITS;
  return { algorithm: { name: nativeName, length: keyLengthBits }, keyLengthBits };
}

function serializeAESGCMParameters(parameters: AESGCMParameters): Record<string, unknown> {
  if (!(parameters.initializationVector instanceof Uint8Array)) {
    throw new TypeError("AES-GCM requires an initializationVector Uint8Array");
  }
  return {
    name: "AES-GCM",
    iv: encodeBytes(parameters.initializationVector),
    ...(parameters.additionalAuthenticatedData instanceof Uint8Array
      ? { additionalData: encodeBytes(parameters.additionalAuthenticatedData) }
      : {}),
    ...(typeof parameters.tagLengthBits === "number"
      ? { tagLength: parameters.tagLengthBits }
      : {}),
  };
}

function serializeAESCBCParameters(parameters: AESCBCParameters): Record<string, unknown> {
  if (!(parameters.initializationVector instanceof Uint8Array)) {
    throw new TypeError("AES-CBC requires an initializationVector Uint8Array");
  }
  return {
    name: "AES-CBC",
    iv: encodeBytes(parameters.initializationVector),
  };
}

function serializeAESCTRParameters(parameters: AESCTRParameters): Record<string, unknown> {
  if (!(parameters.counter instanceof Uint8Array)) {
    throw new TypeError("AES-CTR requires a counter Uint8Array");
  }
  return typeof parameters.counterLengthBits === "number"
    ? {
        name: "AES-CTR",
        counter: encodeBytes(parameters.counter),
        length: parameters.counterLengthBits,
      }
    : {
        name: "AES-CTR",
        counter: encodeBytes(parameters.counter),
      };
}

/** Generates a fresh `AES-GCM` secret key. @supports native */
export const generateAESGCMKey: GenerateSymmetricKeyFunction<AESGCMKey, AESKeyOptions> =
  /* @__PURE__ */ createSymmetricKeyGenerator<AESGCMKey, AESKeyOptions>(
    "AESGCMKey",
    (options) => buildAESKeyAlgorithm("AES-GCM", options),
    AES_CIPHER_USAGES,
  );

/** Imports raw bytes as an `AES-GCM` secret key. @supports native */
export const importAESGCMKey: ImportSymmetricKeyFunction<AESGCMKey> =
  /* @__PURE__ */ createSymmetricKeyImporter<AESGCMKey>("AESGCMKey", "AES-GCM", AES_CIPHER_USAGES);

/** Imports a JWK as an `AES-GCM` secret key. @supports native */
export const importAESGCMKeyJWK: ImportSymmetricKeyJWKFunction<AESGCMKey> =
  /* @__PURE__ */ createSymmetricKeyJWKImporter<AESGCMKey>(
    "AESGCMKey",
    "AES-GCM",
    AES_CIPHER_USAGES,
  );

/** Encrypts plaintext using `AES-GCM`. @supports native */
export const encryptAESGCM: SymmetricEncryptFunction<AESGCMKey, AESGCMParameters> =
  /* @__PURE__ */ createSymmetricEncrypter<AESGCMKey, AESGCMParameters>(
    "AESGCMKey",
    serializeAESGCMParameters,
  );

/** Decrypts ciphertext using `AES-GCM`. @supports native */
export const decryptAESGCM: SymmetricDecryptFunction<AESGCMKey, AESGCMParameters> =
  /* @__PURE__ */ createSymmetricDecrypter<AESGCMKey, AESGCMParameters>(
    "AESGCMKey",
    serializeAESGCMParameters,
  );

/** Generates a fresh `AES-CBC` secret key. @supports native */
export const generateAESCBCKey: GenerateSymmetricKeyFunction<AESCBCKey, AESKeyOptions> =
  /* @__PURE__ */ createSymmetricKeyGenerator<AESCBCKey, AESKeyOptions>(
    "AESCBCKey",
    (options) => buildAESKeyAlgorithm("AES-CBC", options),
    AES_CIPHER_USAGES,
  );

/** Imports raw bytes as an `AES-CBC` secret key. @supports native */
export const importAESCBCKey: ImportSymmetricKeyFunction<AESCBCKey> =
  /* @__PURE__ */ createSymmetricKeyImporter<AESCBCKey>("AESCBCKey", "AES-CBC", AES_CIPHER_USAGES);

/** Imports a JWK as an `AES-CBC` secret key. @supports native */
export const importAESCBCKeyJWK: ImportSymmetricKeyJWKFunction<AESCBCKey> =
  /* @__PURE__ */ createSymmetricKeyJWKImporter<AESCBCKey>(
    "AESCBCKey",
    "AES-CBC",
    AES_CIPHER_USAGES,
  );

/** Encrypts plaintext using `AES-CBC`. @supports native */
export const encryptAESCBC: SymmetricEncryptFunction<AESCBCKey, AESCBCParameters> =
  /* @__PURE__ */ createSymmetricEncrypter<AESCBCKey, AESCBCParameters>(
    "AESCBCKey",
    serializeAESCBCParameters,
  );

/** Decrypts ciphertext using `AES-CBC`. @supports native */
export const decryptAESCBC: SymmetricDecryptFunction<AESCBCKey, AESCBCParameters> =
  /* @__PURE__ */ createSymmetricDecrypter<AESCBCKey, AESCBCParameters>(
    "AESCBCKey",
    serializeAESCBCParameters,
  );

/** Generates a fresh `AES-CTR` secret key. @supports native */
export const generateAESCTRKey: GenerateSymmetricKeyFunction<AESCTRKey, AESKeyOptions> =
  /* @__PURE__ */ createSymmetricKeyGenerator<AESCTRKey, AESKeyOptions>(
    "AESCTRKey",
    (options) => buildAESKeyAlgorithm("AES-CTR", options),
    AES_CIPHER_USAGES,
  );

/** Imports raw bytes as an `AES-CTR` secret key. @supports native */
export const importAESCTRKey: ImportSymmetricKeyFunction<AESCTRKey> =
  /* @__PURE__ */ createSymmetricKeyImporter<AESCTRKey>("AESCTRKey", "AES-CTR", AES_CIPHER_USAGES);

/** Imports a JWK as an `AES-CTR` secret key. @supports native */
export const importAESCTRKeyJWK: ImportSymmetricKeyJWKFunction<AESCTRKey> =
  /* @__PURE__ */ createSymmetricKeyJWKImporter<AESCTRKey>(
    "AESCTRKey",
    "AES-CTR",
    AES_CIPHER_USAGES,
  );

/** Encrypts plaintext using `AES-CTR`. @supports native */
export const encryptAESCTR: SymmetricEncryptFunction<AESCTRKey, AESCTRParameters> =
  /* @__PURE__ */ createSymmetricEncrypter<AESCTRKey, AESCTRParameters>(
    "AESCTRKey",
    serializeAESCTRParameters,
  );

/** Decrypts ciphertext using `AES-CTR`. @supports native */
export const decryptAESCTR: SymmetricDecryptFunction<AESCTRKey, AESCTRParameters> =
  /* @__PURE__ */ createSymmetricDecrypter<AESCTRKey, AESCTRParameters>(
    "AESCTRKey",
    serializeAESCTRParameters,
  );

/** Generates a fresh `AES-KW` key-encryption key. @supports native */
export const generateAESKWKey: GenerateSymmetricKeyFunction<AESKWKey, AESKeyOptions> =
  /* @__PURE__ */ createSymmetricKeyGenerator<AESKWKey, AESKeyOptions>(
    "AESKWKey",
    (options) => buildAESKeyAlgorithm("AES-KW", options),
    AES_KW_USAGES,
  );

/** Imports raw bytes as an `AES-KW` key-encryption key. @supports native */
export const importAESKWKey: ImportSymmetricKeyFunction<AESKWKey> =
  /* @__PURE__ */ createSymmetricKeyImporter<AESKWKey>("AESKWKey", "AES-KW", AES_KW_USAGES);

/** Imports a JWK as an `AES-KW` key-encryption key. @supports native */
export const importAESKWKeyJWK: ImportSymmetricKeyJWKFunction<AESKWKey> =
  /* @__PURE__ */ createSymmetricKeyJWKImporter<AESKWKey>("AESKWKey", "AES-KW", AES_KW_USAGES);

/** Wraps an extractable {@link SymmetricKey} using an `AES-KW` key-encryption key. @supports native */
export const wrapKey: (wrappingKey: AESKWKey, targetKey: SymmetricKey) => Promise<Uint8Array> =
  /* @__PURE__ */ createAESKWKeyWrapper<AESKWKey>("AESKWKey");

/** Unwraps an `AES-GCM` key wrapped with `AES-KW`. @supports native */
export const unwrapAESGCMKey: (
  wrappingKey: AESKWKey,
  wrappedKeyBytes: Readonly<Uint8Array>,
  options?: ImportSymmetricKeyOptions,
) => Promise<AESGCMKey> = /* @__PURE__ */ createAESKWKeyUnwrapper<AESKWKey, AESGCMKey>(
  "AESKWKey",
  "AESGCMKey",
  "AES-GCM",
  AES_CIPHER_USAGES,
);

/** Unwraps an `AES-CBC` key wrapped with `AES-KW`. @supports native */
export const unwrapAESCBCKey: (
  wrappingKey: AESKWKey,
  wrappedKeyBytes: Readonly<Uint8Array>,
  options?: ImportSymmetricKeyOptions,
) => Promise<AESCBCKey> = /* @__PURE__ */ createAESKWKeyUnwrapper<AESKWKey, AESCBCKey>(
  "AESKWKey",
  "AESCBCKey",
  "AES-CBC",
  AES_CIPHER_USAGES,
);

/** Unwraps an `AES-CTR` key wrapped with `AES-KW`. @supports native */
export const unwrapAESCTRKey: (
  wrappingKey: AESKWKey,
  wrappedKeyBytes: Readonly<Uint8Array>,
  options?: ImportSymmetricKeyOptions,
) => Promise<AESCTRKey> = /* @__PURE__ */ createAESKWKeyUnwrapper<AESKWKey, AESCTRKey>(
  "AESKWKey",
  "AESCTRKey",
  "AES-CTR",
  AES_CIPHER_USAGES,
);

/** Unwraps an `AES-KW` key wrapped with `AES-KW`. @supports native */
export const unwrapAESKWKey: (
  wrappingKey: AESKWKey,
  wrappedKeyBytes: Readonly<Uint8Array>,
  options?: ImportSymmetricKeyOptions,
) => Promise<AESKWKey> = /* @__PURE__ */ createAESKWKeyUnwrapper<AESKWKey, AESKWKey>(
  "AESKWKey",
  "AESKWKey",
  "AES-KW",
  AES_KW_USAGES,
);

/** Exports an extractable {@link AESKey} as raw bytes. @supports native */
export const exportAESKey: ExportSymmetricKeyFunction<AESKey> =
  /* @__PURE__ */ createSymmetricKeyExporter<AESKey>();

/** Exports an extractable {@link AESKey} as a JWK object. @supports native */
export const exportAESKeyJWK: ExportSymmetricKeyJWKFunction<AESKey> =
  /* @__PURE__ */ createSymmetricKeyJWKExporter<AESKey>();
