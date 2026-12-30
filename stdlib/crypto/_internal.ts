/**
 * `ttunlov:crypto/_internal`: Shared native crypto bridge helpers, opaque key
 * handle registry, and input normalization for `ttunlov:crypto/*` modules. Not
 * part of the public API surface.
 *
 * @module
 * @internal
 */

import type { CryptographicDigestAlgorithm, DigestInput } from "ttunlov:crypto/digest";
import type { Disposable } from "ttunlov:shared/types";
import { concatBytes } from "ttunlov:bytes/buffer";
import { bytesFromSource } from "ttunlov:bytes/codec";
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

export interface ImportedKeyMetadata {
  readonly id: number;
  readonly algorithm: {
    readonly length?: number;
    readonly modulusLength?: number;
  };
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

const keyHandleIdentifiers = new WeakMap<object, number>();
let cachedRandomChannel: NativeCryptoChannel | null | undefined;
let cachedDigestChannel: NativeCryptoChannel | null | undefined;
let cachedCiphersChannel: NativeCryptoChannel | null | undefined;

function createHostChannel(bridge: __TtunlovHostChannelBridge): NativeCryptoChannel | null {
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
    throw new TypeError(`Unsupported digest algorithm: ${String(algorithm)}`);
  }
  return nativeName;
}

/**
 * Resolves a {@link DigestAlgorithm} to its output length in bytes.
 */
export function resolveHashByteLength(algorithm: CryptographicDigestAlgorithm): number {
  const byteLength = HASH_BYTE_LENGTHS[algorithm];
  if (byteLength === undefined) {
    throw new TypeError(`Unsupported digest algorithm: ${String(algorithm)}`);
  }
  return byteLength;
}

/**
 * Associates an opaque key handle object with its native Rust key identifier.
 */
export function registerKeyHandle(handle: object, keyId: number): void {
  keyHandleIdentifiers.set(handle, keyId);
}

/**
 * Resolves the native Rust key identifier for a live key handle.
 */
export function requireKeyId(
  handle: object & { readonly disposed: boolean },
  label: string,
): number {
  if (handle.disposed) {
    throw new TypeError(`${label} has already been disposed`);
  }
  const keyId = keyHandleIdentifiers.get(handle);
  if (keyId === undefined) {
    throw new TypeError(`Invalid ${label}`);
  }
  return keyId;
}

/**
 * Releases and zeroizes a native key identifier in `ttunlov_crypto_ciphers`.
 */
export function releaseNativeKey(keyId: number): void {
  requireNativeCryptoCiphersChannel().call("release_key", { keyId });
}

/**
 * Exports a native key in a binary format (`"raw"`, `"pkcs8"`, or `"spki"`).
 */
export function exportKeyBytes(
  keyId: number,
  format: "raw" | "pkcs8" | "spki",
): Uint8Array<ArrayBuffer> {
  return requireNativeCryptoCiphersChannel().callBinary("export_key", { format, keyId });
}

/**
 * Exports a native key as a JSON Web Key (JWK) object.
 */
export function exportKeyJWK(keyId: number): Record<string, unknown> {
  const response = requireNativeCryptoCiphersChannel().call<{
    readonly jwk: Record<string, unknown>;
  }>("export_key", { format: "jwk", keyId });
  return response.jwk;
}

/**
 * Imports a binary key (`"raw"`, `"pkcs8"`, or `"spki"`) into `ttunlov_crypto_ciphers`.
 */
export function importKeyBytes(
  format: "raw" | "pkcs8" | "spki",
  keyBytes: Uint8Array,
  algorithm: Readonly<Record<string, unknown>>,
  isExtractable: boolean,
  usages: readonly string[],
): ImportedKeyMetadata {
  const response = requireNativeCryptoCiphersChannel().callBinaryJSON<{
    readonly key: ImportedKeyMetadata;
  }>(
    "import_key",
    {
      format,
      algorithm,
      extractable: isExtractable,
      usages,
    },
    keyBytes,
  );
  return response.key;
}

/**
 * Imports a JSON Web Key (JWK) object into `ttunlov_crypto_ciphers`.
 */
export function importKeyJWK(
  jwk: Readonly<Record<string, unknown>>,
  algorithm: Readonly<Record<string, unknown>>,
  isExtractable: boolean,
  usages: readonly string[],
): ImportedKeyMetadata {
  const response = requireNativeCryptoCiphersChannel().call<{
    readonly key: ImportedKeyMetadata;
  }>("import_key", {
    format: "jwk",
    jwk,
    algorithm,
    extractable: isExtractable,
    usages,
  });
  return response.key;
}

/**
 * Consumes a `ReadableStream<Uint8Array>` and forwards each non-empty chunk to
 * `onChunk`.
 */
export async function streamBytesTo(
  stream: ReadableStream<Uint8Array>,
  onChunk: (chunk: Uint8Array) => void,
): Promise<void> {
  const reader = stream.getReader();
  try {
    while (true) {
      const readResult = await reader.read();
      if (readResult.done) {
        break;
      }
      if (readResult.value.byteLength > 0) {
        onChunk(readResult.value);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Materializes any {@link DigestInput} into a contiguous `Uint8Array<ArrayBuffer>`.
 */
export async function readDigestInputBytes(input: DigestInput): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof ReadableStream !== "undefined" && input instanceof ReadableStream) {
    const chunks: Uint8Array[] = [];
    await streamBytesTo(input, (chunk) => {
      chunks.push(chunk.slice());
    });
    return concatBytes(chunks);
  }
  if (typeof Blob !== "undefined" && input instanceof Blob) {
    return new Uint8Array(await input.arrayBuffer());
  }
  if (typeof input === "string" || input instanceof Uint8Array || input instanceof ArrayBuffer) {
    const view = bytesFromSource(input);
    return view.buffer instanceof ArrayBuffer &&
      view.byteOffset === 0 &&
      view.byteLength === view.buffer.byteLength
      ? (view as Uint8Array<ArrayBuffer>)
      : view.slice();
  }
  throw new TypeError("Expected Uint8Array, ArrayBuffer, string, Blob, or ReadableStream");
}

/**
 * Wraps a private/public key pair in a `Disposable` container whose disposal
 * idempotently disposes both keys.
 */
export function createDisposableKeyPair<
  PrivateKey extends Disposable & { readonly disposed: boolean },
  PublicKey extends Disposable & { readonly disposed: boolean },
>(
  privateKey: PrivateKey,
  publicKey: PublicKey,
): {
  readonly privateKey: PrivateKey;
  readonly publicKey: PublicKey;
  readonly disposed: boolean;
  [Symbol.dispose](): void;
} {
  return {
    privateKey,
    publicKey,
    get disposed(): boolean {
      return privateKey.disposed && publicKey.disposed;
    },
    [Symbol.dispose](): void {
      privateKey[Symbol.dispose]();
      publicKey[Symbol.dispose]();
    },
  };
}
