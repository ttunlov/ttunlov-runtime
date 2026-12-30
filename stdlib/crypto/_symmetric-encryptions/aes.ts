/**
 * `ttunlov:crypto/_symmetric-encryptions/aes`: Native AES family providers
 * (`aes-gcm`, `aes-cbc`, `aes-ctr`, and `aes-kw`). Not part of the
 * public API surface.
 *
 * @module
 * @internal
 */

import type {
  SymmetricEncryptionProvider,
  SymmetricKeyRecord,
} from "ttunlov:crypto/_symmetric-encryptions/types";
import { importKeyBytes, importKeyJWK, requireNativeCryptoCiphersChannel } from "ttunlov:crypto/_internal";
import { encodeBytes } from "ttunlov:encoding/hex";

const BITS_PER_BYTE = 8;
const DEFAULT_AES_KEY_LENGTH_BITS = 256;

export type AESSymmetricAlgorithm = "aes-gcm" | "aes-cbc" | "aes-ctr" | "aes-kw";

interface AESProviderSpec {
  readonly algorithm: AESSymmetricAlgorithm;
  readonly nativeAlgorithmName: "AES-GCM" | "AES-CBC" | "AES-CTR" | "AES-KW";
  readonly allowedUsages: readonly string[];
  readonly supportsCipherOperations: boolean;
  readonly supportsKeyWrap: boolean;
  serializeParameters(parameters: unknown): Record<string, unknown>;
}

function serializeAESGCMParameters(parameters: unknown): Record<string, unknown> {
  const gcm = parameters as {
    readonly initializationVector?: unknown;
    readonly additionalAuthenticatedData?: Uint8Array;
    readonly tagLengthBits?: number;
  };
  if (!(gcm.initializationVector instanceof Uint8Array)) {
    throw new TypeError("AES-GCM requires an initializationVector Uint8Array");
  }
  return {
    name: "AES-GCM",
    iv: encodeBytes(gcm.initializationVector),
    ...(gcm.additionalAuthenticatedData === undefined
      ? {}
      : { additionalData: encodeBytes(gcm.additionalAuthenticatedData) }),
    ...(gcm.tagLengthBits === undefined ? {} : { tagLength: gcm.tagLengthBits }),
  };
}

function serializeAESCBCParameters(parameters: unknown): Record<string, unknown> {
  const cbc = parameters as { readonly initializationVector?: unknown };
  if (!(cbc.initializationVector instanceof Uint8Array)) {
    throw new TypeError("AES-CBC requires an initializationVector Uint8Array");
  }
  return {
    name: "AES-CBC",
    iv: encodeBytes(cbc.initializationVector),
  };
}

function serializeAESCTRParameters(parameters: unknown): Record<string, unknown> {
  const ctr = parameters as {
    readonly counter?: unknown;
    readonly counterLengthBits?: number;
  };
  if (!(ctr.counter instanceof Uint8Array)) {
    throw new TypeError("AES-CTR requires a counter Uint8Array");
  }
  return ctr.counterLengthBits === undefined
    ? {
        name: "AES-CTR",
        counter: encodeBytes(ctr.counter),
      }
    : {
        name: "AES-CTR",
        counter: encodeBytes(ctr.counter),
        length: ctr.counterLengthBits,
      };
}

function rejectAESKWCipher(): never {
  throw new TypeError("AES-KW keys can only be used with wrapKey and unwrapKey");
}

const AES_SPECS: readonly AESProviderSpec[] = [
  {
    algorithm: "aes-gcm",
    nativeAlgorithmName: "AES-GCM",
    allowedUsages: ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
    supportsCipherOperations: true,
    supportsKeyWrap: false,
    serializeParameters: serializeAESGCMParameters,
  },
  {
    algorithm: "aes-cbc",
    nativeAlgorithmName: "AES-CBC",
    allowedUsages: ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
    supportsCipherOperations: true,
    supportsKeyWrap: false,
    serializeParameters: serializeAESCBCParameters,
  },
  {
    algorithm: "aes-ctr",
    nativeAlgorithmName: "AES-CTR",
    allowedUsages: ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
    supportsCipherOperations: true,
    supportsKeyWrap: false,
    serializeParameters: serializeAESCTRParameters,
  },
  {
    algorithm: "aes-kw",
    nativeAlgorithmName: "AES-KW",
    allowedUsages: ["wrapKey", "unwrapKey"],
    supportsCipherOperations: false,
    supportsKeyWrap: true,
    serializeParameters: rejectAESKWCipher,
  },
];

function createAESProvider(
  spec: AESProviderSpec,
): SymmetricEncryptionProvider<AESSymmetricAlgorithm> {
  return {
    algorithm: spec.algorithm,
    nativeAlgorithmName: spec.nativeAlgorithmName,
    allowedUsages: spec.allowedUsages,
    supportsCipherOperations: spec.supportsCipherOperations,
    supportsKeyWrap: spec.supportsKeyWrap,
    generateKey(keyLengthBits: number | undefined, isExtractable: boolean): SymmetricKeyRecord {
      const resolvedBits = keyLengthBits ?? DEFAULT_AES_KEY_LENGTH_BITS;
      const response = requireNativeCryptoCiphersChannel().call<{ readonly key: { readonly id: number } }>(
        "generate_key",
        {
          algorithm: { name: spec.nativeAlgorithmName, length: resolvedBits },
          extractable: isExtractable,
          usages: spec.allowedUsages,
        },
      );
      return { id: response.key.id, keyLengthBits: resolvedBits };
    },
    importRawKey(rawKey: Uint8Array, isExtractable: boolean): SymmetricKeyRecord {
      const imported = importKeyBytes(
        "raw",
        rawKey,
        { name: spec.nativeAlgorithmName },
        isExtractable,
        spec.allowedUsages,
      );
      return { id: imported.id, keyLengthBits: rawKey.byteLength * BITS_PER_BYTE };
    },
    importJWKKey(
      jwk: Readonly<Record<string, unknown>>,
      isExtractable: boolean,
    ): SymmetricKeyRecord {
      const imported = importKeyJWK(
        jwk,
        { name: spec.nativeAlgorithmName },
        isExtractable,
        spec.allowedUsages,
      );
      return {
        id: imported.id,
        keyLengthBits: imported.algorithm.length ?? DEFAULT_AES_KEY_LENGTH_BITS,
      };
    },
    encrypt(keyId: number, parameters: unknown, plaintext: Uint8Array): Uint8Array<ArrayBuffer> {
      return requireNativeCryptoCiphersChannel().callBinary(
        "encrypt",
        { algorithm: spec.serializeParameters(parameters), keyId },
        plaintext,
      );
    },
    decrypt(keyId: number, parameters: unknown, ciphertext: Uint8Array): Uint8Array<ArrayBuffer> {
      return requireNativeCryptoCiphersChannel().callBinary(
        "decrypt",
        { algorithm: spec.serializeParameters(parameters), keyId },
        ciphertext,
      );
    },
  };
}

/**
 * Symmetric encryption providers for the AES family (`aes-gcm`, `aes-cbc`,
 * `aes-ctr`, and `aes-kw`).
 */
export const AES_ENCRYPTION_PROVIDERS: readonly SymmetricEncryptionProvider<AESSymmetricAlgorithm>[] =
  AES_SPECS.map((spec) => createAESProvider(spec));
