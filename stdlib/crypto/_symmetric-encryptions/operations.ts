/**
 * `ttunlov:crypto/_symmetric-encryptions/operations`: Native symmetric encryption, decryption, and key wrapping operations for `ttunlov:crypto/symmetric-encryption`.
 *
 * @module
 * @internal
 */

import type {
  GenerateSymmetricKeyOptions,
  ImportSymmetricKeyOptions,
  SymmetricAlgorithm,
  SymmetricCipherParameters,
  SymmetricEncryptionProvider,
  SymmetricKey,
} from "ttunlov:crypto/_symmetric-encryptions/types";
import { bytesFromSource } from "ttunlov:bytes/buffer";
import { requireNativeCryptoCiphersChannel } from "ttunlov:crypto/_internal/channels";
import {
  exportKeyBytes,
  exportKeyJWK,
  registerKeyHandle,
  releaseNativeKey,
  requireKeyId,
} from "ttunlov:crypto/_internal/keys";
import { AES_ENCRYPTION_PROVIDERS } from "ttunlov:crypto/_symmetric-encryptions/aes";
import { CHACHA_ENCRYPTION_PROVIDER } from "ttunlov:crypto/_symmetric-encryptions/chacha";

const DEFAULT_UNWRAPPED_KEY_LENGTH_BITS = 256;

const SYMMETRIC_PROVIDERS = new Map<
  SymmetricAlgorithm,
  SymmetricEncryptionProvider<SymmetricAlgorithm>
>();
for (const provider of [...AES_ENCRYPTION_PROVIDERS, CHACHA_ENCRYPTION_PROVIDER]) {
  SYMMETRIC_PROVIDERS.set(provider.algorithm, provider);
}

function resolveSymmetricProvider(
  algorithm: SymmetricAlgorithm,
): SymmetricEncryptionProvider<SymmetricAlgorithm> {
  const provider = SYMMETRIC_PROVIDERS.get(algorithm);
  if (provider === undefined) {
    throw new TypeError(`Unsupported symmetric algorithm: ${algorithm}`);
  }
  return provider;
}

