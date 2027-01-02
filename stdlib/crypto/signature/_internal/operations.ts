/**
 * Shared internal factories for native digital signature key management,
 * signing, and verification. Not part of the public API surface.
 *
 * @module ttunlov:crypto/signature/_internal/operations
 * @internal
 */

import type { DigestInput } from "ttunlov:crypto/digest/types";
import type {
  ExportSigningKeyJWKFunction,
  ExportSigningKeyPKCS8Function,
  ExportVerifyingKeyJWKFunction,
  ExportVerifyingKeyRawFunction,
  ExportVerifyingKeySPKIFunction,
  GenerateSignatureKeyPairFunction,
  ImportSigningKeyJWKFunction,
  ImportSigningKeyPKCS8Function,
  ImportVerifyingKeyJWKFunction,
  ImportVerifyingKeyRawFunction,
  ImportVerifyingKeySPKIFunction,
  SignatureKeyOptions,
  SignatureKeyPair,
  SigningKey,
  VerifyingKey,
} from "ttunlov:crypto/signature/types";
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
import { readDigestInputBytes } from "ttunlov:crypto/_internal/streams";
import { encodeBytes } from "ttunlov:encoding/hex";

interface TaggedSigningKey extends SigningKey {
  readonly [Symbol.toStringTag]: string;
}

interface TaggedVerifyingKey extends VerifyingKey {
  readonly [Symbol.toStringTag]: string;
}

