/**
 * Authenticated symmetric encryption using `ChaCha20-Poly1305`.
 *
 * @module ttunlov:crypto/symmetric-encryption/chacha20
 */

import type { AESKWKey } from "ttunlov:crypto/symmetric-encryption/aes";
import type {
  ExportSymmetricKeyFunction,
  ExportSymmetricKeyJWKFunction,
  GenerateSymmetricKeyFunction,
  ImportSymmetricKeyFunction,
  ImportSymmetricKeyJWKFunction,
  ImportSymmetricKeyOptions,
  SymmetricDecryptFunction,
  SymmetricEncryptFunction,
  SymmetricKey,
} from "ttunlov:crypto/symmetric-encryption/types";
import {
  createAESKWKeyUnwrapper,
  createSymmetricDecrypter,
  createSymmetricEncrypter,
  createSymmetricKeyExporter,
  createSymmetricKeyGenerator,
  createSymmetricKeyImporter,
  createSymmetricKeyJWKExporter,
  createSymmetricKeyJWKImporter,
} from "ttunlov:crypto/symmetric-encryption/_internal/operations";
import { encodeBytes } from "ttunlov:encoding/hex";

const CHACHA20_KEY_LENGTH_BITS = 256;
const CHACHA20_USAGES: readonly string[] = ["encrypt", "decrypt", "wrapKey", "unwrapKey"];

/** Disposable handle for a 256-bit `ChaCha20-Poly1305` secret key. */
export interface ChaCha20Poly1305Key extends SymmetricKey {
  readonly [Symbol.toStringTag]: "ChaCha20Poly1305Key";
}

/** Parameters for `ChaCha20-Poly1305` encryption and decryption. */
export interface ChaCha20Poly1305Parameters {
  /** Unique 12-byte nonce. */
  readonly initializationVector: Readonly<Uint8Array>;
  /**
   * Optional additional authenticated data.
   *
   * @default `new Uint8Array(0)`
   */
  readonly additionalAuthenticatedData?: Readonly<Uint8Array>;
}

function serializeChaCha20Parameters(
  parameters: ChaCha20Poly1305Parameters,
): Record<string, unknown> {
  if (!(parameters.initializationVector instanceof Uint8Array)) {
    throw new TypeError("ChaCha20-Poly1305 requires an initializationVector Uint8Array");
  }
  return {
    name: "ChaCha20-Poly1305",
    iv: encodeBytes(parameters.initializationVector),
    ...(parameters.additionalAuthenticatedData instanceof Uint8Array
      ? { additionalData: encodeBytes(parameters.additionalAuthenticatedData) }
      : {}),
  };
}

/** Generates a fresh 256-bit `ChaCha20-Poly1305` secret key. @supports native */
export const generateKey: GenerateSymmetricKeyFunction<ChaCha20Poly1305Key> =
  /* @__PURE__ */ createSymmetricKeyGenerator<ChaCha20Poly1305Key>(
    "ChaCha20Poly1305Key",
    () => ({ algorithm: { name: "ChaCha20-Poly1305" }, keyLengthBits: CHACHA20_KEY_LENGTH_BITS }),
    CHACHA20_USAGES,
  );

/** Imports raw 32-byte secret key material as a `ChaCha20-Poly1305` key. @supports native */
export const importKey: ImportSymmetricKeyFunction<ChaCha20Poly1305Key> =
  /* @__PURE__ */ createSymmetricKeyImporter<ChaCha20Poly1305Key>(
    "ChaCha20Poly1305Key",
    "ChaCha20-Poly1305",
    CHACHA20_USAGES,
    CHACHA20_KEY_LENGTH_BITS,
  );

/** Imports a JWK as a `ChaCha20-Poly1305` key. @supports native */
export const importKeyJWK: ImportSymmetricKeyJWKFunction<ChaCha20Poly1305Key> =
  /* @__PURE__ */ createSymmetricKeyJWKImporter<ChaCha20Poly1305Key>(
    "ChaCha20Poly1305Key",
    "ChaCha20-Poly1305",
    CHACHA20_USAGES,
    CHACHA20_KEY_LENGTH_BITS,
  );

/** Unwraps a `ChaCha20-Poly1305` key wrapped with `AES-KW`. @supports native */
export const unwrapKey: (
  wrappingKey: AESKWKey,
  wrappedKeyBytes: Readonly<Uint8Array>,
  options?: ImportSymmetricKeyOptions,
) => Promise<ChaCha20Poly1305Key> = /* @__PURE__ */ createAESKWKeyUnwrapper<
  AESKWKey,
  ChaCha20Poly1305Key
>(
  "AESKWKey",
  "ChaCha20Poly1305Key",
  "ChaCha20-Poly1305",
  CHACHA20_USAGES,
  CHACHA20_KEY_LENGTH_BITS,
);

/** Exports an extractable `ChaCha20-Poly1305` key as raw bytes. @supports native */
export const exportKey: ExportSymmetricKeyFunction<ChaCha20Poly1305Key> =
  /* @__PURE__ */ createSymmetricKeyExporter<ChaCha20Poly1305Key>();

/** Exports an extractable `ChaCha20-Poly1305` key as a JWK object. @supports native */
export const exportKeyJWK: ExportSymmetricKeyJWKFunction<ChaCha20Poly1305Key> =
  /* @__PURE__ */ createSymmetricKeyJWKExporter<ChaCha20Poly1305Key>();

/** Encrypts plaintext using `ChaCha20-Poly1305`. @supports native */
export const encrypt: SymmetricEncryptFunction<ChaCha20Poly1305Key, ChaCha20Poly1305Parameters> =
  /* @__PURE__ */ createSymmetricEncrypter<ChaCha20Poly1305Key, ChaCha20Poly1305Parameters>(
    "ChaCha20Poly1305Key",
    serializeChaCha20Parameters,
  );

/** Decrypts ciphertext using `ChaCha20-Poly1305`. @supports native */
export const decrypt: SymmetricDecryptFunction<ChaCha20Poly1305Key, ChaCha20Poly1305Parameters> =
  /* @__PURE__ */ createSymmetricDecrypter<ChaCha20Poly1305Key, ChaCha20Poly1305Parameters>(
    "ChaCha20Poly1305Key",
    serializeChaCha20Parameters,
  );