function createSymmetricKeyHandle(
  keyId: number,
  algorithm: SymmetricAlgorithm,
  keyLengthBits: number,
  isExtractable: boolean,
): SymmetricKey {
  let isDisposed = false;
  const handle: SymmetricKey = {
    algorithm,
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
  return handle;
}

/**
 * Generates a fresh random symmetric secret key held in native memory.
 *
 * @param algorithm Symmetric algorithm from {@link SYMMETRIC_ALGORITHMS}.
 * @param options Optional key length and extractability settings.
 * @returns A disposable {@link SymmetricKey} handle.
 * @throws `TypeError` When `algorithm` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SYMMETRIC_ALGORITHMS,
 *   generateSymmetricKey,
 * } from "ttunlov:crypto/symmetric-encryption";
 *
 * using key = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM);
 * ```
 */
export function generateSymmetricKey(
  algorithm: SymmetricAlgorithm,
  options?: GenerateSymmetricKeyOptions,
): Promise<SymmetricKey> {
  try {
    const provider = resolveSymmetricProvider(algorithm);
    const isExtractable = options?.isExtractable ?? false;
    const record = provider.generateKey(options?.keyLengthBits, isExtractable);
    return Promise.resolve(
      createSymmetricKeyHandle(record.id, algorithm, record.keyLengthBits, isExtractable),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports raw secret key bytes as a disposable {@link SymmetricKey}.
 *
 * @param algorithm Symmetric algorithm from {@link SYMMETRIC_ALGORITHMS}.
 * @param rawKey Raw key bytes (16, 24, or 32 bytes for AES, 32 bytes for `ChaCha20-Poly1305`).
 * @param options Optional extractability settings.
 * @returns A disposable {@link SymmetricKey} handle.
 * @throws `TypeError` When `algorithm` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SYMMETRIC_ALGORITHMS,
 *   importSymmetricKey,
 * } from "ttunlov:crypto/symmetric-encryption";
 *
 * using key = await importSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM, new Uint8Array(32));
 * ```
 */
export function importSymmetricKey(
  algorithm: SymmetricAlgorithm,
  rawKey: Readonly<Uint8Array>,
  options?: ImportSymmetricKeyOptions,
): Promise<SymmetricKey> {
  try {
    const provider = resolveSymmetricProvider(algorithm);
    const isExtractable = options?.isExtractable ?? false;
    const record = provider.importRawKey(rawKey, isExtractable);
    return Promise.resolve(
      createSymmetricKeyHandle(record.id, algorithm, record.keyLengthBits, isExtractable),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports a symmetric key from a JSON Web Key (JWK) object.
 *
 * @param algorithm Symmetric algorithm from {@link SYMMETRIC_ALGORITHMS}.
 * @param jwk JSON Web Key object containing `"k"`.
 * @param options Optional extractability settings.
 * @returns A disposable {@link SymmetricKey} handle.
 * @throws `TypeError` When `algorithm` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SYMMETRIC_ALGORITHMS,
 *   exportSymmetricKeyJWK,
 *   generateSymmetricKey,
 *   importSymmetricKeyJWK,
 * } from "ttunlov:crypto/symmetric-encryption";
 *
 * using original = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM, {
 *   isExtractable: true,
 * });
 * const jwk = await exportSymmetricKeyJWK(original);
 * using restored = await importSymmetricKeyJWK(SYMMETRIC_ALGORITHMS.aesGCM, jwk);
 * ```
 */
export function importSymmetricKeyJWK(
  algorithm: SymmetricAlgorithm,
  jwk: Readonly<Record<string, unknown>>,
  options?: ImportSymmetricKeyOptions,
): Promise<SymmetricKey> {
  try {
    const provider = resolveSymmetricProvider(algorithm);
    const isExtractable = options?.isExtractable ?? false;
    const record = provider.importJWKKey(jwk, isExtractable);
    return Promise.resolve(
      createSymmetricKeyHandle(record.id, algorithm, record.keyLengthBits, isExtractable),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an extractable {@link SymmetricKey} as raw bytes.
 *
 * @param key Extractable symmetric key handle.
 * @returns Raw key bytes.
 * @throws `DOMException` When `key` is not extractable.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SYMMETRIC_ALGORITHMS,
 *   exportSymmetricKey,
 *   generateSymmetricKey,
 * } from "ttunlov:crypto/symmetric-encryption";
 *
 * using key = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM, { isExtractable: true });
 * const raw = await exportSymmetricKey(key);
 * ```
 */
export function exportSymmetricKey(key: SymmetricKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "SymmetricKey");
    return Promise.resolve(exportKeyBytes(keyId, "raw"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an extractable {@link SymmetricKey} as a JSON Web Key (JWK) object.
 *
 * @param key Extractable symmetric key handle.
 * @returns JWK representation of `key`.
 * @throws `DOMException` When `key` is not extractable.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SYMMETRIC_ALGORITHMS,
 *   exportSymmetricKeyJWK,
 *   generateSymmetricKey,
 * } from "ttunlov:crypto/symmetric-encryption";
 *
 * using key = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM, { isExtractable: true });
 * const jwk = await exportSymmetricKeyJWK(key);
 * ```
 */
export function exportSymmetricKeyJWK(key: SymmetricKey): Promise<Record<string, unknown>> {
  try {
    const keyId = requireKeyId(key, "SymmetricKey");
    return Promise.resolve(exportKeyJWK(keyId));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Encrypts plaintext bytes or UTF-8 text using `key` and `parameters`.
 *
 * @param key Symmetric encryption key handle.
 * @param parameters Cipher-specific nonce, counter, or AAD parameters.
 * @param plaintext Plaintext bytes or UTF-8 string.
 * @returns Ciphertext bytes (including authentication tag for AEAD ciphers).
 * @throws `TypeError` When `key` is disposed or `parameters` are invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SYMMETRIC_ALGORITHMS,
 *   encrypt,
 *   generateSymmetricKey,
 * } from "ttunlov:crypto/symmetric-encryption";
 *
 * using key = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM);
 * const ciphertext = await encrypt(key, { initializationVector: new Uint8Array(12) }, "secret");
 * ```
 */
export function encrypt(
  key: SymmetricKey,
  parameters: SymmetricCipherParameters,
  plaintext: Readonly<Uint8Array> | string,
): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "SymmetricKey");
    return Promise.resolve(
      resolveSymmetricProvider(key.algorithm).encrypt(
        keyId,
        parameters,
        bytesFromSource(plaintext),
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Decrypts ciphertext bytes using `key` and `parameters`.
 *
 * @param key Symmetric decryption key handle.
 * @param parameters Cipher-specific nonce, counter, or AAD parameters.
 * @param ciphertext Ciphertext bytes (including authentication tag for AEAD ciphers).
 * @returns Decrypted plaintext bytes.
 * @throws `DOMException` When authentication or padding verification fails.
 * @throws `TypeError` When `key` is disposed or `parameters` are invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SYMMETRIC_ALGORITHMS,
 *   decrypt,
 *   encrypt,
 *   generateSymmetricKey,
 * } from "ttunlov:crypto/symmetric-encryption";
 *
 * using key = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM);
 * const iv = new Uint8Array(12);
 * const ciphertext = await encrypt(key, { initializationVector: iv }, "secret");
 * const plaintext = await decrypt(key, { initializationVector: iv }, ciphertext);
 * ```
 */
export function decrypt(
  key: SymmetricKey,
  parameters: SymmetricCipherParameters,
  ciphertext: Readonly<Uint8Array>,
): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "SymmetricKey");
    return Promise.resolve(
      resolveSymmetricProvider(key.algorithm).decrypt(keyId, parameters, ciphertext),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Wraps an extractable {@link SymmetricKey} using an `AES-KW` key-encryption key.
 *
 * @param wrappingKey `AES-KW` key-encryption key handle.
 * @param targetKey Extractable symmetric key to wrap.
 * @returns Wrapped key ciphertext bytes.
 * @throws `DOMException` When `targetKey` is not extractable or wrapping fails.
 * @throws `TypeError` When `wrappingKey` is not an `AES-KW` key or either key is disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SYMMETRIC_ALGORITHMS,
 *   generateSymmetricKey,
 *   wrapKey,
 * } from "ttunlov:crypto/symmetric-encryption";
 *
 * using kek = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesKW);
 * using dek = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM, { isExtractable: true });
 * const wrapped = await wrapKey(kek, dek);
 * ```
 */
export function wrapKey(wrappingKey: SymmetricKey, targetKey: SymmetricKey): Promise<Uint8Array> {
  try {
    const wrappingProvider = resolveSymmetricProvider(wrappingKey.algorithm);
    if (!wrappingProvider.supportsKeyWrap) {
      throw new TypeError("Wrapping key must use AES-KW");
    }
    const wrappingKeyId = requireKeyId(wrappingKey, "SymmetricKey");
    const targetKeyId = requireKeyId(targetKey, "SymmetricKey");
    return Promise.resolve(
      requireNativeCryptoCiphersChannel().callBinary("wrap_key", {
        format: "raw",
        keyId: targetKeyId,
        wrappingKeyId,
        wrapAlgorithm: { name: wrappingProvider.nativeAlgorithmName },
      }),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Unwraps a wrapped symmetric key using an `AES-KW` key-encryption key.
 *
 * @param unwrappingKey `AES-KW` key-encryption key handle.
 * @param wrappedKeyBytes Wrapped key ciphertext produced by {@link wrapKey}.
 * @param targetAlgorithm Target symmetric algorithm for the unwrapped key.
 * @param options Optional extractability settings for the unwrapped key.
 * @returns A disposable {@link SymmetricKey} handle for the unwrapped key.
 * @throws `DOMException` When the key-wrap integrity check fails.
 * @throws `TypeError` When `unwrappingKey` is not an `AES-KW` key or is disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SYMMETRIC_ALGORITHMS,
 *   generateSymmetricKey,
 *   unwrapKey,
 *   wrapKey,
 * } from "ttunlov:crypto/symmetric-encryption";
 *
 * using kek = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesKW);
 * using dek = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM, { isExtractable: true });
 * const wrapped = await wrapKey(kek, dek);
 * using unwrapped = await unwrapKey(kek, wrapped, SYMMETRIC_ALGORITHMS.aesGCM);
 * ```
 */
