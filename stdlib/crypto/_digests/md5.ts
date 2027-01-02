/**
 * `ttunlov:crypto/_digests/md5`: Legacy non-cryptographic MD5 digest provider
 * backed by the native Rust `md-5` crate (for UUIDv3 and legacy
 * checksum compatibility). Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type { DigestProvider, DigestProviderHasher } from "ttunlov:crypto/_digests/types";
import type { NativeCryptoChannel } from "ttunlov:crypto/_internal/channels";
import { bytesFromSource } from "ttunlov:bytes/buffer";
import { requireNativeCryptoDigestChannel } from "ttunlov:crypto/_internal/channels";

export type MD5DigestAlgorithm = "md5";

const MD5_BYTE_LENGTH = 16;
const MD5_NATIVE_NAME = "MD5";

function createNativeMD5Hasher(
  channel: NativeCryptoChannel,
): DigestProviderHasher<MD5DigestAlgorithm> {
  const response = channel.call<{ readonly hasherId: number }>("hasher_create", {
    algorithm: MD5_NATIVE_NAME,
  });
  const hasherId = response.hasherId;
  let isDisposed = false;

  const hasher: DigestProviderHasher<MD5DigestAlgorithm> = {
    algorithm: "md5",
    byteLength: MD5_BYTE_LENGTH,
    get disposed(): boolean {
      return isDisposed;
    },
    update(chunk: Readonly<Uint8Array> | string): DigestProviderHasher<MD5DigestAlgorithm> {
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

/**
 * Legacy non-cryptographic MD5 digest provider (`md5`).
 */
export const MD5_DIGEST_PROVIDER: DigestProvider<MD5DigestAlgorithm> = {
  algorithm: "md5",
  byteLength: MD5_BYTE_LENGTH,
  createHasher(): DigestProviderHasher<MD5DigestAlgorithm> {
    return createNativeMD5Hasher(requireNativeCryptoDigestChannel());
  },
  digestBytes(bytes: Readonly<Uint8Array>): Uint8Array {
    return requireNativeCryptoDigestChannel().callBinary(
      "digest",
      { algorithm: MD5_NATIVE_NAME },
      bytes,
    );
  },
};
