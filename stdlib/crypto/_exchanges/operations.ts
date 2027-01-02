/**
 * `ttunlov:crypto/_exchanges/operations`: Native Diffie-Hellman key agreement and key management operations for `ttunlov:crypto/exchange`.
 *
 * @module
 * @internal
 */

import type {
  DeriveSharedSecretOptions,
  ExchangeAlgorithm,
  ExchangeKeyOptions,
  ExchangeKeyPair,
  ExchangePrivateKey,
  ExchangeProvider,
  ExchangePublicKey,
} from "ttunlov:crypto/_exchanges/types";
import { ECDH_EXCHANGE_PROVIDERS } from "ttunlov:crypto/_exchanges/ecdh";
import { X25519_EXCHANGE_PROVIDER } from "ttunlov:crypto/_exchanges/x25519";
import {
  createDisposableKeyPair,
  exportKeyBytes,
  exportKeyJWK,
  registerKeyHandle,
  releaseNativeKey,
  requireKeyId,
} from "ttunlov:crypto/_internal/keys";

const EXCHANGE_PROVIDERS = new Map<ExchangeAlgorithm, ExchangeProvider<ExchangeAlgorithm>>();
for (const provider of [X25519_EXCHANGE_PROVIDER, ...ECDH_EXCHANGE_PROVIDERS]) {
  EXCHANGE_PROVIDERS.set(provider.algorithm, provider);
}

function resolveExchangeProvider(
  algorithm: ExchangeAlgorithm,
): ExchangeProvider<ExchangeAlgorithm> {
  const provider = EXCHANGE_PROVIDERS.get(algorithm);
  if (provider === undefined) {
    throw new TypeError(`Unsupported exchange algorithm: ${algorithm}`);
  }
  return provider;
}

