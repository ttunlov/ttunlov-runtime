/**
 * `ttunlov:crypto/_digests/sha`: Cryptographic SHA-1, SHA-256, SHA-384, and
 * SHA-512 digest providers backed by native Rust `RustCrypto` crates. Not part
 * of the public API surface.
 *
 * @module
 * @internal
 */

import type { DigestProvider, DigestProviderHasher } from "ttunlov:crypto/_digests/types";
import type { NativeCryptoChannel } from "ttunlov:crypto/_internal/channels";
import { bytesFromSource } from "ttunlov:bytes/buffer";
import { requireNativeCryptoDigestChannel } from "ttunlov:crypto/_internal/channels";

export type SHADigestAlgorithm = "sha-1" | "sha-256" | "sha-384" | "sha-512";

interface SHAAlgorithmSpec {
  readonly algorithm: SHADigestAlgorithm;
  readonly byteLength: number;
  readonly nativeName: "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";
}

const SHA_SPECS: readonly SHAAlgorithmSpec[] = [
  { algorithm: "sha-1", byteLength: 20, nativeName: "SHA-1" },
  { algorithm: "sha-256", byteLength: 32, nativeName: "SHA-256" },
  { algorithm: "sha-384", byteLength: 48, nativeName: "SHA-384" },
  { algorithm: "sha-512", byteLength: 64, nativeName: "SHA-512" },
];

function createNativeSHAHasher(
  channel: NativeCryptoChannel,
  spec: SHAAlgorithmSpec,
): DigestProviderHasher<SHADigestAlgorithm> {
  const response = channel.call<{ readonly hasherId: number }>("hasher_create", {
    algorithm: spec.nativeName,
  });
  const hasherId = response.hasherId;
  let isDisposed = false;

  const hasher: DigestProviderHasher<SHADigestAlgorithm> = {
    algorithm: spec.algorithm,
    byteLength: spec.byteLength,
    get disposed(): boolean {
      return isDisposed;
    },
    update(chunk: Readonly<Uint8Array> | string): DigestProviderHasher<SHADigestAlgorithm> {
      if (isDisposed) {
        throw new TypeError("Hasher has already been disposed");
      }
      const chunkBytes = bytesFromSource(chunk);
      if (chunkBytes.byteLength > 0) {
        channel.callBinary("hasher_update", { hasherId }, chunkBytes);
      }
      return hasher;
    },
    finalize(): Promise<Uint8Array> {
      try {
        if (isDisposed) {
          throw new TypeError("Hasher has already been disposed");
        }
        isDisposed = true;
        return Promise.resolve(channel.callBinary("hasher_finalize", { hasherId }));
      } catch (error: unknown) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      channel.call("hasher_dispose", { hasherId });
    },
  };

  return hasher;
}

function createSHADigestProvider(spec: SHAAlgorithmSpec): DigestProvider<SHADigestAlgorithm> {
  return {
    algorithm: spec.algorithm,
    byteLength: spec.byteLength,
    createHasher(): DigestProviderHasher<SHADigestAlgorithm> {
      return createNativeSHAHasher(requireNativeCryptoDigestChannel(), spec);
    },
    digestBytes(bytes: Readonly<Uint8Array>): Uint8Array {
      return requireNativeCryptoDigestChannel().callBinary(
        "digest",
        { algorithm: spec.nativeName },
        bytes,
      );
    },
  };
}

/**
 * Digest providers for the SHA family (`sha-1`, `sha-256`, `sha-384`,
 * `sha-512`).
 */
export const SHA_DIGEST_PROVIDERS: readonly DigestProvider<SHADigestAlgorithm>[] = SHA_SPECS.map(
  (spec) => createSHADigestProvider(spec),
);
