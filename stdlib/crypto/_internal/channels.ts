/**
 * Shared native crypto host channel
 * bindings and digest algorithm metadata for `ttunlov:crypto/*` modules. Not
 * part of the public API surface.
 *
 * @module ttunlov:crypto/_internal/channels
 * @internal
 */

import type { DigestFunction, SyncDigestFunction } from "ttunlov:crypto/digest/types";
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

export type NativeSHADigestName = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";

const NATIVE_SHA_NAMES: Readonly<Record<string, NativeSHADigestName>> = {
  "sha-1": "SHA-1",
  "sha-256": "SHA-256",
  "sha-384": "SHA-384",
  "sha-512": "SHA-512",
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
 * Resolves a native SHA {@link DigestFunction} or {@link SyncDigestFunction} to
 * its canonical RustCrypto host identifier, or returns `undefined` when the
 * digest is non-native or not a supported native SHA variant.
 */
export function tryResolveNativeSHAName(
  hash: DigestFunction | SyncDigestFunction,
): NativeSHADigestName | undefined {
  if (typeof hash !== "function" || !hash.isNative) {
    return undefined;
  }
  return NATIVE_SHA_NAMES[hash.name];
}

/**
 * Resolves a native SHA {@link DigestFunction} or {@link SyncDigestFunction} to
 * its canonical native crypto hash identifier, throwing `TypeError` for
 * unsupported or non-native digests.
 */
export function resolveNativeHashName(
  hash: DigestFunction | SyncDigestFunction,
): NativeSHADigestName {
  const nativeName = tryResolveNativeSHAName(hash);
  if (nativeName === undefined) {
    const label = typeof hash === "function" ? hash.name : String(hash);
    throw new TypeError(`Unsupported native SHA digest function: ${label}`);
  }
  return nativeName;
}
