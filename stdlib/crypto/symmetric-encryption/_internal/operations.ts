/**
 * Shared internal factories for native symmetric key management, encryption,
 * decryption, and key wrapping. Not part of the public API surface.
 *
 * @module ttunlov:crypto/symmetric-encryption/_internal/operations
 * @internal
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
import { bytesFromSource } from "ttunlov:bytes/buffer";
import { requireNativeCryptoCiphersChannel } from "ttunlov:crypto/_internal/channels";
import {
  exportKeyBytes,
  exportKeyJWK,
  importKeyBytes,
  importKeyJWK,
  registerKeyHandle,
  releaseNativeKey,
  requireKeyId,
} from "ttunlov:crypto/_internal/keys";

const BITS_PER_BYTE = 8;
const DEFAULT_UNWRAPPED_KEY_LENGTH_BITS = 256;

interface TaggedSymmetricKey extends SymmetricKey {
  readonly [Symbol.toStringTag]: string;
}

function createSymmetricKeyHandle<Key extends TaggedSymmetricKey>(
  keyId: number,
  tag: Key[typeof Symbol.toStringTag],
  keyLengthBits: number,
  isExtractable: boolean,
): Key {
  let isDisposed = false;
  const handle = {
    [Symbol.toStringTag]: tag,
    keyLengthBits,
    isExtractable,
    get disposed(): boolean {
      return isDisposed;
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      releaseNativeKey(keyId);
    },
  };
  registerKeyHandle(handle, keyId);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- branded handle constructed with exact runtime tag
  return handle as Key;
}

function requireTaggedSymmetricKeyId<Key extends TaggedSymmetricKey>(
  key: Key,
  expectedTag: Key[typeof Symbol.toStringTag],
): number {
  if (typeof key !== "object" || key === null || key[Symbol.toStringTag] !== expectedTag) {
    throw new TypeError(`Expected ${expectedTag} handle`);
  }
  return requireKeyId(key, expectedTag);
}

/**
 * Creates a symmetric key generator function for a specific native cipher.
 */
export function createSymmetricKeyGenerator<
  Key extends TaggedSymmetricKey,
  Options extends ImportSymmetricKeyOptions = ImportSymmetricKeyOptions,
