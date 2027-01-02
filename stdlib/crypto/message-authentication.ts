/**
 * Keyed message authentication codes
 * (`HMAC` over `SHA-1`, `SHA-256`, `SHA-384`, and `SHA-512`) with native
 * streaming support and constant-time byte comparison.
 *
 * @module ttunlov:crypto/message-authentication
 */

import type { CryptographicDigestAlgorithm, DigestInput } from "ttunlov:crypto/digest";
import type { Disposable } from "ttunlov:shared/types";
import { bytesFromSource } from "ttunlov:bytes/buffer";
import {
  requireNativeCryptoCiphersChannel,
  requireNativeCryptoDigestChannel,
  resolveHashByteLength,
  resolveNativeHashName,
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
import { streamBytesTo } from "ttunlov:crypto/_internal/streams";

/**
 * Disposable handle for a native HMAC secret key.
 *
 * @example
 * ```ts
 * import type { HMACKey } from "ttunlov:crypto/message-authentication";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 * import { generateHMACKey } from "ttunlov:crypto/message-authentication";
 *
 * using key: HMACKey = await generateHMACKey(DIGEST_ALGORITHMS.sha256);
 * ```
 */
export interface HMACKey extends Disposable {
  /** Underlying digest algorithm bound to this HMAC key. */
  readonly algorithm: CryptographicDigestAlgorithm;
  /** Key length in bits. */
  readonly keyLengthBits: number;
  /** Whether the key material may be exported. */
  readonly isExtractable: boolean;
  /** `true` after this key has been disposed. */
  readonly disposed: boolean;
}

/**
 * Options for {@link generateHMACKey}.
 *
 * @example
 * ```ts
 * import type { HMACKeyOptions } from "ttunlov:crypto/message-authentication";
 *
 * const options: HMACKeyOptions = { keyLengthBits: 256, isExtractable: true };
 * ```
 */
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

/**
 * Options for importing an HMAC key.
 *
 * @example
 * ```ts
 * import type { ImportHMACKeyOptions } from "ttunlov:crypto/message-authentication";
 *
 * const options: ImportHMACKeyOptions = { isExtractable: false };
 * ```
 */
export interface ImportHMACKeyOptions {
  /**
   * Whether the imported key can be exported.
   *
   * @default `false`
   */
  readonly isExtractable?: boolean;
}

/**
 * Incremental streaming HMAC signer handle supporting explicit disposal via
 * `using`.
 *
 * @example
 * ```ts
 * import type { HMACSigner } from "ttunlov:crypto/message-authentication";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 * import { createHMAC } from "ttunlov:crypto/message-authentication";
 *
 * using mac: HMACSigner = createHMAC(DIGEST_ALGORITHMS.sha256, new Uint8Array(32));
 * mac.update("hello ").update("world");
 * const tag = await mac.finalize();
 * ```
 */
export interface HMACSigner extends Disposable {
  /** Digest algorithm configured for this HMAC signer. */
  readonly algorithm: CryptographicDigestAlgorithm;
  /** Output authentication tag length in bytes. */
  readonly byteLength: number;
  /** `true` after this signer has been finalized or disposed. */
  readonly disposed: boolean;
  /**
   * Feeds a binary or UTF-8 string chunk into the running HMAC state.
   *
   * @param chunk Raw bytes or UTF-8 string to authenticate.
   * @returns This signer for method chaining.
   * @throws `TypeError` When this signer has already been finalized or disposed.
   */
  readonly update: (chunk: Readonly<Uint8Array> | string) => this;
  /**
   * Finalizes the HMAC tag, releases underlying native state, and returns the
   * raw authentication tag bytes.
   *
   * @returns Raw HMAC tag bytes.
   * @throws `TypeError` When this signer has already been finalized or disposed.
   */
  readonly finalize: () => Promise<Uint8Array>;
}

function createHMACKeyHandle(
  keyId: number,
  algorithm: CryptographicDigestAlgorithm,
  keyLengthBits: number,
  isExtractable: boolean,
): HMACKey {
  let isDisposed = false;
  const handle: HMACKey = {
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
 * Generates a fresh random HMAC secret key held in native memory.
 *
 * @param algorithm Hash algorithm from {@link DIGEST_ALGORITHMS}.
 * @param options Optional key length and extractability settings.
 * @returns A disposable {@link HMACKey} handle.
 * @throws `TypeError` When `algorithm` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 * import { generateHMACKey } from "ttunlov:crypto/message-authentication";
 *
 * using key = await generateHMACKey(DIGEST_ALGORITHMS.sha256);
 * ```
 */
export function generateHMACKey(
  algorithm: CryptographicDigestAlgorithm,
  options?: HMACKeyOptions,
): Promise<HMACKey> {
  try {
    const nativeHash = resolveNativeHashName(algorithm);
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
      createHMACKeyHandle(response.key.id, algorithm, keyLengthBits, isExtractable),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports raw secret bytes as a disposable {@link HMACKey}.
 *
 * @param algorithm Hash algorithm from {@link DIGEST_ALGORITHMS}.
 * @param rawKey Raw secret key bytes.
 * @param options Optional extractability settings.
 * @returns A disposable {@link HMACKey} handle.
 * @throws `TypeError` When `algorithm` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 * import { importHMACKey } from "ttunlov:crypto/message-authentication";
 *
 * using key = await importHMACKey(DIGEST_ALGORITHMS.sha256, new Uint8Array(32));
 * ```
 */
export function importHMACKey(
  algorithm: CryptographicDigestAlgorithm,
  rawKey: Readonly<Uint8Array>,
  options?: ImportHMACKeyOptions,
): Promise<HMACKey> {
  try {
    const nativeHash = resolveNativeHashName(algorithm);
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
    return Promise.resolve(
      createHMACKeyHandle(imported.id, algorithm, keyLengthBits, isExtractable),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports an HMAC key from a JSON Web Key (JWK) object.
 *
 * @param algorithm Hash algorithm from {@link DIGEST_ALGORITHMS}.
 * @param jwk JSON Web Key object containing `"k"`.
 * @param options Optional extractability settings.
 * @returns A disposable {@link HMACKey} handle.
 * @throws `TypeError` When `algorithm` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 * import {
 *   exportHMACKeyJWK,
 *   generateHMACKey,
 *   importHMACKeyJWK,
 * } from "ttunlov:crypto/message-authentication";
 *
 * using original = await generateHMACKey(DIGEST_ALGORITHMS.sha256, { isExtractable: true });
 * const jwk = await exportHMACKeyJWK(original);
 * using restored = await importHMACKeyJWK(DIGEST_ALGORITHMS.sha256, jwk);
 * ```
 */
export function importHMACKeyJWK(
  algorithm: CryptographicDigestAlgorithm,
  jwk: Readonly<Record<string, unknown>>,
  options?: ImportHMACKeyOptions,
): Promise<HMACKey> {
  try {
    const nativeHash = resolveNativeHashName(algorithm);
    const isExtractable = options?.isExtractable ?? false;
    const imported = importKeyJWK(jwk, { name: "HMAC", hash: nativeHash }, isExtractable, [
      "sign",
      "verify",
    ]);
    const keyLengthBits =
      typeof imported.algorithm.length === "number" ? imported.algorithm.length : 0;
    return Promise.resolve(
      createHMACKeyHandle(imported.id, algorithm, keyLengthBits, isExtractable),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an extractable {@link HMACKey} as raw bytes.
 *
 * @param key Extractable HMAC key handle.
 * @returns Raw key bytes.
 * @throws `DOMException` When `key` is not extractable.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 * import { exportHMACKey, generateHMACKey } from "ttunlov:crypto/message-authentication";
 *
 * using key = await generateHMACKey(DIGEST_ALGORITHMS.sha256, { isExtractable: true });
 * const raw = await exportHMACKey(key);
 * ```
 */
export function exportHMACKey(key: HMACKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "HMACKey");
    return Promise.resolve(exportKeyBytes(keyId, "raw"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an extractable {@link HMACKey} as a JSON Web Key (JWK) object.
 *
 * @param key Extractable HMAC key handle.
 * @returns JWK representation of `key`.
 * @throws `DOMException` When `key` is not extractable.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 * import { exportHMACKeyJWK, generateHMACKey } from "ttunlov:crypto/message-authentication";
 *
 * using key = await generateHMACKey(DIGEST_ALGORITHMS.sha256, { isExtractable: true });
 * const jwk = await exportHMACKeyJWK(key);
 * ```
 */
export function exportHMACKeyJWK(key: HMACKey): Promise<Record<string, unknown>> {
  try {
    const keyId = requireKeyId(key, "HMACKey");
    return Promise.resolve(exportKeyJWK(keyId));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

function isRawHMACKey(key: HMACKey | Readonly<Uint8Array>): key is Readonly<Uint8Array> {
  return key instanceof Uint8Array;
}

/**
 * Creates a constant-memory native streaming HMAC signer.
 *
 * @param algorithm Hash algorithm from {@link DIGEST_ALGORITHMS}.
 * @param key Disposable {@link HMACKey} handle or raw secret bytes.
 * @returns A disposable {@link HMACSigner} handle.
 * @throws `TypeError` When `algorithm` is unsupported or `key` has mismatched algorithm or is disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 * import { createHMAC } from "ttunlov:crypto/message-authentication";
 *
 * using mac = createHMAC(DIGEST_ALGORITHMS.sha256, new Uint8Array([1, 2, 3]));
 * mac.update("hello ").update("world");
 * const tag = await mac.finalize();
 * ```
 */
export function createHMAC(
  algorithm: CryptographicDigestAlgorithm,
  key: HMACKey | Readonly<Uint8Array>,
): HMACSigner {
  const nativeHash = resolveNativeHashName(algorithm);
  const byteLength = resolveHashByteLength(algorithm);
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
    if (key.algorithm !== algorithm) {
      throw new TypeError(
        `HMACKey algorithm "${key.algorithm}" does not match requested "${algorithm}"`,
      );
    }
    const keyId = requireKeyId(key, "HMACKey");
    response = channel.call<{ readonly hmacId: number }>("hmac_create", { keyId });
  }
  const hmacId = response.hmacId;

  let isDisposed = false;
  const signer: HMACSigner = {
    algorithm,
    byteLength,
    get disposed(): boolean {
      return isDisposed;
    },
    update(chunk: Readonly<Uint8Array> | string): HMACSigner {
      if (isDisposed) {
        throw new TypeError("HMACSigner has already been disposed");
      }
      const chunkBytes = bytesFromSource(chunk);
      if (chunkBytes.byteLength > 0) {
        channel.callBinary("hmac_update", { hmacId }, chunkBytes);
      }
      return signer;
    },
    finalize(): Promise<Uint8Array> {
      try {
        if (isDisposed) {
          throw new TypeError("HMACSigner has already been disposed");
        }
        isDisposed = true;
        return Promise.resolve(channel.callBinary("hmac_finalize", { hmacId }));
      } catch (error: unknown) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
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
 *
 * @param algorithm Hash algorithm from {@link DIGEST_ALGORITHMS}.
 * @param key Disposable {@link HMACKey} handle or raw secret bytes.
 * @param input Message payload to authenticate.
 * @returns Raw HMAC authentication tag bytes.
 * @throws `TypeError` When `algorithm`, `key`, or `input` is invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 * import { signHMAC } from "ttunlov:crypto/message-authentication";
 *
 * const tag = await signHMAC(DIGEST_ALGORITHMS.sha256, new Uint8Array([1, 2, 3]), "hello");
 * ```
 */
export async function signHMAC(
  algorithm: CryptographicDigestAlgorithm,
  key: HMACKey | Readonly<Uint8Array>,
  input: DigestInput,
): Promise<Uint8Array> {
  if (typeof ReadableStream !== "undefined" && input instanceof ReadableStream) {
    using mac = createHMAC(algorithm, key);
    await streamBytesTo(input, (chunk) => {
      mac.update(chunk);
    });
    return await mac.finalize();
  }
  if (typeof Blob !== "undefined" && input instanceof Blob) {
    using mac = createHMAC(algorithm, key);
    await streamBytesTo(input.stream(), (chunk) => {
      mac.update(chunk);
    });
    return await mac.finalize();
  }
  if (typeof input === "string" || input instanceof Uint8Array || input instanceof ArrayBuffer) {
    using mac = createHMAC(algorithm, key);
    mac.update(bytesFromSource(input));
    return await mac.finalize();
  }
  throw new TypeError("Expected Uint8Array, ArrayBuffer, string, Blob, or ReadableStream");
}

/**
 * Verifies an HMAC authentication tag in constant time.
 *
 * @param algorithm Hash algorithm from {@link DIGEST_ALGORITHMS}.
 * @param key Disposable {@link HMACKey} handle or raw secret bytes.
 * @param signature Expected HMAC authentication tag bytes.
 * @param input Message payload to verify.
 * @returns `true` when `signature` matches the computed tag.
 * @throws `TypeError` When `algorithm`, `key`, or `input` is invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 * import { signHMAC, verifyHMAC } from "ttunlov:crypto/message-authentication";
 *
 * const key = new Uint8Array([1, 2, 3]);
 * const tag = await signHMAC(DIGEST_ALGORITHMS.sha256, key, "hello");
 * const isValid = await verifyHMAC(DIGEST_ALGORITHMS.sha256, key, tag, "hello");
 * ```
 */
export async function verifyHMAC(
  algorithm: CryptographicDigestAlgorithm,
  key: HMACKey | Readonly<Uint8Array>,
  signature: Readonly<Uint8Array>,
  input: DigestInput,
): Promise<boolean> {
  const expectedTag = await signHMAC(algorithm, key, input);
  return timingSafeEqual(expectedTag, signature);
}

/**
 * Compares two byte arrays in constant time to prevent timing side-channel
 * leaks when checking authentication tags or secrets.
 *
 * @param left First byte buffer.
 * @param right Second byte buffer.
 * @returns `true` when both buffers have equal length and identical bytes.
 *
 * @example
 * ```ts
 * import { timingSafeEqual } from "ttunlov:crypto/message-authentication";
 *
 * const equal = timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]));
 * ```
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
