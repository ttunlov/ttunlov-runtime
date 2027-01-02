/**
 * Keyed message authentication codes (`HMAC`) with native Rust acceleration for
 * native SHA digests, pure-TypeScript RFC 2104 support for non-native
 * {@link DigestFunction} / {@link SyncDigestFunction} implementations, and
 * constant-time byte comparison.
 *
 * @module ttunlov:crypto/message-authentication
 */

import type {
  DigestFunction,
  DigestInput,
  SyncDigestFunction,
  SyncDigestInput,
} from "ttunlov:crypto/digest/types";
import type { Disposable } from "ttunlov:shared/types";
import { bytesFromSource, concatBytes } from "ttunlov:bytes/buffer";
import {
  requireNativeCryptoCiphersChannel,
  requireNativeCryptoDigestChannel,
  resolveNativeHashName,
  tryResolveNativeSHAName,
} from "ttunlov:crypto/_internal/channels";
import {
  exportKeyBytes,
  exportKeyJWK,
  importKeyBytes,
  importKeyJWK,
  registerKeyHandle,
  releaseNativeKey,
  requireKeyId,
} from "ttunlov:crypto/_internal/keys";
import { readDigestInputBytes, streamBytesTo } from "ttunlov:crypto/_internal/streams";

const HMAC_INNER_PAD_BYTE = 0x36;
const HMAC_OUTER_PAD_BYTE = 0x5c;