export function unwrapKey(
  unwrappingKey: SymmetricKey,
  wrappedKeyBytes: Readonly<Uint8Array>,
  targetAlgorithm: SymmetricAlgorithm,
  options?: ImportSymmetricKeyOptions,
): Promise<SymmetricKey> {
  try {
    const unwrappingProvider = resolveSymmetricProvider(unwrappingKey.algorithm);
    if (!unwrappingProvider.supportsKeyWrap) {
      throw new TypeError("Unwrapping key must use AES-KW");
    }
    const targetProvider = resolveSymmetricProvider(targetAlgorithm);
    const unwrappingKeyId = requireKeyId(unwrappingKey, "SymmetricKey");
    const isExtractable = options?.isExtractable ?? false;

    const response = requireNativeCryptoCiphersChannel().callBinaryJSON<{
      readonly key: { readonly id: number; readonly algorithm: { readonly length?: number } };
    }>(
      "unwrap_key",
      {
        format: "raw",
        unwrappingKeyId,
        unwrapAlgorithm: { name: unwrappingProvider.nativeAlgorithmName },
        unwrappedKeyAlgorithm: { name: targetProvider.nativeAlgorithmName },
        extractable: isExtractable,
        usages: targetProvider.allowedUsages,
      },
      wrappedKeyBytes,
    );
    const keyLengthBits =
      typeof response.key.algorithm.length === "number"
        ? response.key.algorithm.length
        : DEFAULT_UNWRAPPED_KEY_LENGTH_BITS;
    return Promise.resolve(
      createSymmetricKeyHandle(response.key.id, targetAlgorithm, keyLengthBits, isExtractable),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
