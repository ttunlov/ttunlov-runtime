/* oxlint-disable max-lines */
/**
 * Web Cryptography API (`crypto`, `SubtleCrypto`, and `CryptoKey`) backed
 * by the native Rust cryptography bridge over JSON RPC.
 *
 * @module ttunlov:web/crypto
 * @internal
 */

import { bytesFromSource } from "ttunlov:bytes/buffer";
import { encodeBytes } from "ttunlov:encoding/hex";

const MAXIMUM_RANDOM_VALUES_BYTE_LENGTH = 65_536;

/** Native host bridge contract for Web Crypto RPC calls. */
export interface WebCryptoNativeBridge {
  crypto_ciphers_binary_call(
    op: string,
    payloadJSON: string,
    inputBytes?: ArrayBuffer | ArrayBufferView,
  ): ArrayBuffer;
  crypto_ciphers_call(op: string, payloadJSON: string): string;
  crypto_digest_binary_call(
    op: string,
    payloadJSON: string,
    inputBytes?: ArrayBuffer | ArrayBufferView,
  ): ArrayBuffer;
  crypto_digest_call(op: string, payloadJSON: string): string;
  crypto_random_binary_call(
    op: string,
    payloadJSON: string,
    inputBytes?: ArrayBuffer | ArrayBufferView,
  ): ArrayBuffer;
  crypto_random_call(op: string, payloadJSON: string): string;
}

interface CryptoKeyMetadata {
  readonly algorithm: KeyAlgorithm;
  readonly extractable: boolean;
  readonly id: number;
  readonly type: KeyType;
  readonly usages: readonly KeyUsage[];
}

interface CryptoKeyResponse {
  key: CryptoKeyMetadata;
}

interface CryptoKeyPairResponse {
  privateKey: CryptoKeyMetadata;
  publicKey: CryptoKeyMetadata;
}

interface GenerateKeyResponse {
  key?: CryptoKeyMetadata;
  keyPair?: CryptoKeyPairResponse;
}

interface VerifySignatureResponse {
  valid: boolean;
}

interface CryptoGlobalTarget {
  crypto: unknown;
  CryptoKey: unknown;
}

const BUFFER_ALGORITHM_FIELDS = new Set<string>([
  "iv",
  "additionalData",
  "counter",
  "salt",
  "info",
  "label",
]);

const cryptoKeyIds = new WeakMap<object, number>();

function CryptoKeyConstructor(): never {
  throw new TypeError("Illegal constructor");
}

function encodeBufferSourceToHex(bufferSource: unknown): string {
  if (bufferSource === undefined || bufferSource === null) {
    return "";
  }
  if (!(bufferSource instanceof ArrayBuffer) && !ArrayBuffer.isView(bufferSource)) {
    throw new TypeError("Expected BufferSource");
  }
  return encodeBytes(bytesFromSource(bufferSource));
}

function getCryptoKeyId(candidate: unknown): number | undefined {
  if (candidate === null || typeof candidate !== "object") {
    return undefined;
  }
  return cryptoKeyIds.get(candidate);
}

function requireKeyId(key: unknown): number {
  const keyId = getCryptoKeyId(key);
  if (keyId === undefined) {
    throw new TypeError("Expected CryptoKey");
  }
  return keyId;
}

function isIntegerTypedArray(candidate: unknown): candidate is ArrayBufferView {
  return (
    candidate instanceof Int8Array ||
    candidate instanceof Uint8Array ||
    candidate instanceof Uint8ClampedArray ||
    candidate instanceof Int16Array ||
    candidate instanceof Uint16Array ||
    candidate instanceof Int32Array ||
    candidate instanceof Uint32Array ||
    candidate instanceof BigInt64Array ||
    candidate instanceof BigUint64Array
  );
}

