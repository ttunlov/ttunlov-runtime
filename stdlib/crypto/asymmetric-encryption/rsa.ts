/**
 * Public-key encryption and decryption using `RSA-OAEP`.
 *
 * @module ttunlov:crypto/asymmetric-encryption/rsa
 */

import type { DigestFunction, SyncDigestFunction } from "ttunlov:crypto/digest/types";
import type { Disposable } from "ttunlov:shared/types";
import { bytesFromSource } from "ttunlov:bytes/buffer";
import {
  requireNativeCryptoCiphersChannel,
  resolveNativeHashName,
} from "ttunlov:crypto/_internal/channels";
import {
  createDisposableKeyPair,
  exportKeyBytes,
  exportKeyJWK,
  importKeyBytes,
  importKeyJWK,
  registerKeyHandle,
  releaseNativeKey,
  requireKeyId,
} from "ttunlov:crypto/_internal/keys";
import { sha256 } from "ttunlov:crypto/digest/sha";
import { encodeBytes } from "ttunlov:encoding/hex";

const DEFAULT_RSA_MODULUS_LENGTH_BITS = 2048;

/** Disposable handle for a native `RSA-OAEP` public key. */
export interface RSAOAEPPublicKey extends Disposable {
  readonly [Symbol.toStringTag]: "RSAOAEPPublicKey";
  /** Hash digest function bound to this OAEP key. */
  readonly hash: DigestFunction | SyncDigestFunction;
  /** RSA modulus length in bits. */
  readonly modulusLengthBits: number;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/** Disposable handle for a native `RSA-OAEP` private key. */
export interface RSAOAEPPrivateKey extends Disposable {
  readonly [Symbol.toStringTag]: "RSAOAEPPrivateKey";
  /** Hash digest function bound to this OAEP key. */
  readonly hash: DigestFunction | SyncDigestFunction;
  /** RSA modulus length in bits. */
  readonly modulusLengthBits: number;
  /** Whether the private key material may be exported. */
  readonly isExtractable: boolean;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/** Disposable pair of matching `RSA-OAEP` public and private keys. */
export interface RSAOAEPKeyPair extends Disposable {
  /** Public key used for {@link encrypt}. */
  readonly publicKey: RSAOAEPPublicKey;
  /** Private key used for {@link decrypt}. */
  readonly privateKey: RSAOAEPPrivateKey;
  /** `true` when both keys have been disposed. */
  readonly disposed: boolean;
}

/** Options for {@link generateKeyPair}. */
export interface GenerateRSAOAEPKeyPairOptions {
  /**
   * Native SHA digest function for OAEP MGF1 and label hashing.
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
  /**
   * Whether the private key can be exported.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/** Options for importing an `RSA-OAEP` public key. */
export interface ImportRSAOAEPPublicKeyOptions {
  /**
   * Native SHA digest function for OAEP.
   *
   * @default `sha256`
   */
  readonly hash?: DigestFunction | SyncDigestFunction;
}

/** Options for importing an `RSA-OAEP` private key. */
export interface ImportRSAOAEPPrivateKeyOptions {
  /**
   * Native SHA digest function for OAEP.
   *
   * @default `sha256`
   */
  readonly hash?: DigestFunction | SyncDigestFunction;
  /**
   * Whether the imported private key can be exported.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/** Optional parameters for `RSA-OAEP` {@link encrypt} and {@link decrypt}. */
export interface RSAOAEPParameters {
  /**
   * Optional OAEP label bytes or UTF-8 string.
   *
   * @default `new Uint8Array(0)`
   */
  readonly label?: Readonly<Uint8Array> | string;
}

function buildOAEPAlgorithmPayload(label?: Readonly<Uint8Array>): Record<string, unknown> {
  return label === undefined
    ? { name: "RSA-OAEP" }
    : { name: "RSA-OAEP", label: encodeBytes(label) };
}

function createPublicKeyHandle(
  keyId: number,
  hash: DigestFunction | SyncDigestFunction,
  modulusLengthBits: number,
): RSAOAEPPublicKey {
  let isDisposed = false;
  const handle: RSAOAEPPublicKey = {
    [Symbol.toStringTag]: "RSAOAEPPublicKey",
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
  hash: DigestFunction | SyncDigestFunction,
  modulusLengthBits: number,
  isExtractable: boolean,
): RSAOAEPPrivateKey {
  let isDisposed = false;
  const handle: RSAOAEPPrivateKey = {
    [Symbol.toStringTag]: "RSAOAEPPrivateKey",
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
 * @supports native
 */
export function generateKeyPair(options?: GenerateRSAOAEPKeyPairOptions): Promise<RSAOAEPKeyPair> {
  try {
    const hash = options?.hash ?? sha256;
    const nativeHash = resolveNativeHashName(hash);
    const resolvedBits = options?.modulusLengthBits ?? DEFAULT_RSA_MODULUS_LENGTH_BITS;
    const isExtractable = options?.isExtractable ?? false;
    const response = requireNativeCryptoCiphersChannel().call<{
      readonly keyPair: {
        readonly privateKey: { readonly id: number };
        readonly publicKey: { readonly id: number };
      };
    }>("generate_key", {
      algorithm: {
        name: "RSA-OAEP",
        modulusLength: resolvedBits,
        hash: nativeHash,
      },
      extractable: isExtractable,
      usages: ["encrypt", "decrypt"],
    });
    return Promise.resolve(
      createDisposableKeyPair(
        createPrivateKeyHandle(response.keyPair.privateKey.id, hash, resolvedBits, isExtractable),
        createPublicKeyHandle(response.keyPair.publicKey.id, hash, resolvedBits),
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports an `RSA-OAEP` public key from SubjectPublicKeyInfo (SPKI) DER bytes.
 *
 * @supports native
 */
export function importPublicKeySPKI(
  spkiDER: Readonly<Uint8Array>,
  options?: ImportRSAOAEPPublicKeyOptions,
): Promise<RSAOAEPPublicKey> {
  try {
    const hash = options?.hash ?? sha256;
    const imported = importKeyBytes(
      "spki",
      spkiDER,
      { name: "RSA-OAEP", hash: resolveNativeHashName(hash) },
      true,
      ["encrypt"],
    );
    return Promise.resolve(
      createPublicKeyHandle(
        imported.id,
        hash,
        imported.algorithm.modulusLength ?? DEFAULT_RSA_MODULUS_LENGTH_BITS,
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports an `RSA-OAEP` public key from a JSON Web Key (JWK) object.
 *
 * @supports native
 */
export function importPublicKeyJWK(
  jwk: Readonly<Record<string, unknown>>,
  options?: ImportRSAOAEPPublicKeyOptions,
): Promise<RSAOAEPPublicKey> {
  try {
    const hash = options?.hash ?? sha256;
    const imported = importKeyJWK(
      jwk,
      { name: "RSA-OAEP", hash: resolveNativeHashName(hash) },
      true,
      ["encrypt"],
    );
    return Promise.resolve(
      createPublicKeyHandle(
        imported.id,
        hash,
        imported.algorithm.modulusLength ?? DEFAULT_RSA_MODULUS_LENGTH_BITS,
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports an `RSA-OAEP` private key from DER-encoded PKCS#8 bytes.
 *
 * @supports native
 */
export function importPrivateKeyPKCS8(
  pkcs8DER: Readonly<Uint8Array>,
  options?: ImportRSAOAEPPrivateKeyOptions,
): Promise<RSAOAEPPrivateKey> {
  try {
    const hash = options?.hash ?? sha256;
    const isExtractable = options?.isExtractable ?? false;
    const imported = importKeyBytes(
      "pkcs8",
      pkcs8DER,
      { name: "RSA-OAEP", hash: resolveNativeHashName(hash) },
      isExtractable,
      ["decrypt"],
    );
    return Promise.resolve(
      createPrivateKeyHandle(
        imported.id,
        hash,
        imported.algorithm.modulusLength ?? DEFAULT_RSA_MODULUS_LENGTH_BITS,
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
 * @supports native
 */
export function importPrivateKeyJWK(
  jwk: Readonly<Record<string, unknown>>,
  options?: ImportRSAOAEPPrivateKeyOptions,
): Promise<RSAOAEPPrivateKey> {
  try {
    const hash = options?.hash ?? sha256;
    const isExtractable = options?.isExtractable ?? false;
    const imported = importKeyJWK(
      jwk,
      { name: "RSA-OAEP", hash: resolveNativeHashName(hash) },
      isExtractable,
      ["decrypt"],
    );
    return Promise.resolve(
      createPrivateKeyHandle(
        imported.id,
        hash,
        imported.algorithm.modulusLength ?? DEFAULT_RSA_MODULUS_LENGTH_BITS,
        isExtractable,
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/** Exports an `RSA-OAEP` public key as SPKI DER bytes. @supports native */
export function exportPublicKeySPKI(key: RSAOAEPPublicKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "RSAOAEPPublicKey");
    return Promise.resolve(exportKeyBytes(keyId, "spki"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/** Exports an `RSA-OAEP` public key as a JWK object. @supports native */
export function exportPublicKeyJWK(key: RSAOAEPPublicKey): Promise<Record<string, unknown>> {
  try {
    const keyId = requireKeyId(key, "RSAOAEPPublicKey");
    return Promise.resolve(exportKeyJWK(keyId));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/** Exports an extractable `RSA-OAEP` private key as PKCS#8 DER bytes. @supports native */
export function exportPrivateKeyPKCS8(key: RSAOAEPPrivateKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "RSAOAEPPrivateKey");
    return Promise.resolve(exportKeyBytes(keyId, "pkcs8"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/** Exports an extractable `RSA-OAEP` private key as a JWK object. @supports native */
export function exportPrivateKeyJWK(key: RSAOAEPPrivateKey): Promise<Record<string, unknown>> {
  try {
    const keyId = requireKeyId(key, "RSAOAEPPrivateKey");
    return Promise.resolve(exportKeyJWK(keyId));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/** Encrypts plaintext bytes or UTF-8 text using an `RSA-OAEP` public key. @supports native */
export function encrypt(
  publicKey: RSAOAEPPublicKey,
  plaintext: Readonly<Uint8Array> | string,
  parameters?: RSAOAEPParameters,
): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(publicKey, "RSAOAEPPublicKey");
    const labelBytes =
      parameters?.label === undefined ? undefined : bytesFromSource(parameters.label);
    return Promise.resolve(
      requireNativeCryptoCiphersChannel().callBinary(
        "encrypt",
        { algorithm: buildOAEPAlgorithmPayload(labelBytes), keyId },
        bytesFromSource(plaintext),
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/** Decrypts ciphertext bytes using an `RSA-OAEP` private key. @supports native */
export function decrypt(
  privateKey: RSAOAEPPrivateKey,
  ciphertext: Readonly<Uint8Array>,
  parameters?: RSAOAEPParameters,
): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(privateKey, "RSAOAEPPrivateKey");
    const labelBytes =
      parameters?.label === undefined ? undefined : bytesFromSource(parameters.label);
    return Promise.resolve(
      requireNativeCryptoCiphersChannel().callBinary(
        "decrypt",
        { algorithm: buildOAEPAlgorithmPayload(labelBytes), keyId },
        ciphertext,
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