function createPrivateKeyHandle(
  keyId: number,
  algorithm: ExchangeAlgorithm,
  isExtractable: boolean,
): ExchangePrivateKey {
  let isDisposed = false;
  const handle: ExchangePrivateKey = {
    algorithm,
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

function createPublicKeyHandle(keyId: number, algorithm: ExchangeAlgorithm): ExchangePublicKey {
  let isDisposed = false;
  const handle: ExchangePublicKey = {
    algorithm,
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
 * Generates a Diffie-Hellman key agreement pair held in native memory.
 *
 * @param algorithm Key agreement algorithm from {@link EXCHANGE_ALGORITHMS}.
 * @param options Optional extractability settings.
 * @returns A disposable {@link ExchangeKeyPair}.
 * @throws `TypeError` When `algorithm` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import { EXCHANGE_ALGORITHMS, generateKeyPair } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * ```
 */
export function generateKeyPair(
  algorithm: ExchangeAlgorithm,
  options?: ExchangeKeyOptions,
): Promise<ExchangeKeyPair> {
  try {
    const provider = resolveExchangeProvider(algorithm);
    const isExtractable = options?.isExtractable ?? false;
    const pair = provider.generateKeyPair(isExtractable);
    return Promise.resolve(
      createDisposableKeyPair(
        createPrivateKeyHandle(pair.privateKeyId, algorithm, isExtractable),
        createPublicKeyHandle(pair.publicKeyId, algorithm),
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports a key agreement private key from DER-encoded private key bytes.
 *
 * @param algorithm Key agreement algorithm from {@link EXCHANGE_ALGORITHMS}.
 * @param pkcs8DER DER-encoded private key bytes.
 * @param options Optional extractability settings.
 * @returns A disposable {@link ExchangePrivateKey}.
 * @throws `TypeError` When `algorithm` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   EXCHANGE_ALGORITHMS,
 *   exportPrivateKeyPKCS8,
 *   generateKeyPair,
 *   importPrivateKeyPKCS8,
 * } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519, { isExtractable: true });
 * const pkcs8 = await exportPrivateKeyPKCS8(pair.privateKey);
 * using restored = await importPrivateKeyPKCS8(EXCHANGE_ALGORITHMS.x25519, pkcs8);
 * ```
 */
export function importPrivateKeyPKCS8(
  algorithm: ExchangeAlgorithm,
  pkcs8DER: Readonly<Uint8Array>,
  options?: ExchangeKeyOptions,
): Promise<ExchangePrivateKey> {
  try {
    const provider = resolveExchangeProvider(algorithm);
    const isExtractable = options?.isExtractable ?? false;
    const keyId = provider.importPrivateKeyPKCS8(pkcs8DER, isExtractable);
    return Promise.resolve(createPrivateKeyHandle(keyId, algorithm, isExtractable));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports a key agreement private key from a JSON Web Key (JWK) object.
 *
 * @param algorithm Key agreement algorithm from {@link EXCHANGE_ALGORITHMS}.
 * @param jwk Private OKP or EC JWK object.
 * @param options Optional extractability settings.
 * @returns A disposable {@link ExchangePrivateKey}.
 * @throws `TypeError` When `algorithm` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   EXCHANGE_ALGORITHMS,
 *   exportPrivateKeyJWK,
 *   generateKeyPair,
 *   importPrivateKeyJWK,
 * } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519, { isExtractable: true });
 * const jwk = await exportPrivateKeyJWK(pair.privateKey);
 * using restored = await importPrivateKeyJWK(EXCHANGE_ALGORITHMS.x25519, jwk);
 * ```
 */
export function importPrivateKeyJWK(
  algorithm: ExchangeAlgorithm,
  jwk: Readonly<Record<string, unknown>>,
  options?: ExchangeKeyOptions,
): Promise<ExchangePrivateKey> {
  try {
    const provider = resolveExchangeProvider(algorithm);
    const isExtractable = options?.isExtractable ?? false;
    const keyId = provider.importPrivateKeyJWK(jwk, isExtractable);
    return Promise.resolve(createPrivateKeyHandle(keyId, algorithm, isExtractable));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports a peer key agreement public key from SPKI DER bytes.
 *
 * @param algorithm Key agreement algorithm from {@link EXCHANGE_ALGORITHMS}.
 * @param spkiDER SPKI DER-encoded public key bytes.
 * @returns A disposable {@link ExchangePublicKey}.
 * @throws `TypeError` When `algorithm` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   EXCHANGE_ALGORITHMS,
 *   exportPublicKeySPKI,
 *   generateKeyPair,
 *   importPublicKeySPKI,
 * } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * const spki = await exportPublicKeySPKI(pair.publicKey);
 * using restored = await importPublicKeySPKI(EXCHANGE_ALGORITHMS.x25519, spki);
 * ```
 */
export function importPublicKeySPKI(
  algorithm: ExchangeAlgorithm,
  spkiDER: Readonly<Uint8Array>,
): Promise<ExchangePublicKey> {
  try {
    const keyId = resolveExchangeProvider(algorithm).importPublicKeySPKI(spkiDER);
    return Promise.resolve(createPublicKeyHandle(keyId, algorithm));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports a peer key agreement public key from raw bytes (32-byte `X25519` or
 * uncompressed `ECDH` elliptic-curve point).
 *
 * @param algorithm Key agreement algorithm from {@link EXCHANGE_ALGORITHMS}.
 * @param rawPublicKey Raw public key bytes.
 * @returns A disposable {@link ExchangePublicKey}.
 * @throws `TypeError` When `algorithm` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   EXCHANGE_ALGORITHMS,
 *   exportPublicKeyRaw,
 *   generateKeyPair,
 *   importPublicKeyRaw,
 * } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * const raw = await exportPublicKeyRaw(pair.publicKey);
 * using restored = await importPublicKeyRaw(EXCHANGE_ALGORITHMS.x25519, raw);
 * ```
 */
export function importPublicKeyRaw(
  algorithm: ExchangeAlgorithm,
  rawPublicKey: Readonly<Uint8Array>,
): Promise<ExchangePublicKey> {
  try {
    const keyId = resolveExchangeProvider(algorithm).importPublicKeyRaw(rawPublicKey);
    return Promise.resolve(createPublicKeyHandle(keyId, algorithm));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports a peer key agreement public key from a JSON Web Key (JWK) object.
 *
 * @param algorithm Key agreement algorithm from {@link EXCHANGE_ALGORITHMS}.
 * @param jwk Public OKP or EC JWK object.
 * @returns A disposable {@link ExchangePublicKey}.
 * @throws `TypeError` When `algorithm` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   EXCHANGE_ALGORITHMS,
 *   exportPublicKeyJWK,
 *   generateKeyPair,
 *   importPublicKeyJWK,
 * } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * const jwk = await exportPublicKeyJWK(pair.publicKey);
 * using restored = await importPublicKeyJWK(EXCHANGE_ALGORITHMS.x25519, jwk);
 * ```
 */
export function importPublicKeyJWK(
  algorithm: ExchangeAlgorithm,
  jwk: Readonly<Record<string, unknown>>,
): Promise<ExchangePublicKey> {
  try {
    const keyId = resolveExchangeProvider(algorithm).importPublicKeyJWK(jwk);
    return Promise.resolve(createPublicKeyHandle(keyId, algorithm));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an extractable {@link ExchangePrivateKey} as DER-encoded private key bytes.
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
 *   EXCHANGE_ALGORITHMS,
 *   exportPrivateKeyPKCS8,
 *   generateKeyPair,
 * } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519, { isExtractable: true });
 * const pkcs8 = await exportPrivateKeyPKCS8(pair.privateKey);
 * ```
 */
export function exportPrivateKeyPKCS8(key: ExchangePrivateKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "ExchangePrivateKey");
    return Promise.resolve(exportKeyBytes(keyId, "pkcs8"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an extractable {@link ExchangePrivateKey} as a JSON Web Key (JWK)
 * object.
 *
 * @param key Extractable private key handle.
 * @returns Private JWK object.
 * @throws `DOMException` When `key` is not extractable.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   EXCHANGE_ALGORITHMS,
 *   exportPrivateKeyJWK,
 *   generateKeyPair,
 * } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519, { isExtractable: true });
 * const jwk = await exportPrivateKeyJWK(pair.privateKey);
 * ```
 */
export function exportPrivateKeyJWK(key: ExchangePrivateKey): Promise<Record<string, unknown>> {
  try {
    const keyId = requireKeyId(key, "ExchangePrivateKey");
    return Promise.resolve(exportKeyJWK(keyId));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an {@link ExchangePublicKey} as SubjectPublicKeyInfo (SPKI) DER
 * bytes.
 *
 * @param key Public key handle.
 * @returns SPKI DER-encoded bytes.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   EXCHANGE_ALGORITHMS,
 *   exportPublicKeySPKI,
 *   generateKeyPair,
 * } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * const spki = await exportPublicKeySPKI(pair.publicKey);
 * ```
 */
export function exportPublicKeySPKI(key: ExchangePublicKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "ExchangePublicKey");
    return Promise.resolve(exportKeyBytes(keyId, "spki"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an {@link ExchangePublicKey} as raw bytes.
 *
 * @param key Public key handle.
 * @returns Raw public key bytes.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   EXCHANGE_ALGORITHMS,
 *   exportPublicKeyRaw,
 *   generateKeyPair,
 * } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * const raw = await exportPublicKeyRaw(pair.publicKey);
 * ```
 */
export function exportPublicKeyRaw(key: ExchangePublicKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "ExchangePublicKey");
    return Promise.resolve(exportKeyBytes(keyId, "raw"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an {@link ExchangePublicKey} as a JSON Web Key (JWK) object.
 *
 * @param key Public key handle.
 * @returns Public JWK object.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   EXCHANGE_ALGORITHMS,
 *   exportPublicKeyJWK,
 *   generateKeyPair,
 * } from "ttunlov:crypto/exchange";
 *
 * using pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * const jwk = await exportPublicKeyJWK(pair.publicKey);
 * ```
 */
export function exportPublicKeyJWK(key: ExchangePublicKey): Promise<Record<string, unknown>> {
  try {
    const keyId = requireKeyId(key, "ExchangePublicKey");
    return Promise.resolve(exportKeyJWK(keyId));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Performs Diffie-Hellman key agreement between a local private key and a
 * peer's public key, returning the raw shared secret bytes.
 *
 * @param privateKey Local private key handle.
 * @param peerPublicKey Peer public key handle using the same algorithm.
 * @param options Optional output byte length truncation.
 * @returns Raw shared secret bytes.
 * @throws `RangeError` When `outputByteLength` is not a positive integer.
 * @throws `TypeError` When key algorithms mismatch or either key is disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   EXCHANGE_ALGORITHMS,
 *   deriveSharedSecret,
 *   generateKeyPair,
 * } from "ttunlov:crypto/exchange";
 *
 * using alice = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * using bob = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
 * const secret = await deriveSharedSecret(alice.privateKey, bob.publicKey);
 * ```
 */
export function deriveSharedSecret(
  privateKey: ExchangePrivateKey,
  peerPublicKey: ExchangePublicKey,
  options?: DeriveSharedSecretOptions,
): Promise<Uint8Array> {
  try {
    if (privateKey.algorithm !== peerPublicKey.algorithm) {
      throw new TypeError(
        `Exchange algorithm mismatch: "${privateKey.algorithm}" vs "${peerPublicKey.algorithm}"`,
      );
    }
    if (
      options?.outputByteLength !== undefined &&
      (!Number.isInteger(options.outputByteLength) || options.outputByteLength < 1)
    ) {
      throw new RangeError("Expected positive integer outputByteLength");
    }
    const privateKeyId = requireKeyId(privateKey, "ExchangePrivateKey");
    const peerPublicKeyId = requireKeyId(peerPublicKey, "ExchangePublicKey");
    return Promise.resolve(
      resolveExchangeProvider(privateKey.algorithm).deriveSharedSecret(
        privateKeyId,
        peerPublicKeyId,
        options?.outputByteLength,
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
