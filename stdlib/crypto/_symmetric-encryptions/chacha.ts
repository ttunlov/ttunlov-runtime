/**
 * `ttunlov:crypto/_symmetric-encryptions/chacha`: Native ChaCha family
 * symmetric encryption provider (`chacha20-poly1305`). Not part of the public
 * API surface.
 *
 * @module
 * @internal
 */

import type {
  SymmetricEncryptionProvider,
  SymmetricKeyRecord,
} from "ttunlov:crypto/_symmetric-encryptions/types";
import { requireNativeCryptoCiphersChannel } from "ttunlov:crypto/_internal/channels";
import { importKeyBytes, importKeyJWK } from "ttunlov:crypto/_internal/keys";
import { encodeBytes } from "ttunlov:encoding/hex";

const CHACHA20_KEY_LENGTH_BITS = 256;
const CHACHA_ALLOWED_USAGES: readonly string[] = ["encrypt", "decrypt", "wrapKey", "unwrapKey"];

export type ChaChaSymmetricAlgorithm = "chacha20-poly1305";

function serializeChaChaParameters(parameters: unknown): Record<string, unknown> {
  if (typeof parameters !== "object" || parameters === null) {
    throw new TypeError("ChaCha20-Poly1305 requires an initializationVector Uint8Array");
  }
  const initializationVector: unknown = Reflect.get(parameters, "initializationVector");
  if (!(initializationVector instanceof Uint8Array)) {
    throw new TypeError("ChaCha20-Poly1305 requires an initializationVector Uint8Array");
  }
  const additionalAuthenticatedData: unknown = Reflect.get(
    parameters,
    "additionalAuthenticatedData",
  );
  return {
    name: "ChaCha20-Poly1305",
    iv: encodeBytes(initializationVector),
    ...(additionalAuthenticatedData instanceof Uint8Array
      ? { additionalData: encodeBytes(additionalAuthenticatedData) }
      : {}),
  };
}

/**
 * Symmetric encryption provider for `chacha20-poly1305`.
 */
export const CHACHA_ENCRYPTION_PROVIDER: SymmetricEncryptionProvider<ChaChaSymmetricAlgorithm> = {
  algorithm: "chacha20-poly1305",
  nativeAlgorithmName: "ChaCha20-Poly1305",
  allowedUsages: CHACHA_ALLOWED_USAGES,
  supportsCipherOperations: true,
  supportsKeyWrap: false,
  generateKey(_keyLengthBits: number | undefined, isExtractable: boolean): SymmetricKeyRecord {
    const response = requireNativeCryptoCiphersChannel().call<{
      readonly key: { readonly id: number };
    }>("generate_key", {
      algorithm: { name: "ChaCha20-Poly1305" },
      extractable: isExtractable,
      usages: CHACHA_ALLOWED_USAGES,
    });
    return { id: response.key.id, keyLengthBits: CHACHA20_KEY_LENGTH_BITS };
  },
  importRawKey(rawKey: Readonly<Uint8Array>, isExtractable: boolean): SymmetricKeyRecord {
    const imported = importKeyBytes(
      "raw",
      rawKey,
      { name: "ChaCha20-Poly1305" },
      isExtractable,
      CHACHA_ALLOWED_USAGES,
    );
    return { id: imported.id, keyLengthBits: CHACHA20_KEY_LENGTH_BITS };
  },
  importJWKKey(jwk: Readonly<Record<string, unknown>>, isExtractable: boolean): SymmetricKeyRecord {
    const imported = importKeyJWK(
      jwk,
      { name: "ChaCha20-Poly1305" },
      isExtractable,
      CHACHA_ALLOWED_USAGES,
    );
    return { id: imported.id, keyLengthBits: CHACHA20_KEY_LENGTH_BITS };
  },
  encrypt(keyId: number, parameters: unknown, plaintext: Readonly<Uint8Array>): Uint8Array {
    return requireNativeCryptoCiphersChannel().callBinary(
      "encrypt",
      { algorithm: serializeChaChaParameters(parameters), keyId },
      plaintext,
    );
  },
  decrypt(keyId: number, parameters: unknown, ciphertext: Readonly<Uint8Array>): Uint8Array {
    return requireNativeCryptoCiphersChannel().callBinary(
      "decrypt",
      { algorithm: serializeChaChaParameters(parameters), keyId },
      ciphertext,
    );
  },
};
