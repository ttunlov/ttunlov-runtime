/**
 * Shared internal factories for native Diffie-Hellman key agreement and key
 * management. Not part of the public API surface.
 *
 * @module ttunlov:crypto/exchange/_internal/operations
 * @internal
 */

import type {
  DeriveSharedSecretFunction,
  DeriveSharedSecretOptions,
  ExchangeKeyOptions,
  ExchangeKeyPair,
  ExchangePrivateKey,
  ExchangePublicKey,
  ExportExchangePrivateKeyJWKFunction,
  ExportExchangePrivateKeyPKCS8Function,
  ExportExchangePublicKeyJWKFunction,
  ExportExchangePublicKeyRawFunction,
  ExportExchangePublicKeySPKIFunction,
  GenerateExchangeKeyPairFunction,
  ImportExchangePrivateKeyJWKFunction,
  ImportExchangePrivateKeyPKCS8Function,
  ImportExchangePublicKeyJWKFunction,
  ImportExchangePublicKeyRawFunction,
  ImportExchangePublicKeySPKIFunction,
} from "ttunlov:crypto/exchange/types";
import { requireNativeCryptoCiphersChannel } from "ttunlov:crypto/_internal/channels";
import {
  createDisposableKeyPair,
  exportKeyBytes,
  exportKeyJWK,
  importKeyBytes,
  importKeyJWK,
  registerKeyHandle,
  releaseNativeKey,
  requireKeyId,
} from "ttunlov:crypto/_internal/keys";

const BITS_PER_BYTE = 8;

interface TaggedExchangePrivateKey extends ExchangePrivateKey {
  readonly [Symbol.toStringTag]: string;
}

interface TaggedExchangePublicKey extends ExchangePublicKey {
  readonly [Symbol.toStringTag]: string;
}