>(
  tag: Key[typeof Symbol.toStringTag],
  buildAlgorithm: (options?: Options) => {
    readonly algorithm: Record<string, unknown>;
    readonly keyLengthBits: number;
  },
  usages: readonly string[],
): GenerateSymmetricKeyFunction<Key, Options> {
  return (options?: Options): Promise<Key> => {
    try {
      const isExtractable = options?.isExtractable ?? false;
      const { algorithm, keyLengthBits } = buildAlgorithm(options);
      const response = requireNativeCryptoCiphersChannel().call<{
        readonly key: { readonly id: number };
      }>("generate_key", {
        algorithm,
        extractable: isExtractable,
        usages,
      });
      return Promise.resolve(
        createSymmetricKeyHandle<Key>(response.key.id, tag, keyLengthBits, isExtractable),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/**
 * Creates a raw symmetric key importer function for a specific native cipher.
 */
export function createSymmetricKeyImporter<Key extends TaggedSymmetricKey>(
  tag: Key[typeof Symbol.toStringTag],
  nativeName: string,
  usages: readonly string[],
  fixedKeyLengthBits?: number,
): ImportSymmetricKeyFunction<Key> {
  return (rawKey: Readonly<Uint8Array>, options?: ImportSymmetricKeyOptions): Promise<Key> => {
    try {
      const isExtractable = options?.isExtractable ?? false;
      const imported = importKeyBytes("raw", rawKey, { name: nativeName }, isExtractable, usages);
      const keyLengthBits =
        fixedKeyLengthBits ??
        (typeof imported.algorithm.length === "number"
          ? imported.algorithm.length
          : rawKey.byteLength * BITS_PER_BYTE);
      return Promise.resolve(
        createSymmetricKeyHandle<Key>(imported.id, tag, keyLengthBits, isExtractable),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/**
 * Creates a JWK symmetric key importer function for a specific native cipher.
 */
export function createSymmetricKeyJWKImporter<Key extends TaggedSymmetricKey>(
  tag: Key[typeof Symbol.toStringTag],
  nativeName: string,
  usages: readonly string[],
  fixedKeyLengthBits?: number,
): ImportSymmetricKeyJWKFunction<Key> {
  return (
    jwk: Readonly<Record<string, unknown>>,
    options?: ImportSymmetricKeyOptions,
  ): Promise<Key> => {
    try {
      const isExtractable = options?.isExtractable ?? false;
      const imported = importKeyJWK(jwk, { name: nativeName }, isExtractable, usages);
      const keyLengthBits =
        fixedKeyLengthBits ??
        (typeof imported.algorithm.length === "number"
          ? imported.algorithm.length
          : DEFAULT_UNWRAPPED_KEY_LENGTH_BITS);
      return Promise.resolve(
        createSymmetricKeyHandle<Key>(imported.id, tag, keyLengthBits, isExtractable),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/**
 * Creates a raw symmetric key exporter function.
 */
export function createSymmetricKeyExporter<
  Key extends SymmetricKey,
>(): ExportSymmetricKeyFunction<Key> {
  return (key: Key): Promise<Uint8Array> => {
    try {
      const keyId = requireKeyId(key, "SymmetricKey");
      return Promise.resolve(exportKeyBytes(keyId, "raw"));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/**
 * Creates a JWK symmetric key exporter function.
 */
export function createSymmetricKeyJWKExporter<
  Key extends SymmetricKey,
>(): ExportSymmetricKeyJWKFunction<Key> {
  return (key: Key): Promise<Record<string, unknown>> => {
    try {
      const keyId = requireKeyId(key, "SymmetricKey");
      return Promise.resolve(exportKeyJWK(keyId));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/**
 * Creates a symmetric encryption function for a specific native cipher.
 */
export function createSymmetricEncrypter<Key extends TaggedSymmetricKey, Parameters>(
  tag: Key[typeof Symbol.toStringTag],
  serializeParameters: (parameters: Parameters) => Record<string, unknown>,
): SymmetricEncryptFunction<Key, Parameters> {
  return (
    key: Key,
    parameters: Parameters,
    plaintext: Readonly<Uint8Array> | string,
  ): Promise<Uint8Array> => {
    try {
      const keyId = requireTaggedSymmetricKeyId(key, tag);
      return Promise.resolve(
        requireNativeCryptoCiphersChannel().callBinary(
          "encrypt",
          { algorithm: serializeParameters(parameters), keyId },
          bytesFromSource(plaintext),
        ),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/**
 * Creates a symmetric decryption function for a specific native cipher.
 */
export function createSymmetricDecrypter<Key extends TaggedSymmetricKey, Parameters>(
  tag: Key[typeof Symbol.toStringTag],
  serializeParameters: (parameters: Parameters) => Record<string, unknown>,
): SymmetricDecryptFunction<Key, Parameters> {
  return (
    key: Key,
    parameters: Parameters,
    ciphertext: Readonly<Uint8Array>,
  ): Promise<Uint8Array> => {
    try {
      const keyId = requireTaggedSymmetricKeyId(key, tag);
      return Promise.resolve(
        requireNativeCryptoCiphersChannel().callBinary(
          "decrypt",
          { algorithm: serializeParameters(parameters), keyId },
          ciphertext,
        ),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/**
 * Creates an `AES-KW` key wrapper function accepting any extractable
 * {@link SymmetricKey}.
 */
export function createAESKWKeyWrapper<WrappingKey extends TaggedSymmetricKey>(
  wrappingTag: WrappingKey[typeof Symbol.toStringTag],
): (wrappingKey: WrappingKey, targetKey: SymmetricKey) => Promise<Uint8Array> {
  return (wrappingKey: WrappingKey, targetKey: SymmetricKey): Promise<Uint8Array> => {
    try {
      const wrappingKeyId = requireTaggedSymmetricKeyId(wrappingKey, wrappingTag);
      const targetKeyId = requireKeyId(targetKey, "SymmetricKey");
      return Promise.resolve(
        requireNativeCryptoCiphersChannel().callBinary("wrap_key", {
          format: "raw",
          keyId: targetKeyId,
          wrappingKeyId,
          wrapAlgorithm: { name: "AES-KW" },
        }),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/**
 * Creates an `AES-KW` key unwrapper function targeting a specific symmetric key
 * handle type.
 */
export function createAESKWKeyUnwrapper<
  WrappingKey extends TaggedSymmetricKey,
  TargetKey extends TaggedSymmetricKey,
>(
  wrappingTag: WrappingKey[typeof Symbol.toStringTag],
  targetTag: TargetKey[typeof Symbol.toStringTag],
  targetNativeName: string,
  targetUsages: readonly string[],
  fixedKeyLengthBits?: number,
): (
  wrappingKey: WrappingKey,
  wrappedKeyBytes: Readonly<Uint8Array>,
  options?: ImportSymmetricKeyOptions,
) => Promise<TargetKey> {
  return (
    wrappingKey: WrappingKey,
    wrappedKeyBytes: Readonly<Uint8Array>,
    options?: ImportSymmetricKeyOptions,
  ): Promise<TargetKey> => {
    try {
      const unwrappingKeyId = requireTaggedSymmetricKeyId(wrappingKey, wrappingTag);
      const isExtractable = options?.isExtractable ?? false;
      const response = requireNativeCryptoCiphersChannel().callBinaryJSON<{
        readonly key: { readonly id: number; readonly algorithm: { readonly length?: number } };
      }>(
        "unwrap_key",
        {
          format: "raw",
          unwrappingKeyId,
          unwrapAlgorithm: { name: "AES-KW" },
          unwrappedKeyAlgorithm: { name: targetNativeName },
          extractable: isExtractable,
          usages: targetUsages,
        },
        wrappedKeyBytes,
      );
      const keyLengthBits =
        fixedKeyLengthBits ??
        (typeof response.key.algorithm.length === "number"
          ? response.key.algorithm.length
          : DEFAULT_UNWRAPPED_KEY_LENGTH_BITS);
      return Promise.resolve(
        createSymmetricKeyHandle<TargetKey>(
          response.key.id,
          targetTag,
          keyLengthBits,
          isExtractable,
        ),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}
