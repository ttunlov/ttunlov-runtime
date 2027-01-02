/**
 * `ttunlov:crypto/_internal/keys`: Opaque native key handle registry, key
 * import/export bridge helpers, and disposable key pair container for
 * `ttunlov:crypto/*` modules. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type { Disposable } from "ttunlov:shared/types";
import { requireNativeCryptoCiphersChannel } from "ttunlov:crypto/_internal/channels";

export interface ImportedKeyMetadata {
  readonly id: number;
  readonly algorithm: {
    readonly length?: number;
    readonly modulusLength?: number;
  };
}

const keyHandleIdentifiers = new WeakMap<object, number>();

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
export function exportKeyBytes(keyId: number, format: "raw" | "pkcs8" | "spki"): Uint8Array {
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
  keyBytes: Readonly<Uint8Array>,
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
