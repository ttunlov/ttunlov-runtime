/**
 * Native Rust digest channel factories shared by `ttunlov:crypto/digest/sha`
 * and `ttunlov:crypto/digest/md5`. Not part of the public API surface.
 *
 * @module ttunlov:crypto/digest/_internal/native
 * @internal
 */

import type {
  DigestFunction,
  Hasher,
  HasherFactory,
  SyncDigestFunction,
} from "ttunlov:crypto/digest/types";
import { requireNativeCryptoDigestChannel } from "ttunlov:crypto/_internal/channels";
import {
  createDigestFunction,
  createManagedHasher,
  createSyncDigestFunction,
} from "ttunlov:crypto/digest/_internal/hasher";

/** Canonical native digest identifier accepted by `ttunlov_crypto_digest`. */
export type NativeDigestName = "MD5" | "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";

function digestNativeBytes(nativeName: NativeDigestName, bytes: Readonly<Uint8Array>): Uint8Array {
  return requireNativeCryptoDigestChannel().callBinary("digest", { algorithm: nativeName }, bytes);
}

/**
 * Creates a {@link HasherFactory} backed by `ttunlov_crypto_digest`.
 */
export function createNativeHasherFactory(
  nativeName: NativeDigestName,
  byteLength: number,
): HasherFactory {
  return (): Hasher => {
    const channel = requireNativeCryptoDigestChannel();
    const response = channel.call<{ readonly hasherId: number }>("hasher_create", {
      algorithm: nativeName,
    });
    const hasherId = response.hasherId;
    return createManagedHasher(byteLength, {
      update(chunkBytes: Readonly<Uint8Array>): void {
        channel.callBinary("hasher_update", { hasherId }, chunkBytes);
      },
      finalize(): Uint8Array {
        return channel.callBinary("hasher_finalize", { hasherId });
      },
      dispose(): void {
        channel.call("hasher_dispose", { hasherId });
      },
    });
  };
}

/**
 * Creates a synchronous native {@link SyncDigestFunction}.
 */
export function createNativeSyncDigestFunction(
  name: string,
  nativeName: NativeDigestName,
  byteLength: number,
  blockByteLength: number,
): SyncDigestFunction {
  return createSyncDigestFunction({ name, byteLength, blockByteLength, isNative: true }, (bytes) =>
    digestNativeBytes(nativeName, bytes),
  );
}

/**
 * Creates an asynchronous native {@link DigestFunction}.
 */
export function createNativeDigestFunction(
  name: string,
  nativeName: NativeDigestName,
  byteLength: number,
  blockByteLength: number,
): DigestFunction {
  const hasherFactory = createNativeHasherFactory(nativeName, byteLength);
  return createDigestFunction(
    { name, byteLength, blockByteLength, isNative: true },
    hasherFactory,
    (bytes) => digestNativeBytes(nativeName, bytes),
  );
}