function createSigningKeyHandle<Key extends TaggedSigningKey>(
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

function createVerifyingKeyHandle<Key extends TaggedVerifyingKey>(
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

/** Creates a signature key pair generator function for a native algorithm. */
export function createSignatureKeyPairGenerator<
  PrivateKey extends TaggedSigningKey,
  PublicKey extends TaggedVerifyingKey,
  Options extends SignatureKeyOptions = SignatureKeyOptions,
>(
  privateTag: PrivateKey[typeof Symbol.toStringTag],
  publicTag: PublicKey[typeof Symbol.toStringTag],
  buildAlgorithm: (options?: Options) => Record<string, unknown>,
  extraFields?: Readonly<Record<string, unknown>>,
): GenerateSignatureKeyPairFunction<PrivateKey, PublicKey, Options> {
  return (options?: Options): Promise<SignatureKeyPair<PrivateKey, PublicKey>> => {
    try {
      const isExtractable = options?.isExtractable ?? false;
      const response = requireNativeCryptoCiphersChannel().call<{
        readonly keyPair: {
          readonly privateKey: { readonly id: number };
          readonly publicKey: { readonly id: number };
        };
      }>("generate_key", {
        algorithm: buildAlgorithm(options),
        extractable: isExtractable,
        usages: ["sign", "verify"],
      });
      return Promise.resolve(
        createDisposableKeyPair(
          createSigningKeyHandle<PrivateKey>(
            response.keyPair.privateKey.id,
            privateTag,
            isExtractable,
            extraFields,
          ),
          createVerifyingKeyHandle<PublicKey>(
            response.keyPair.publicKey.id,
            publicTag,
            extraFields,
          ),
        ),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a PKCS#8 DER signing key importer function. */
export function createSigningKeyPKCS8Importer<
  Key extends TaggedSigningKey,
  Options extends SignatureKeyOptions = SignatureKeyOptions,
>(
  tag: Key[typeof Symbol.toStringTag],
  buildAlgorithm: (options?: Options) => Record<string, unknown>,
  extraFields?: Readonly<Record<string, unknown>>,
): ImportSigningKeyPKCS8Function<Key, Options> {
  return (pkcs8DER: Readonly<Uint8Array>, options?: Options): Promise<Key> => {
    try {
      const isExtractable = options?.isExtractable ?? false;
      const imported = importKeyBytes("pkcs8", pkcs8DER, buildAlgorithm(options), isExtractable, [
        "sign",
      ]);
      return Promise.resolve(
        createSigningKeyHandle<Key>(imported.id, tag, isExtractable, extraFields),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a JWK signing key importer function. */
export function createSigningKeyJWKImporter<
  Key extends TaggedSigningKey,
  Options extends SignatureKeyOptions = SignatureKeyOptions,
>(
  tag: Key[typeof Symbol.toStringTag],
  buildAlgorithm: (options?: Options) => Record<string, unknown>,
  extraFields?: Readonly<Record<string, unknown>>,
): ImportSigningKeyJWKFunction<Key, Options> {
  return (jwk: Readonly<Record<string, unknown>>, options?: Options): Promise<Key> => {
    try {
      const isExtractable = options?.isExtractable ?? false;
      const imported = importKeyJWK(jwk, buildAlgorithm(options), isExtractable, ["sign"]);
      return Promise.resolve(
        createSigningKeyHandle<Key>(imported.id, tag, isExtractable, extraFields),
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates an SPKI DER verifying key importer function. */
export function createVerifyingKeySPKIImporter<Key extends TaggedVerifyingKey, Options = undefined>(
  tag: Key[typeof Symbol.toStringTag],
  buildAlgorithm: (options?: Options) => Record<string, unknown>,
  extraFields?: Readonly<Record<string, unknown>>,
): ImportVerifyingKeySPKIFunction<Key, Options> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- conditional function signature narrowed by caller Options type parameter
  return ((spkiDER: Readonly<Uint8Array>, options?: Options): Promise<Key> => {
    try {
      const imported = importKeyBytes("spki", spkiDER, buildAlgorithm(options), true, ["verify"]);
      return Promise.resolve(createVerifyingKeyHandle<Key>(imported.id, tag, extraFields));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }) as ImportVerifyingKeySPKIFunction<Key, Options>;
}

/** Creates a raw verifying key importer function. */
export function createVerifyingKeyRawImporter<Key extends TaggedVerifyingKey>(
  tag: Key[typeof Symbol.toStringTag],
  algorithm: Readonly<Record<string, unknown>>,
  extraFields?: Readonly<Record<string, unknown>>,
): ImportVerifyingKeyRawFunction<Key> {
  return (rawPublicKey: Readonly<Uint8Array>): Promise<Key> => {
    try {
      const imported = importKeyBytes("raw", rawPublicKey, algorithm, true, ["verify"]);
      return Promise.resolve(createVerifyingKeyHandle<Key>(imported.id, tag, extraFields));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a JWK verifying key importer function. */
export function createVerifyingKeyJWKImporter<Key extends TaggedVerifyingKey, Options = undefined>(
  tag: Key[typeof Symbol.toStringTag],
  buildAlgorithm: (options?: Options) => Record<string, unknown>,
  extraFields?: Readonly<Record<string, unknown>>,
): ImportVerifyingKeyJWKFunction<Key, Options> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- conditional function signature narrowed by caller Options type parameter
  return ((jwk: Readonly<Record<string, unknown>>, options?: Options): Promise<Key> => {
    try {
      const imported = importKeyJWK(jwk, buildAlgorithm(options), true, ["verify"]);
      return Promise.resolve(createVerifyingKeyHandle<Key>(imported.id, tag, extraFields));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }) as ImportVerifyingKeyJWKFunction<Key, Options>;
}

/** Creates a PKCS#8 DER signing key exporter function. */
export function createSigningKeyPKCS8Exporter<
  Key extends SigningKey,
>(): ExportSigningKeyPKCS8Function<Key> {
  return (key: Key): Promise<Uint8Array> => {
    try {
      const keyId = requireKeyId(key, "SigningKey");
      return Promise.resolve(exportKeyBytes(keyId, "pkcs8"));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a JWK signing key exporter function. */
export function createSigningKeyJWKExporter<
  Key extends SigningKey,
>(): ExportSigningKeyJWKFunction<Key> {
  return (key: Key): Promise<Record<string, unknown>> => {
    try {
      const keyId = requireKeyId(key, "SigningKey");
      return Promise.resolve(exportKeyJWK(keyId));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates an SPKI DER verifying key exporter function. */
export function createVerifyingKeySPKIExporter<
  Key extends VerifyingKey,
>(): ExportVerifyingKeySPKIFunction<Key> {
  return (key: Key): Promise<Uint8Array> => {
    try {
      const keyId = requireKeyId(key, "VerifyingKey");
      return Promise.resolve(exportKeyBytes(keyId, "spki"));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a raw verifying key exporter function. */
export function createVerifyingKeyRawExporter<
  Key extends VerifyingKey,
>(): ExportVerifyingKeyRawFunction<Key> {
  return (key: Key): Promise<Uint8Array> => {
    try {
      const keyId = requireKeyId(key, "VerifyingKey");
      return Promise.resolve(exportKeyBytes(keyId, "raw"));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a JWK verifying key exporter function. */
export function createVerifyingKeyJWKExporter<
  Key extends VerifyingKey,
>(): ExportVerifyingKeyJWKFunction<Key> {
  return (key: Key): Promise<Record<string, unknown>> => {
    try {
      const keyId = requireKeyId(key, "VerifyingKey");
      return Promise.resolve(exportKeyJWK(keyId));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

/** Creates a signing function bound to a tagged private key type. */
export function createMessageSigner<Key extends TaggedSigningKey, Options = undefined>(
  tag: Key[typeof Symbol.toStringTag],
  buildAlgorithm: (key: Key, options?: Options) => Record<string, unknown>,
): (privateKey: Key, input: DigestInput, options?: Options) => Promise<Uint8Array> {
  return async (privateKey: Key, input: DigestInput, options?: Options): Promise<Uint8Array> => {
    const keyId = requireTaggedKeyId(privateKey, tag);
    const algorithm = buildAlgorithm(privateKey, options);
    const messageBytes = await readDigestInputBytes(input);
    return requireNativeCryptoCiphersChannel().callBinary(
      "sign",
      { algorithm, keyId },
      messageBytes,
    );
  };
}

/** Creates a signature verification function bound to a tagged public key type. */
export function createMessageVerifier<Key extends TaggedVerifyingKey, Options = undefined>(
  tag: Key[typeof Symbol.toStringTag],
  buildAlgorithm: (key: Key, options?: Options) => Record<string, unknown>,
): (
  publicKey: Key,
  signature: Readonly<Uint8Array>,
  input: DigestInput,
  options?: Options,
) => Promise<boolean> {
  return async (
    publicKey: Key,
    signature: Readonly<Uint8Array>,
    input: DigestInput,
    options?: Options,
  ): Promise<boolean> => {
    const keyId = requireTaggedKeyId(publicKey, tag);
    const algorithm = buildAlgorithm(publicKey, options);
    const messageBytes = await readDigestInputBytes(input);
    const response = requireNativeCryptoCiphersChannel().callBinaryJSON<{
      readonly valid: boolean;
    }>(
      "verify",
      {
        algorithm,
        keyId,
        signature: encodeBytes(signature),
      },
      messageBytes,
    );
    return response.valid;
  };
}
