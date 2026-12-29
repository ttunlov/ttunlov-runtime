/**
 * `ttunlov:crypto/_digests/operations`: One-shot and streaming digest dispatch operations for `ttunlov:crypto/digest`.
 *
 * @module
 * @internal
 */

import type {
  DigestAlgorithm,
  DigestInput,
  DigestProvider,
  Hasher,
  SyncDigestInput,
} from "ttunlov:crypto/_digests/types";
import { bytesFromSource } from "ttunlov:bytes/codec";
import { FNV1A_DIGEST_PROVIDERS } from "ttunlov:crypto/_digests/fnv1a";
import { MD5_DIGEST_PROVIDER } from "ttunlov:crypto/_digests/md5";
import { SHA_DIGEST_PROVIDERS } from "ttunlov:crypto/_digests/sha";

const DIGEST_PROVIDERS = new Map<DigestAlgorithm, DigestProvider<DigestAlgorithm>>();
for (const provider of [MD5_DIGEST_PROVIDER, ...SHA_DIGEST_PROVIDERS, ...FNV1A_DIGEST_PROVIDERS]) {
  DIGEST_PROVIDERS.set(provider.algorithm, provider);
}

function resolveDigestProvider(algorithm: DigestAlgorithm): DigestProvider<DigestAlgorithm> {
  const provider = DIGEST_PROVIDERS.get(algorithm);
  if (provider === undefined) {
    throw new TypeError(`Unsupported digest algorithm: ${String(algorithm)}`);
  }
  return provider;
}

async function digestReadableStream(
  provider: DigestProvider<DigestAlgorithm>,
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array<ArrayBuffer>> {
  using hasher = provider.createHasher();
  const reader = stream.getReader();
  try {
    while (true) {
      const readResult = await reader.read();
      if (readResult.done) {
        break;
      }
      if (readResult.value.byteLength > 0) {
        hasher.update(readResult.value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return hasher.finalize();
}

/**
 * Creates an incremental hasher for `algorithm`.
 *
 * Always dispose unused hashers with `using` or call {@link Hasher.finalize}.
 *
 * @param algorithm Digest algorithm from {@link DIGEST_ALGORITHMS}.
 * @returns A disposable {@link Hasher} instance.
 * @throws `TypeError` When `algorithm` is not a supported digest algorithm.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS, createHasher } from "ttunlov:crypto/digest";
 *
 * using hasher = createHasher(DIGEST_ALGORITHMS.fnv1a64);
 * hasher.update("foo").update("bar");
 * const hash = await hasher.finalize();
 * ```
 */
export function createHasher(algorithm: DigestAlgorithm): Hasher {
  return resolveDigestProvider(algorithm).createHasher();
}

/**
 * Computes a synchronous one-shot digest for in-memory binary data or UTF-8
 * text.
 *
 * @param algorithm Digest algorithm from {@link DIGEST_ALGORITHMS}.
 * @param input Bytes, buffer, or UTF-8 string to hash.
 * @returns Raw digest bytes.
 * @throws `TypeError` When `algorithm` is unsupported or `input` is not a valid {@link SyncDigestInput}.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";
 * import { encodeBytes } from "ttunlov:encoding/hex";
 *
 * const hash = digestSync(DIGEST_ALGORITHMS.fnv1a64, "foobar");
 * console.log(encodeBytes(hash));
 * ```
 */
export function digestSync(
  algorithm: DigestAlgorithm,
  input: SyncDigestInput,
): Uint8Array<ArrayBuffer> {
  const provider = resolveDigestProvider(algorithm);
  if (typeof input === "string" || input instanceof Uint8Array || input instanceof ArrayBuffer) {
    return provider.digestBytes(bytesFromSource(input));
  }
  throw new TypeError("Expected Uint8Array, ArrayBuffer, or string");
}

/**
 * Computes a one-shot digest for binary data, UTF-8 text, a `Blob`, or a
 * `ReadableStream<Uint8Array>`.
 *
 * @param algorithm Digest algorithm from {@link DIGEST_ALGORITHMS}.
 * @param input Bytes, buffer, UTF-8 string, `Blob`, or byte stream to hash.
 * @returns Raw digest bytes.
 * @throws `TypeError` When `algorithm` is unsupported or `input` is not a valid {@link DigestInput}.
 * @supports native
 *
 * @example
 * ```ts
 * import { DIGEST_ALGORITHMS, digest } from "ttunlov:crypto/digest";
 * import { encodeBytes } from "ttunlov:encoding/hex";
 *
 * const hash = await digest(DIGEST_ALGORITHMS.sha256, "abc");
 * console.log(encodeBytes(hash));
 * ```
 */
export function digest(
  algorithm: DigestAlgorithm,
  input: DigestInput,
): Promise<Uint8Array<ArrayBuffer>> {
  try {
    const provider = resolveDigestProvider(algorithm);

    if (typeof ReadableStream !== "undefined" && input instanceof ReadableStream) {
      return digestReadableStream(provider, input);
    }

    if (typeof Blob !== "undefined" && input instanceof Blob) {
      return digestReadableStream(provider, input.stream());
    }

    if (typeof input === "string" || input instanceof Uint8Array || input instanceof ArrayBuffer) {
      return Promise.resolve(provider.digestBytes(bytesFromSource(input)));
    }

    throw new TypeError("Expected Uint8Array, ArrayBuffer, string, Blob, or ReadableStream");
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}
