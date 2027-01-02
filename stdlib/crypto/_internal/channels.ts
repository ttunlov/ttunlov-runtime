/**
 * `ttunlov:crypto/_internal/channels`: Shared native crypto host channel
 * bindings and digest algorithm metadata for `ttunlov:crypto/*` modules. Not
 * part of the public API surface.
 *
 * @module
 * @internal
 */

import type { CryptographicDigestAlgorithm } from "ttunlov:crypto/digest";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

declare const $ttunlov_crypto_random_bridge: __TtunlovHostChannelBridge | undefined;
declare const $ttunlov_crypto_digest_bridge: __TtunlovHostChannelBridge | undefined;
declare const $ttunlov_crypto_ciphers_bridge: __TtunlovHostChannelBridge | undefined;

export interface NativeCryptoChannel {
  call<ResultType = unknown>(operation: string, payload?: unknown): ResultType;
  callBinary(
    operation: string,
    payload?: unknown,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): Uint8Array<ArrayBuffer>;
  callBinaryJSON<ResultType = unknown>(
    operation: string,
    payload?: unknown,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): ResultType;
}

const NATIVE_HASH_NAMES: Readonly<
  Record<CryptographicDigestAlgorithm, "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512">
> = {
  "sha-1": "SHA-1",
  "sha-256": "SHA-256",
  "sha-384": "SHA-384",
  "sha-512": "SHA-512",
};

const HASH_BYTE_LENGTHS: Readonly<Record<CryptographicDigestAlgorithm, number>> = {
  "sha-1": 20,
  "sha-256": 32,
  "sha-384": 48,
  "sha-512": 64,
};

let cachedRandomChannel: NativeCryptoChannel | null | undefined;
let cachedDigestChannel: NativeCryptoChannel | null | undefined;
let cachedCiphersChannel: NativeCryptoChannel | null | undefined;

function createHostChannel(
  bridge: Readonly<__TtunlovHostChannelBridge>,
): NativeCryptoChannel | null {
  return typeof $ttunlov_create_host_channel === "function"
    ? $ttunlov_create_host_channel(bridge)
    : null;
}

function requireCachedChannel(
  channel: NativeCryptoChannel | null,
  label: string,
): NativeCryptoChannel {
  if (channel === null) {
    throw new UnsupportedPlatformError(`Native ${label} host bridge is not available`);
  }
  return channel;
}

/**
 * Returns the native `ttunlov_crypto_random` host channel or throws
 * `UnsupportedPlatformError` when the native bridge is unavailable.
 */
export function requireNativeCryptoRandomChannel(): NativeCryptoChannel {
  if (cachedRandomChannel === undefined) {
    cachedRandomChannel =
      typeof $ttunlov_crypto_random_bridge === "undefined"
        ? null
        : createHostChannel($ttunlov_crypto_random_bridge);
  }
  return requireCachedChannel(cachedRandomChannel, "crypto random");
}

/**
 * Returns the native `ttunlov_crypto_digest` host channel or throws
 * `UnsupportedPlatformError` when the native bridge is unavailable.
 */
export function requireNativeCryptoDigestChannel(): NativeCryptoChannel {
  if (cachedDigestChannel === undefined) {
    cachedDigestChannel =
      typeof $ttunlov_crypto_digest_bridge === "undefined"
        ? null
        : createHostChannel($ttunlov_crypto_digest_bridge);
  }
  return requireCachedChannel(cachedDigestChannel, "crypto digest");
}

/**
 * Returns the native `ttunlov_crypto_ciphers` host channel or throws
 * `UnsupportedPlatformError` when the native bridge is unavailable.
 */
export function requireNativeCryptoCiphersChannel(): NativeCryptoChannel {
  if (cachedCiphersChannel === undefined) {
    cachedCiphersChannel =
      typeof $ttunlov_crypto_ciphers_bridge === "undefined"
        ? null
        : createHostChannel($ttunlov_crypto_ciphers_bridge);
  }
  return requireCachedChannel(cachedCiphersChannel, "crypto ciphers");
}

/**
 * Resolves a {@link DigestAlgorithm} to its canonical native crypto hash identifier.
 */
export function resolveNativeHashName(
  algorithm: CryptographicDigestAlgorithm,
): "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512" {
  const nativeName = NATIVE_HASH_NAMES[algorithm];
  if (nativeName === undefined) {
    throw new TypeError(`Unsupported digest algorithm: ${algorithm}`);
  }
  return nativeName;
}

/**
 * Resolves a {@link DigestAlgorithm} to its output length in bytes.
 */
export function resolveHashByteLength(algorithm: CryptographicDigestAlgorithm): number {
  const byteLength = HASH_BYTE_LENGTHS[algorithm];
  if (byteLength === undefined) {
    throw new TypeError(`Unsupported digest algorithm: ${algorithm}`);
  }
  return byteLength;
}