function createPrivateKeyHandle<Key extends TaggedExchangePrivateKey>(
  keyId: number,
  tag: Key[typeof Symbol.toStringTag],
  isExtractable: boolean,
  extraFields?: Readonly<Record<string, unknown>>,
): Key {
  let isDisposed = false;
  const handle = {
    ...extraFields,
    [Symbol.toStringTag]: tag,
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- branded handle constructed with exact runtime tag and extraFields
  return handle as unknown as Key;
}

function createPublicKeyHandle<Key extends TaggedExchangePublicKey>(
  keyId: number,
  tag: Key[typeof Symbol.toStringTag],
  extraFields?: Readonly<Record<string, unknown>>,
): Key {
  let isDisposed = false;
  const handle = {
    ...extraFields,
    [Symbol.toStringTag]: tag,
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- branded handle constructed with exact runtime tag and extraFields
  return handle as unknown as Key;
}

function requireTaggedKeyId<
  Key extends { readonly [Symbol.toStringTag]: string; readonly disposed: boolean },
>(key: Key, expectedTag: Key[typeof Symbol.toStringTag]): number {
  if (typeof key !== "object" || key === null || key[Symbol.toStringTag] !== expectedTag) {
    throw new TypeError(`Expected ${expectedTag} handle`);
  }
  return requireKeyId(key, expectedTag);
}

/** Creates a key agreement key pair generator function. */
export function createExchangeKeyPairGenerator<
  PrivateKey extends TaggedExchangePrivateKey,
  PublicKey extends TaggedExchangePublicKey,
>(
  privateTag: PrivateKey[typeof Symbol.toStringTag],
  publicTag: PublicKey[typeof Symbol.toStringTag],
  algorithm: Readonly<Record<string, unknown>>,
  extraFields?: Readonly<Record<string, unknown>>,
): GenerateExchangeKeyPairFunction<PrivateKey, PublicKey> {
  return (options?: ExchangeKeyOptions): Promise<ExchangeKeyPair<PrivateKey, PublicKey>> => {
    try {
      const isExtractable = options?.isExtractable ?? false;
      const response = requireNativeCryptoCiphersChannel().call<{
        readonly keyPair: {
          readonly privateKey: { readonly id: number };
          readonly publicKey: { readonly id: number };
        };
      }>("generate_key", {
        algorithm,
        extractable: isExtractable,
        usages: ["deriveBits"],
      });
      return Promise.resolve(
        createDisposableKeyPair(
          createPrivateKeyHandle<PrivateKey>(
            response.keyPair.privateKey.id,
            privateTag,
            isExtractable,
            extraFields,
          ),
          createPublicKeyHandle<PublicKey>(response.keyPair.publicKey.id, publicTag, extraFields),
        ),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a PKCS#8 DER private key importer function. */
export function createExchangePrivateKeyPKCS8Importer<Key extends TaggedExchangePrivateKey>(
  tag: Key[typeof Symbol.toStringTag],
  algorithm: Readonly<Record<string, unknown>>,
  extraFields?: Readonly<Record<string, unknown>>,
): ImportExchangePrivateKeyPKCS8Function<Key> {
  return (pkcs8DER: Readonly<Uint8Array>, options?: ExchangeKeyOptions): Promise<Key> => {
    try {
      const isExtractable = options?.isExtractable ?? false;
      const imported = importKeyBytes("pkcs8", pkcs8DER, algorithm, isExtractable, ["deriveBits"]);
      return Promise.resolve(
        createPrivateKeyHandle<Key>(imported.id, tag, isExtractable, extraFields),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a JWK private key importer function. */
export function createExchangePrivateKeyJWKImporter<Key extends TaggedExchangePrivateKey>(
  tag: Key[typeof Symbol.toStringTag],
  algorithm: Readonly<Record<string, unknown>>,
  extraFields?: Readonly<Record<string, unknown>>,
): ImportExchangePrivateKeyJWKFunction<Key> {
  return (jwk: Readonly<Record<string, unknown>>, options?: ExchangeKeyOptions): Promise<Key> => {
    try {
      const isExtractable = options?.isExtractable ?? false;
      const imported = importKeyJWK(jwk, algorithm, isExtractable, ["deriveBits"]);
      return Promise.resolve(
        createPrivateKeyHandle<Key>(imported.id, tag, isExtractable, extraFields),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates an SPKI DER public key importer function. */
export function createExchangePublicKeySPKIImporter<Key extends TaggedExchangePublicKey>(
  tag: Key[typeof Symbol.toStringTag],
  algorithm: Readonly<Record<string, unknown>>,
  extraFields?: Readonly<Record<string, unknown>>,
): ImportExchangePublicKeySPKIFunction<Key> {
  return (spkiDER: Readonly<Uint8Array>): Promise<Key> => {
    try {
      const imported = importKeyBytes("spki", spkiDER, algorithm, true, []);
      return Promise.resolve(createPublicKeyHandle<Key>(imported.id, tag, extraFields));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a raw public key importer function. */
export function createExchangePublicKeyRawImporter<Key extends TaggedExchangePublicKey>(
  tag: Key[typeof Symbol.toStringTag],
  algorithm: Readonly<Record<string, unknown>>,
  extraFields?: Readonly<Record<string, unknown>>,
): ImportExchangePublicKeyRawFunction<Key> {
  return (rawPublicKey: Readonly<Uint8Array>): Promise<Key> => {
    try {
      const imported = importKeyBytes("raw", rawPublicKey, algorithm, true, []);
      return Promise.resolve(createPublicKeyHandle<Key>(imported.id, tag, extraFields));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a JWK public key importer function. */
export function createExchangePublicKeyJWKImporter<Key extends TaggedExchangePublicKey>(
  tag: Key[typeof Symbol.toStringTag],
  algorithm: Readonly<Record<string, unknown>>,
  extraFields?: Readonly<Record<string, unknown>>,
): ImportExchangePublicKeyJWKFunction<Key> {
  return (jwk: Readonly<Record<string, unknown>>): Promise<Key> => {
    try {
      const imported = importKeyJWK(jwk, algorithm, true, []);
      return Promise.resolve(createPublicKeyHandle<Key>(imported.id, tag, extraFields));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a PKCS#8 DER private key exporter function. */
export function createExchangePrivateKeyPKCS8Exporter<
  Key extends ExchangePrivateKey,
>(): ExportExchangePrivateKeyPKCS8Function<Key> {
  return (key: Key): Promise<Uint8Array> => {
    try {
      const keyId = requireKeyId(key, "ExchangePrivateKey");
      return Promise.resolve(exportKeyBytes(keyId, "pkcs8"));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a JWK private key exporter function. */
export function createExchangePrivateKeyJWKExporter<
  Key extends ExchangePrivateKey,
>(): ExportExchangePrivateKeyJWKFunction<Key> {
  return (key: Key): Promise<Record<string, unknown>> => {
    try {
      const keyId = requireKeyId(key, "ExchangePrivateKey");
      return Promise.resolve(exportKeyJWK(keyId));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates an SPKI DER public key exporter function. */
export function createExchangePublicKeySPKIExporter<
  Key extends ExchangePublicKey,
>(): ExportExchangePublicKeySPKIFunction<Key> {
  return (key: Key): Promise<Uint8Array> => {
    try {
      const keyId = requireKeyId(key, "ExchangePublicKey");
      return Promise.resolve(exportKeyBytes(keyId, "spki"));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a raw public key exporter function. */
export function createExchangePublicKeyRawExporter<
  Key extends ExchangePublicKey,
>(): ExportExchangePublicKeyRawFunction<Key> {
  return (key: Key): Promise<Uint8Array> => {
    try {
      const keyId = requireKeyId(key, "ExchangePublicKey");
      return Promise.resolve(exportKeyBytes(keyId, "raw"));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a JWK public key exporter function. */
export function createExchangePublicKeyJWKExporter<
  Key extends ExchangePublicKey,
>(): ExportExchangePublicKeyJWKFunction<Key> {
  return (key: Key): Promise<Record<string, unknown>> => {
    try {
      const keyId = requireKeyId(key, "ExchangePublicKey");
      return Promise.resolve(exportKeyJWK(keyId));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a shared-secret derivation function for a tagged key agreement family. */
export function createSharedSecretDeriver<
  PrivateKey extends TaggedExchangePrivateKey,
  PublicKey extends TaggedExchangePublicKey,
>(
  privateTag: PrivateKey[typeof Symbol.toStringTag],
  publicTag: PublicKey[typeof Symbol.toStringTag],
  nativeName: "X25519" | "ECDH",
  validatePair?: (privateKey: PrivateKey, peerPublicKey: PublicKey) => void,
): DeriveSharedSecretFunction<PrivateKey, PublicKey> {
  return (
    privateKey: PrivateKey,
    peerPublicKey: PublicKey,
    options?: DeriveSharedSecretOptions,
  ): Promise<Uint8Array> => {
    try {
      const privateKeyId = requireTaggedKeyId(privateKey, privateTag);
      const peerPublicKeyId = requireTaggedKeyId(peerPublicKey, publicTag);
      validatePair?.(privateKey, peerPublicKey);
      if (
        options?.outputByteLength !== undefined &&
        (!Number.isInteger(options.outputByteLength) || options.outputByteLength < 1)
      ) {
        throw new RangeError("Expected positive integer outputByteLength");
      }
      return Promise.resolve(
        requireNativeCryptoCiphersChannel().callBinary(
          "derive_bits",
          options?.outputByteLength === undefined
            ? {
                algorithm: { name: nativeName, publicKeyId: peerPublicKeyId },
                keyId: privateKeyId,
              }
            : {
                algorithm: { name: nativeName, publicKeyId: peerPublicKeyId },
                keyId: privateKeyId,
                length: options.outputByteLength * BITS_PER_BYTE,
              },
        ),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}