function serializeHashField(fieldValue: unknown): unknown {
  if (typeof fieldValue === "string") {
    return fieldValue;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- reads optional name field from hash algorithm object
  const hashAlgorithm = fieldValue as { name?: string } | null | undefined;
  if (hashAlgorithm && hashAlgorithm.name !== undefined && hashAlgorithm.name.length > 0) {
    return hashAlgorithm.name;
  }
  return fieldValue;
}

function serializeAlgorithm(algorithm: unknown): unknown {
  if (typeof algorithm === "string" || algorithm === null || typeof algorithm !== "object") {
    return algorithm;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- serializes arbitrary SubtleCrypto algorithm dictionary keys
  const algorithmRecord = algorithm as Record<string, unknown>;
  const serializedAlgorithm: Record<string, unknown> = {};
  const fieldNames = Object.keys(algorithmRecord);

  for (let fieldIndex = 0; fieldIndex < fieldNames.length; fieldIndex += 1) {
    const fieldName = fieldNames[fieldIndex];
    if (fieldName === undefined) {
      continue;
    }
    const fieldValue = algorithmRecord[fieldName];
    if (BUFFER_ALGORITHM_FIELDS.has(fieldName)) {
      serializedAlgorithm[fieldName] = encodeBufferSourceToHex(fieldValue);
    } else if (fieldName === "public" && getCryptoKeyId(fieldValue) !== undefined) {
      serializedAlgorithm["publicKeyId"] = getCryptoKeyId(fieldValue);
    } else if (fieldName === "hash") {
      serializedAlgorithm["hash"] = serializeHashField(fieldValue);
    } else if (fieldName === "publicExponent") {
      // The native backend always uses the standard RSA public exponent 65537.
    } else {
      serializedAlgorithm[fieldName] = fieldValue;
    }
  }
  return serializedAlgorithm;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- KeyAlgorithm is a Web IDL dictionary type
function wrapKeyMetadata(metadata: CryptoKeyMetadata): globalThis.CryptoKey {
  const rawPrototype: unknown = CryptoKeyConstructor.prototype;
  const cryptoKeyPrototype = typeof rawPrototype === "object" ? rawPrototype : null;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- creates CryptoKey backing object from prototype
  const cryptoKeyObject = Object.create(cryptoKeyPrototype) as Record<string, unknown>;
  cryptoKeyIds.set(cryptoKeyObject, metadata.id);
  Object.defineProperty(cryptoKeyObject, "type", { value: metadata.type, enumerable: true });
  Object.defineProperty(cryptoKeyObject, "extractable", {
    value: metadata.extractable,
    enumerable: true,
  });
  Object.defineProperty(cryptoKeyObject, "algorithm", {
    value: metadata.algorithm,
    enumerable: true,
  });
  Object.defineProperty(cryptoKeyObject, "usages", {
    value: Object.freeze(metadata.usages.slice()),
    enumerable: true,
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wraps backing object as ambient CryptoKey
  return cryptoKeyObject as unknown as globalThis.CryptoKey;
}

function createSubtleKeyManagement(
  cryptoHostChannel: Readonly<__TtunlovHostChannel>,
): Record<string, unknown> {
  return {
    generateKey: (
      algorithm: AlgorithmIdentifier,
      extractable: boolean,
      keyUsages: readonly KeyUsage[],
    ): Promise<globalThis.CryptoKey | CryptoKeyPair> =>
      $ttunlov_run_async(() => {
        const rpcResponse = cryptoHostChannel.call<GenerateKeyResponse>("generate_key", {
          algorithm: serializeAlgorithm(algorithm),
          extractable,
          usages: Array.from(keyUsages),
        });
        if (rpcResponse.keyPair) {
          return {
            publicKey: wrapKeyMetadata(rpcResponse.keyPair.publicKey),
            privateKey: wrapKeyMetadata(rpcResponse.keyPair.privateKey),
          };
        }
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- non-keyPair generate_key response always includes key
        return wrapKeyMetadata(rpcResponse.key as CryptoKeyMetadata);
      }),

    importKey: (
      format: KeyFormat,
      keyData: JsonWebKey | BufferSource,
      algorithm: AlgorithmIdentifier,
      extractable: boolean,
      keyUsages: readonly KeyUsage[],
    ): Promise<globalThis.CryptoKey> =>
      $ttunlov_run_async(() => {
        const basePayload: Record<string, unknown> = {
          format,
          algorithm: serializeAlgorithm(algorithm),
          extractable,
          usages: Array.from(keyUsages),
          ...(format === "jwk" ? { jwk: keyData } : {}),
        };
        const inputBytes =
          format === "jwk"
            ? undefined
            : // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- non-jwk importKey calls supply BufferSource
              $ttunlov_bytes_from_source(keyData as BufferSource);
        return wrapKeyMetadata(
          cryptoHostChannel.callBinaryJSON<CryptoKeyResponse>("import_key", basePayload, inputBytes)
            .key,
        );
      }),

    exportKey: (format: KeyFormat, key: globalThis.CryptoKey): Promise<JsonWebKey | ArrayBuffer> =>
      $ttunlov_run_async(() => {
        const payload = {
          format,
          keyId: requireKeyId(key),
        };
        if (format === "jwk") {
          return cryptoHostChannel.callBinaryJSON<JsonWebKey>("export_key", payload);
        }
        return cryptoHostChannel.callBinary("export_key", payload).buffer;
      }),

    deriveBits: (
      algorithm: AlgorithmIdentifier,
      baseKey: globalThis.CryptoKey,
      length?: number | null,
    ): Promise<ArrayBuffer> =>
      $ttunlov_run_async(() => {
        const payload: Record<string, unknown> = {
          algorithm: serializeAlgorithm(algorithm),
          keyId: requireKeyId(baseKey),
        };
        if (length !== undefined && length !== null) {
          payload["length"] = length;
        }
        return cryptoHostChannel.callBinary("derive_bits", payload).buffer;
      }),

    deriveKey: (
      algorithm: AlgorithmIdentifier,
      baseKey: globalThis.CryptoKey,
      derivedKeyType: AlgorithmIdentifier,
      extractable: boolean,
      keyUsages: readonly KeyUsage[],
    ): Promise<globalThis.CryptoKey> =>
      $ttunlov_run_async(() =>
        wrapKeyMetadata(
          cryptoHostChannel.call<CryptoKeyResponse>("derive_key", {
            algorithm: serializeAlgorithm(algorithm),
            keyId: requireKeyId(baseKey),
            derivedKeyType: serializeAlgorithm(derivedKeyType),
            extractable,
            usages: Array.from(keyUsages),
          }).key,
        ),
      ),
  };
}

function createSubtleKeyWrapping(
  cryptoHostChannel: Readonly<__TtunlovHostChannel>,
): Record<string, unknown> {
  return {
    wrapKey: (
      format: KeyFormat,
      key: globalThis.CryptoKey,
      wrappingKey: globalThis.CryptoKey,
      wrapAlgorithm: AlgorithmIdentifier,
    ): Promise<ArrayBuffer> =>
      $ttunlov_run_async(
        () =>
          cryptoHostChannel.callBinary("wrap_key", {
            format,
            keyId: requireKeyId(key),
            wrappingKeyId: requireKeyId(wrappingKey),
            wrapAlgorithm: serializeAlgorithm(wrapAlgorithm),
          }).buffer,
      ),

    unwrapKey: (
      format: KeyFormat,
      wrappedKey: BufferSource,
      unwrappingKey: globalThis.CryptoKey,
      unwrapAlgorithm: AlgorithmIdentifier,
      unwrappedKeyAlgorithm: AlgorithmIdentifier,
      extractable: boolean,
      keyUsages: readonly KeyUsage[],
    ): Promise<globalThis.CryptoKey> =>
      $ttunlov_run_async(() =>
        wrapKeyMetadata(
          cryptoHostChannel.callBinaryJSON<CryptoKeyResponse>(
            "unwrap_key",
            {
              format,
              unwrappingKeyId: requireKeyId(unwrappingKey),
              unwrapAlgorithm: serializeAlgorithm(unwrapAlgorithm),
              unwrappedKeyAlgorithm: serializeAlgorithm(unwrappedKeyAlgorithm),
              extractable,
              usages: Array.from(keyUsages),
            },
            $ttunlov_bytes_from_source(wrappedKey),
          ).key,
        ),
      ),
  };
}

function createSubtleCipherOperations(
  cryptoDigestChannel: Readonly<__TtunlovHostChannel>,
  cryptoCiphersChannel: Readonly<__TtunlovHostChannel>,
): Record<string, unknown> {
  return {
    digest: (algorithm: AlgorithmIdentifier, data: BufferSource): Promise<ArrayBuffer> =>
      $ttunlov_run_async(
        () =>
          cryptoDigestChannel.callBinary(
            "digest",
            { algorithm: serializeAlgorithm(algorithm) },
            $ttunlov_bytes_from_source(data),
          ).buffer,
      ),

    encrypt: (
      algorithm: AlgorithmIdentifier,
      key: globalThis.CryptoKey,
      data: BufferSource,
    ): Promise<ArrayBuffer> =>
      $ttunlov_run_async(
        () =>
          cryptoCiphersChannel.callBinary(
            "encrypt",
            {
              algorithm: serializeAlgorithm(algorithm),
              keyId: requireKeyId(key),
            },
            $ttunlov_bytes_from_source(data),
          ).buffer,
      ),

    decrypt: (
      algorithm: AlgorithmIdentifier,
      key: globalThis.CryptoKey,
      data: BufferSource,
    ): Promise<ArrayBuffer> =>
      $ttunlov_run_async(
        () =>
          cryptoCiphersChannel.callBinary(
            "decrypt",
            {
              algorithm: serializeAlgorithm(algorithm),
              keyId: requireKeyId(key),
            },
            $ttunlov_bytes_from_source(data),
          ).buffer,
      ),

    sign: (
      algorithm: AlgorithmIdentifier,
      key: globalThis.CryptoKey,
      data: BufferSource,
    ): Promise<ArrayBuffer> =>
      $ttunlov_run_async(
        () =>
          cryptoCiphersChannel.callBinary(
            "sign",
            {
              algorithm: serializeAlgorithm(algorithm),
              keyId: requireKeyId(key),
            },
            $ttunlov_bytes_from_source(data),
          ).buffer,
      ),

    verify: (
      algorithm: AlgorithmIdentifier,
      key: globalThis.CryptoKey,
      signature: BufferSource,
      data: BufferSource,
    ): Promise<boolean> =>
      $ttunlov_run_async(
        () =>
          cryptoCiphersChannel.callBinaryJSON<VerifySignatureResponse>(
            "verify",
            {
              algorithm: serializeAlgorithm(algorithm),
              keyId: requireKeyId(key),
              signature: encodeBufferSourceToHex(signature),
            },
            $ttunlov_bytes_from_source(data),
          ).valid,
      ),
  };
}

/**
 * Installs `CryptoKey` and `crypto` onto `globalThis`.
 *
 * @param __native Native host bridge implementing `crypto_random`, `crypto_digest`, and `crypto_ciphers` RPCs.
 */
export function installCrypto(__native: Readonly<WebCryptoNativeBridge>): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bridges typed WebCryptoNativeBridge to generic host channel binding
  const nativeBindings = __native as unknown as Readonly<Record<string, unknown>>;
  const cryptoRandomChannel = $ttunlov_bind_host_channel(nativeBindings, "crypto_random", {
    defaultErrorName: "OperationError",
  });
  const cryptoDigestChannel = $ttunlov_bind_host_channel(nativeBindings, "crypto_digest", {
    defaultErrorName: "OperationError",
  });
  const cryptoCiphersChannel = $ttunlov_bind_host_channel(nativeBindings, "crypto_ciphers", {
    defaultErrorName: "OperationError",
  });

  const subtle: Record<string, unknown> = {
    ...createSubtleKeyManagement(cryptoCiphersChannel),
    ...createSubtleKeyWrapping(cryptoCiphersChannel),
    ...createSubtleCipherOperations(cryptoDigestChannel, cryptoCiphersChannel),
  };

  const cryptoObject = {
    get subtle(): Record<string, unknown> {
      return subtle;
    },

    getRandomValues<T extends ArrayBufferView>(array: T): T {
      if (!isIntegerTypedArray(array)) {
        throw new DOMException(
          "getRandomValues requires an integer TypedArray",
          "TypeMismatchError",
        );
      }
      if (array.byteLength > MAXIMUM_RANDOM_VALUES_BYTE_LENGTH) {
        throw new DOMException(
          "getRandomValues byteLength exceeds " + String(MAXIMUM_RANDOM_VALUES_BYTE_LENGTH),
          "QuotaExceededError",
        );
      }
      const randomBytes = cryptoRandomChannel.callBinary("get_random_values", {
        length: array.byteLength,
      });
      const targetView = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
      targetView.set(randomBytes);
      return array;
    },

    randomUUID(): `${string}-${string}-${string}-${string}-${string}` {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native random_uuid always returns canonical UUIDv4 string
      return cryptoRandomChannel.call<{ readonly uuid: string }>("random_uuid")
        .uuid as `${string}-${string}-${string}-${string}-${string}`;
    },
  };

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs Crypto globals onto globalThis
  const globalTarget = globalThis as unknown as CryptoGlobalTarget;
  globalTarget.CryptoKey = CryptoKeyConstructor;
  globalTarget.crypto = cryptoObject;
}