/** Disposable handle for a native HMAC secret key. */
export interface HMACKey extends Disposable {
  /** Native SHA digest function bound to this HMAC key. */
  readonly hash: DigestFunction | SyncDigestFunction;
  /** Key length in bits. */
  readonly keyLengthBits: number;
  /** Whether the key material may be exported. */
  readonly isExtractable: boolean;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/** Options for {@link generateHMACKey}. */
export interface HMACKeyOptions {
  /**
   * Desired key length in bits.
   *
   * @default hash block size
   */
  readonly keyLengthBits?: number;
  /**
   * Whether the generated key can be exported.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/** Options for importing an HMAC key. */
export interface ImportHMACKeyOptions {
  /**
   * Whether the imported key can be exported.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/**
 * Incremental HMAC signer handle supporting synchronous finalization and
 * explicit disposal via `using`.
 */
export interface HMACSigner extends Disposable {
  /** Output authentication tag length in bytes. */
  readonly byteLength: number;
  /** `true` after this signer has been finalized or disposed. */
  readonly disposed: boolean;
  /**
   * Feeds a binary or UTF-8 string chunk into the running HMAC state.
   *
   * @param chunk Raw bytes, `ArrayBuffer`, or UTF-8 string to authenticate.
   * @returns This signer for method chaining.
   * @throws `TypeError` When this signer has already been finalized or disposed.
   */
  readonly update: (chunk: SyncDigestInput) => this;
  /**
   * Finalizes the HMAC tag synchronously, releases underlying state, and
   * returns the raw authentication tag bytes.
   *
   * @returns Raw HMAC tag bytes.
   * @throws `TypeError` When this signer has already been finalized or disposed.
   */
  readonly finalize: () => Uint8Array;
}

function validateDigestFunction(hash: DigestFunction | SyncDigestFunction): void {
  if (
    typeof hash !== "function" ||
    !Number.isInteger(hash.byteLength) ||
    hash.byteLength < 1 ||
    !Number.isInteger(hash.blockByteLength) ||
    hash.blockByteLength < 1
  ) {
    throw new TypeError("Expected a DigestFunction or SyncDigestFunction with valid metadata");
  }
}

function createHMACKeyHandle(
  keyId: number,
  hash: DigestFunction | SyncDigestFunction,
  keyLengthBits: number,
  isExtractable: boolean,
): HMACKey {
  let isDisposed = false;
  const handle: HMACKey = {
    hash,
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

function isRawHMACKey(key: HMACKey | Readonly<Uint8Array>): key is Readonly<Uint8Array> {
  return key instanceof Uint8Array;
}

function buildHMACPadKeys(
  normalizedKeyBytes: Readonly<Uint8Array>,
  blockByteLength: number,
): { readonly innerPad: Uint8Array; readonly outerPad: Uint8Array } {
  // RFC 2104 Section 2: zero-pad key to block size B, then XOR with ipad (0x36) and opad (0x5c).
  const innerPad = new Uint8Array(blockByteLength);
  const outerPad = new Uint8Array(blockByteLength);
  for (let index = 0; index < blockByteLength; index += 1) {
    const keyByte = index < normalizedKeyBytes.byteLength ? (normalizedKeyBytes[index] ?? 0) : 0;
    innerPad[index] = keyByte ^ HMAC_INNER_PAD_BYTE;
    outerPad[index] = keyByte ^ HMAC_OUTER_PAD_BYTE;
  }
  return { innerPad, outerPad };
}

async function computePureTSHMACAsync(
  hash: DigestFunction | SyncDigestFunction,
  rawKey: Readonly<Uint8Array>,
  messageBytes: Readonly<Uint8Array>,
): Promise<Uint8Array> {
  validateDigestFunction(hash);
  const blockByteLength = hash.blockByteLength;
  const normalizedKey =
    rawKey.byteLength > blockByteLength ? await Promise.resolve(hash(rawKey)) : rawKey;
  const { innerPad, outerPad } = buildHMACPadKeys(normalizedKey, blockByteLength);
  const innerHash = await Promise.resolve(hash(concatBytes([innerPad, messageBytes])));
  return hash(concatBytes([outerPad, innerHash]));
}

function invokeSyncDigestOrThrow(
  hash: DigestFunction | SyncDigestFunction,
  bytes: Readonly<Uint8Array>,
): Uint8Array {
  const result: unknown = hash(bytes);
  if (!(result instanceof Uint8Array)) {
    throw new TypeError(
      "createHMAC with a non-native digest requires a SyncDigestFunction; use signHMAC for async DigestFunction",
    );
  }
  return result;
}

function createPureTSHMACSigner(
  hash: DigestFunction | SyncDigestFunction,
  rawKey: Readonly<Uint8Array>,
): HMACSigner {
  validateDigestFunction(hash);
  const blockByteLength = hash.blockByteLength;
  const normalizedKey =
    rawKey.byteLength > blockByteLength ? invokeSyncDigestOrThrow(hash, rawKey) : rawKey;
  const { innerPad, outerPad } = buildHMACPadKeys(normalizedKey, blockByteLength);
  const chunks: Uint8Array[] = [innerPad];
  let isDisposed = false;

  const signer: HMACSigner = {
    byteLength: hash.byteLength,
    get disposed(): boolean {
      return isDisposed;
    },
    update(chunk: SyncDigestInput): HMACSigner {
      if (isDisposed) {
        throw new TypeError("HMACSigner has already been disposed");
      }
      const chunkBytes = bytesFromSource(chunk);
      if (chunkBytes.byteLength > 0) {
        chunks.push(chunkBytes.slice());
      }
      return signer;
    },
    finalize(): Uint8Array {
      if (isDisposed) {
        throw new TypeError("HMACSigner has already been disposed");
      }
      isDisposed = true;
      const innerHash = invokeSyncDigestOrThrow(hash, concatBytes(chunks));
      chunks.length = 0;
      return invokeSyncDigestOrThrow(hash, concatBytes([outerPad, innerHash]));
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      chunks.length = 0;
    },
  };
  return signer;
}

/**
 * Generates a fresh random HMAC secret key held in native memory.
 *
 * @supports native
 */
export function generateHMACKey(
  hash: DigestFunction | SyncDigestFunction,
  options?: HMACKeyOptions,
): Promise<HMACKey> {
  try {
    const nativeHash = resolveNativeHashName(hash);
    const isExtractable = options?.isExtractable ?? false;
    const algorithmPayload =
      options?.keyLengthBits === undefined
        ? { name: "HMAC", hash: nativeHash }
        : { name: "HMAC", hash: nativeHash, length: options.keyLengthBits };
    const response = requireNativeCryptoCiphersChannel().call<{
      readonly key: {
        readonly id: number;
        readonly algorithm: { readonly length?: number };
      };
    }>("generate_key", {
      algorithm: algorithmPayload,
      extractable: isExtractable,
      usages: ["sign", "verify"],
    });
    const keyLengthBits =
      typeof response.key.algorithm.length === "number"
        ? response.key.algorithm.length
        : (options?.keyLengthBits ?? 0);
    return Promise.resolve(
      createHMACKeyHandle(response.key.id, hash, keyLengthBits, isExtractable),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports raw secret bytes as a disposable {@link HMACKey}.
 *
 * @supports native
 */
export function importHMACKey(
  hash: DigestFunction | SyncDigestFunction,
  rawKey: Readonly<Uint8Array>,
  options?: ImportHMACKeyOptions,
): Promise<HMACKey> {
  try {
    const nativeHash = resolveNativeHashName(hash);
    const isExtractable = options?.isExtractable ?? false;
    const imported = importKeyBytes(
      "raw",
      rawKey,
      { name: "HMAC", hash: nativeHash },
      isExtractable,
      ["sign", "verify"],
    );
    const keyLengthBits =
      typeof imported.algorithm.length === "number"
        ? imported.algorithm.length
        : rawKey.byteLength * 8;
    return Promise.resolve(createHMACKeyHandle(imported.id, hash, keyLengthBits, isExtractable));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports an HMAC key from a JSON Web Key (JWK) object.
 *
 * @supports native
 */
export function importHMACKeyJWK(
  hash: DigestFunction | SyncDigestFunction,
  jwk: Readonly<Record<string, unknown>>,
  options?: ImportHMACKeyOptions,
): Promise<HMACKey> {
  try {
    const nativeHash = resolveNativeHashName(hash);
    const isExtractable = options?.isExtractable ?? false;
    const imported = importKeyJWK(jwk, { name: "HMAC", hash: nativeHash }, isExtractable, [
      "sign",
      "verify",
    ]);
    const keyLengthBits =
      typeof imported.algorithm.length === "number" ? imported.algorithm.length : 0;
    return Promise.resolve(createHMACKeyHandle(imported.id, hash, keyLengthBits, isExtractable));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/** Exports an extractable {@link HMACKey} as raw bytes. @supports native */
export function exportHMACKey(key: HMACKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "HMACKey");
    return Promise.resolve(exportKeyBytes(keyId, "raw"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/** Exports an extractable {@link HMACKey} as a JWK object. @supports native */
export function exportHMACKeyJWK(key: HMACKey): Promise<Record<string, unknown>> {
  try {
    const keyId = requireKeyId(key, "HMACKey");
    return Promise.resolve(exportKeyJWK(keyId));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Creates an incremental HMAC signer.
 *
 * Uses the native Rust channel when `hash.isNative` is `true` for a supported
 * SHA digest, and falls back to pure-TypeScript RFC 2104 HMAC when given a
 * non-native {@link SyncDigestFunction} and raw key bytes.
 */
export function createHMAC(
  hash: DigestFunction | SyncDigestFunction,
  key: HMACKey | Readonly<Uint8Array>,
): HMACSigner {
  validateDigestFunction(hash);
  if (!hash.isNative) {
    if (!isRawHMACKey(key)) {
      throw new TypeError("Non-native HMAC digests require a raw Uint8Array key");
    }
    return createPureTSHMACSigner(hash, key);
  }

  const nativeHash = resolveNativeHashName(hash);
  const channel = isRawHMACKey(key)
    ? requireNativeCryptoDigestChannel()
    : requireNativeCryptoCiphersChannel();

  let response: { readonly hmacId: number };
  if (isRawHMACKey(key)) {
    response = channel.callBinaryJSON<{ readonly hmacId: number }>(
      "hmac_create_raw",
      { algorithm: nativeHash },
      key,
    );
  } else {
    if (key.hash.name !== hash.name) {
      throw new TypeError(
        `HMACKey hash "${key.hash.name}" does not match requested "${hash.name}"`,
      );
    }
    const keyId = requireKeyId(key, "HMACKey");
    response = channel.call<{ readonly hmacId: number }>("hmac_create", { keyId });
  }
  const hmacId = response.hmacId;

  let isDisposed = false;
  const signer: HMACSigner = {
    byteLength: hash.byteLength,
    get disposed(): boolean {
      return isDisposed;
    },
    update(chunk: SyncDigestInput): HMACSigner {
      if (isDisposed) {
        throw new TypeError("HMACSigner has already been disposed");
      }
      const chunkBytes = bytesFromSource(chunk);
      if (chunkBytes.byteLength > 0) {
        channel.callBinary("hmac_update", { hmacId }, chunkBytes);
      }
      return signer;
    },
    finalize(): Uint8Array {
      if (isDisposed) {
        throw new TypeError("HMACSigner has already been disposed");
      }
      isDisposed = true;
      return channel.callBinary("hmac_finalize", { hmacId });
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      channel.call("hmac_dispose", { hmacId });
    },
  };

  return signer;
}

/**
 * Computes a one-shot HMAC authentication tag for binary data, UTF-8 text, a
 * `Blob`, or a `ReadableStream<Uint8Array>`.
 */
export async function signHMAC(
  hash: DigestFunction | SyncDigestFunction,
  key: HMACKey | Readonly<Uint8Array>,
  input: DigestInput,
): Promise<Uint8Array> {
  validateDigestFunction(hash);
  if (tryResolveNativeSHAName(hash) === undefined) {
    if (hash.isNative) {
      throw new TypeError(`Unsupported native SHA digest function: ${hash.name}`);
    }
    if (!isRawHMACKey(key)) {
      throw new TypeError("Non-native HMAC digests require a raw Uint8Array key");
    }
    const messageBytes = await readDigestInputBytes(input);
    return computePureTSHMACAsync(hash, key, messageBytes);
  }

  if (typeof ReadableStream !== "undefined" && input instanceof ReadableStream) {
    using mac = createHMAC(hash, key);
    await streamBytesTo(input, (chunk) => {
      mac.update(chunk);
    });
    return mac.finalize();
  }
  if (typeof Blob !== "undefined" && input instanceof Blob) {
    using mac = createHMAC(hash, key);
    await streamBytesTo(input.stream(), (chunk) => {
      mac.update(chunk);
    });
    return mac.finalize();
  }
  if (typeof input === "string" || input instanceof Uint8Array || input instanceof ArrayBuffer) {
    using mac = createHMAC(hash, key);
    mac.update(bytesFromSource(input));
    return mac.finalize();
  }
  throw new TypeError("Expected Uint8Array, ArrayBuffer, string, Blob, or ReadableStream");
}

/**
 * Verifies an HMAC authentication tag in constant time.
 */
export async function verifyHMAC(
  hash: DigestFunction | SyncDigestFunction,
  key: HMACKey | Readonly<Uint8Array>,
  signature: Readonly<Uint8Array>,
  input: DigestInput,
): Promise<boolean> {
  const expectedTag = await signHMAC(hash, key, input);
  return timingSafeEqual(expectedTag, signature);
}

/**
 * Compares two byte arrays in constant time to prevent timing side-channel
 * leaks when checking authentication tags or secrets.
 */
export function timingSafeEqual(left: Readonly<Uint8Array>, right: Readonly<Uint8Array>): boolean {
  const lengthMismatch = left.byteLength ^ right.byteLength;
  const compareTarget = lengthMismatch === 0 ? right : left;
  let difference = lengthMismatch;
  for (let index = 0; index < left.byteLength; index += 1) {
    difference |= (left[index] ?? 0) ^ (compareTarget[index] ?? 0);
  }
  return difference === 0;
}
