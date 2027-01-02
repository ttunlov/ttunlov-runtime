/**
 * `ttunlov:crypto/_asymmetric-encryptions/operations`: Native RSA-OAEP key management and encryption operations for `ttunlov:crypto/asymmetric-encryption`.
 *
 * @module
 * @internal
 */

import type {
  AsymmetricEncryptionAlgorithm,
  AsymmetricEncryptionKeyPair,
  AsymmetricEncryptionPrivateKey,
  AsymmetricEncryptionProvider,
  AsymmetricEncryptionPublicKey,
  GenerateRSAOAEPKeyPairOptions,
  ImportAsymmetricPrivateKeyOptions,
  ImportAsymmetricPublicKeyOptions,
  RSAOAEPParameters,
} from "ttunlov:crypto/_asymmetric-encryptions/types";
import type { CryptographicDigestAlgorithm } from "ttunlov:crypto/digest";
import { bytesFromSource } from "ttunlov:bytes/buffer";
import { RSA_ASYMMETRIC_ENCRYPTION_PROVIDER } from "ttunlov:crypto/_asymmetric-encryptions/rsa";
import {
  createDisposableKeyPair,
  exportKeyBytes,
  exportKeyJWK,
  registerKeyHandle,
  releaseNativeKey,
  requireKeyId,
} from "ttunlov:crypto/_internal/keys";
import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";

const ASYMMETRIC_PROVIDERS = new Map<
  AsymmetricEncryptionAlgorithm,
  AsymmetricEncryptionProvider<AsymmetricEncryptionAlgorithm>
>();
for (const provider of [RSA_ASYMMETRIC_ENCRYPTION_PROVIDER]) {
  ASYMMETRIC_PROVIDERS.set(provider.algorithm, provider);
}

function resolveAsymmetricProvider(
  algorithm: AsymmetricEncryptionAlgorithm,
): AsymmetricEncryptionProvider<AsymmetricEncryptionAlgorithm> {
  const provider = ASYMMETRIC_PROVIDERS.get(algorithm);
  if (provider === undefined) {
    throw new TypeError(`Unsupported asymmetric encryption algorithm: ${algorithm}`);
  }
  return provider;
}

function createPublicKeyHandle(
  keyId: number,
  algorithm: AsymmetricEncryptionAlgorithm,
  hash: CryptographicDigestAlgorithm,
  modulusLengthBits: number,
): AsymmetricEncryptionPublicKey {
  let isDisposed = false;
  const handle: AsymmetricEncryptionPublicKey = {
    algorithm,
    hash,
    modulusLengthBits,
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

function createPrivateKeyHandle(
  keyId: number,
  algorithm: AsymmetricEncryptionAlgorithm,
  hash: CryptographicDigestAlgorithm,
  modulusLengthBits: number,
  isExtractable: boolean,
): AsymmetricEncryptionPrivateKey {
  let isDisposed = false;
  const handle: AsymmetricEncryptionPrivateKey = {
    algorithm,
    hash,
    modulusLengthBits,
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
 * Generates an `RSA-OAEP` public/private key pair held in native memory.
 *
 * @param algorithm Asymmetric encryption algorithm from {@link ASYMMETRIC_ENCRYPTION_ALGORITHMS}.
 * @param options Optional hash, modulus length, and extractability settings.
 * @returns A disposable {@link AsymmetricEncryptionKeyPair}.
 * @throws `TypeError` When `algorithm` or `hash` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   generateKeyPair,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP);
 * ```
 */
export function generateKeyPair(
  algorithm: AsymmetricEncryptionAlgorithm,
  options?: GenerateRSAOAEPKeyPairOptions,
): Promise<AsymmetricEncryptionKeyPair> {
  try {
    const provider = resolveAsymmetricProvider(algorithm);
    const hash = options?.hash ?? DIGEST_ALGORITHMS.sha256;
    const isExtractable = options?.isExtractable ?? false;
    const pair = provider.generateKeyPair(hash, options?.modulusLengthBits, isExtractable);
    return Promise.resolve(
      createDisposableKeyPair(
        createPrivateKeyHandle(
          pair.privateKey.id,
          algorithm,
          hash,
          pair.privateKey.modulusLengthBits,
          isExtractable,
        ),
        createPublicKeyHandle(pair.publicKey.id, algorithm, hash, pair.publicKey.modulusLengthBits),
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports an `RSA-OAEP` public key from SubjectPublicKeyInfo (SPKI) DER bytes.
 *
 * @param algorithm Asymmetric encryption algorithm from {@link ASYMMETRIC_ENCRYPTION_ALGORITHMS}.
 * @param spkiDER SPKI DER-encoded public key bytes.
 * @param options Optional OAEP hash setting (defaults to `"sha-256"`).
 * @returns A disposable {@link AsymmetricEncryptionPublicKey}.
 * @throws `TypeError` When `algorithm` or `hash` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   exportPublicKeySPKI,
 *   generateKeyPair,
 *   importPublicKeySPKI,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP);
 * const spki = await exportPublicKeySPKI(pair.publicKey);
 * using restored = await importPublicKeySPKI(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP, spki);
 * ```
 */
export function importPublicKeySPKI(
  algorithm: AsymmetricEncryptionAlgorithm,
  spkiDER: Readonly<Uint8Array>,
  options?: ImportAsymmetricPublicKeyOptions,
): Promise<AsymmetricEncryptionPublicKey> {
  try {
    const provider = resolveAsymmetricProvider(algorithm);
    const hash = options?.hash ?? DIGEST_ALGORITHMS.sha256;
    const imported = provider.importPublicKeySPKI(spkiDER, hash);
    return Promise.resolve(
      createPublicKeyHandle(imported.id, algorithm, hash, imported.modulusLengthBits),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports an `RSA-OAEP` public key from a JSON Web Key (JWK) object.
 *
 * @param algorithm Asymmetric encryption algorithm from {@link ASYMMETRIC_ENCRYPTION_ALGORITHMS}.
 * @param jwk Public RSA JWK object containing `"n"` and `"e"`.
 * @param options Optional OAEP hash setting (defaults to `"sha-256"`).
 * @returns A disposable {@link AsymmetricEncryptionPublicKey}.
 * @throws `TypeError` When `algorithm` or `hash` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   exportPublicKeyJWK,
 *   generateKeyPair,
 *   importPublicKeyJWK,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP);
 * const jwk = await exportPublicKeyJWK(pair.publicKey);
 * using restored = await importPublicKeyJWK(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP, jwk);
 * ```
 */
export function importPublicKeyJWK(
  algorithm: AsymmetricEncryptionAlgorithm,
  jwk: Readonly<Record<string, unknown>>,
  options?: ImportAsymmetricPublicKeyOptions,
): Promise<AsymmetricEncryptionPublicKey> {
  try {
    const provider = resolveAsymmetricProvider(algorithm);
    const hash = options?.hash ?? DIGEST_ALGORITHMS.sha256;
    const imported = provider.importPublicKeyJWK(jwk, hash);
    return Promise.resolve(
      createPublicKeyHandle(imported.id, algorithm, hash, imported.modulusLengthBits),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports an `RSA-OAEP` private key from DER-encoded private key bytes.
 *
 * @param algorithm Asymmetric encryption algorithm from {@link ASYMMETRIC_ENCRYPTION_ALGORITHMS}.
 * @param pkcs8DER DER-encoded private key bytes.
 * @param options Optional OAEP hash and extractability settings.
 * @returns A disposable {@link AsymmetricEncryptionPrivateKey}.
 * @throws `TypeError` When `algorithm` or `hash` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   exportPrivateKeyPKCS8,
 *   generateKeyPair,
 *   importPrivateKeyPKCS8,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP, {
 *   isExtractable: true,
 * });
 * const pkcs8 = await exportPrivateKeyPKCS8(pair.privateKey);
 * using restored = await importPrivateKeyPKCS8(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP, pkcs8);
 * ```
 */
export function importPrivateKeyPKCS8(
  algorithm: AsymmetricEncryptionAlgorithm,
  pkcs8DER: Readonly<Uint8Array>,
  options?: ImportAsymmetricPrivateKeyOptions,
): Promise<AsymmetricEncryptionPrivateKey> {
  try {
    const provider = resolveAsymmetricProvider(algorithm);
    const hash = options?.hash ?? DIGEST_ALGORITHMS.sha256;
    const isExtractable = options?.isExtractable ?? false;
    const imported = provider.importPrivateKeyPKCS8(pkcs8DER, hash, isExtractable);
    return Promise.resolve(
      createPrivateKeyHandle(
        imported.id,
        algorithm,
        hash,
        imported.modulusLengthBits,
        isExtractable,
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports an `RSA-OAEP` private key from a JSON Web Key (JWK) object.
 *
 * @param algorithm Asymmetric encryption algorithm from {@link ASYMMETRIC_ENCRYPTION_ALGORITHMS}.
 * @param jwk Private RSA JWK object containing `"n"`, `"e"`, `"d"`, `"p"`, and `"q"`.
 * @param options Optional OAEP hash and extractability settings.
 * @returns A disposable {@link AsymmetricEncryptionPrivateKey}.
 * @throws `TypeError` When `algorithm` or `hash` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   exportPrivateKeyJWK,
 *   generateKeyPair,
 *   importPrivateKeyJWK,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP, {
 *   isExtractable: true,
 * });
 * const jwk = await exportPrivateKeyJWK(pair.privateKey);
 * using restored = await importPrivateKeyJWK(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP, jwk);
 * ```
 */
export function importPrivateKeyJWK(
  algorithm: AsymmetricEncryptionAlgorithm,
  jwk: Readonly<Record<string, unknown>>,
  options?: ImportAsymmetricPrivateKeyOptions,
): Promise<AsymmetricEncryptionPrivateKey> {
  try {
    const provider = resolveAsymmetricProvider(algorithm);
    const hash = options?.hash ?? DIGEST_ALGORITHMS.sha256;
    const isExtractable = options?.isExtractable ?? false;
    const imported = provider.importPrivateKeyJWK(jwk, hash, isExtractable);
    return Promise.resolve(
      createPrivateKeyHandle(
        imported.id,
        algorithm,
        hash,
        imported.modulusLengthBits,
        isExtractable,
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an asymmetric encryption public key as SPKI DER bytes.
 *
 * @param key Public key handle.
 * @returns SPKI DER-encoded bytes.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   exportPublicKeySPKI,
 *   generateKeyPair,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP);
 * const spki = await exportPublicKeySPKI(pair.publicKey);
 * ```
 */
export function exportPublicKeySPKI(key: AsymmetricEncryptionPublicKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "AsymmetricEncryptionPublicKey");
    return Promise.resolve(exportKeyBytes(keyId, "spki"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an asymmetric encryption public key as a JSON Web Key (JWK) object.
 *
 * @param key Public key handle.
 * @returns Public RSA JWK object.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   exportPublicKeyJWK,
 *   generateKeyPair,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP);
 * const jwk = await exportPublicKeyJWK(pair.publicKey);
 * ```
 */
export function exportPublicKeyJWK(
  key: AsymmetricEncryptionPublicKey,
): Promise<Record<string, unknown>> {
  try {
    const keyId = requireKeyId(key, "AsymmetricEncryptionPublicKey");
    return Promise.resolve(exportKeyJWK(keyId));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an extractable asymmetric decryption private key as DER-encoded private key bytes.
 *
 * @param key Extractable private key handle.
 * @returns DER-encoded private key bytes.
 * @throws `DOMException` When `key` is not extractable.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   exportPrivateKeyPKCS8,
 *   generateKeyPair,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP, {
 *   isExtractable: true,
 * });
 * const pkcs8 = await exportPrivateKeyPKCS8(pair.privateKey);
 * ```
 */
export function exportPrivateKeyPKCS8(key: AsymmetricEncryptionPrivateKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "AsymmetricEncryptionPrivateKey");
    return Promise.resolve(exportKeyBytes(keyId, "pkcs8"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an extractable asymmetric decryption private key as a JSON Web Key
 * (JWK) object.
 *
 * @param key Extractable private key handle.
 * @returns Private RSA JWK object.
 * @throws `DOMException` When `key` is not extractable.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   exportPrivateKeyJWK,
 *   generateKeyPair,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP, {
 *   isExtractable: true,
 * });
 * const jwk = await exportPrivateKeyJWK(pair.privateKey);
 * ```
 */
export function exportPrivateKeyJWK(
  key: AsymmetricEncryptionPrivateKey,
): Promise<Record<string, unknown>> {
  try {
    const keyId = requireKeyId(key, "AsymmetricEncryptionPrivateKey");
    return Promise.resolve(exportKeyJWK(keyId));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Encrypts plaintext bytes or UTF-8 text using an `RSA-OAEP` public key.
 *
 * @param publicKey Recipient public key handle.
 * @param plaintext Plaintext bytes or UTF-8 string.
 * @param options Optional OAEP label parameters.
 * @returns Encrypted ciphertext bytes.
 * @throws `DOMException` When encryption fails or plaintext exceeds modulus capacity.
 * @throws `TypeError` When `publicKey` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   encrypt,
 *   generateKeyPair,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP);
 * const ciphertext = await encrypt(pair.publicKey, "hello");
 * ```
 */
export function encrypt(
  publicKey: AsymmetricEncryptionPublicKey,
  plaintext: Readonly<Uint8Array> | string,
  options?: RSAOAEPParameters,
): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(publicKey, "AsymmetricEncryptionPublicKey");
    const labelBytes = options?.label === undefined ? undefined : bytesFromSource(options.label);
    return Promise.resolve(
      resolveAsymmetricProvider(publicKey.algorithm).encrypt(
        keyId,
        bytesFromSource(plaintext),
        labelBytes,
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Decrypts ciphertext bytes using an `RSA-OAEP` private key.
 *
 * @param privateKey Recipient private key handle.
 * @param ciphertext Ciphertext produced by {@link encrypt}.
 * @param options Optional OAEP label parameters (must match encryption label).
 * @returns Decrypted plaintext bytes.
 * @throws `DOMException` When decryption or OAEP padding verification fails.
 * @throws `TypeError` When `privateKey` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   ASYMMETRIC_ENCRYPTION_ALGORITHMS,
 *   decrypt,
 *   encrypt,
 *   generateKeyPair,
 * } from "ttunlov:crypto/asymmetric-encryption";
 *
 * using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP);
 * const ciphertext = await encrypt(pair.publicKey, "hello");
 * const plaintext = await decrypt(pair.privateKey, ciphertext);
 * ```
 */
export function decrypt(
  privateKey: AsymmetricEncryptionPrivateKey,
  ciphertext: Readonly<Uint8Array>,
  options?: RSAOAEPParameters,
): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(privateKey, "AsymmetricEncryptionPrivateKey");
    const labelBytes = options?.label === undefined ? undefined : bytesFromSource(options.label);
    return Promise.resolve(
      resolveAsymmetricProvider(privateKey.algorithm).decrypt(keyId, ciphertext, labelBytes),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
