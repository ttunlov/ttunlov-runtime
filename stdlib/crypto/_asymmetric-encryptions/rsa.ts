/**
 * `ttunlov:crypto/_asymmetric-encryptions/rsa`: Native RSA family asymmetric
 * encryption provider (`rsa-oaep`). Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type {
  AsymmetricEncryptionProvider,
  AsymmetricKeyMetadata,
} from "ttunlov:crypto/_asymmetric-encryptions/types";
import type { CryptographicDigestAlgorithm } from "ttunlov:crypto/digest";
import {
  requireNativeCryptoCiphersChannel,
  resolveNativeHashName,
} from "ttunlov:crypto/_internal/channels";
import { importKeyBytes, importKeyJWK } from "ttunlov:crypto/_internal/keys";
import { encodeBytes } from "ttunlov:encoding/hex";

const DEFAULT_RSA_MODULUS_LENGTH_BITS = 2048;

export type RSAAsymmetricEncryptionAlgorithm = "rsa-oaep";

function buildOAEPAlgorithmPayload(label?: Readonly<Uint8Array>): Record<string, unknown> {
  return label === undefined
    ? { name: "RSA-OAEP" }
    : { name: "RSA-OAEP", label: encodeBytes(label) };
}

/**
 * Asymmetric encryption provider for `rsa-oaep`.
 */
export const RSA_ASYMMETRIC_ENCRYPTION_PROVIDER: AsymmetricEncryptionProvider<RSAAsymmetricEncryptionAlgorithm> =
  {
    algorithm: "rsa-oaep",
    generateKeyPair(
      hash: CryptographicDigestAlgorithm,
      modulusLengthBits: number | undefined,
      isExtractable: boolean,
    ): {
      readonly privateKey: AsymmetricKeyMetadata;
      readonly publicKey: AsymmetricKeyMetadata;
    } {
      const resolvedBits = modulusLengthBits ?? DEFAULT_RSA_MODULUS_LENGTH_BITS;
      const response = requireNativeCryptoCiphersChannel().call<{
        readonly keyPair: {
          readonly privateKey: { readonly id: number };
          readonly publicKey: { readonly id: number };
        };
      }>("generate_key", {
        algorithm: {
          name: "RSA-OAEP",
          modulusLength: resolvedBits,
          hash: resolveNativeHashName(hash),
        },
        extractable: isExtractable,
        usages: ["encrypt", "decrypt"],
      });
      return {
        privateKey: { id: response.keyPair.privateKey.id, modulusLengthBits: resolvedBits },
        publicKey: { id: response.keyPair.publicKey.id, modulusLengthBits: resolvedBits },
      };
    },
    importPublicKeySPKI(
      spkiDER: Readonly<Uint8Array>,
      hash: CryptographicDigestAlgorithm,
    ): AsymmetricKeyMetadata {
      const imported = importKeyBytes(
        "spki",
        spkiDER,
        { name: "RSA-OAEP", hash: resolveNativeHashName(hash) },
        true,
        ["encrypt"],
      );
      return {
        id: imported.id,
        modulusLengthBits: imported.algorithm.modulusLength ?? DEFAULT_RSA_MODULUS_LENGTH_BITS,
      };
    },
    importPublicKeyJWK(
      jwk: Readonly<Record<string, unknown>>,
      hash: CryptographicDigestAlgorithm,
    ): AsymmetricKeyMetadata {
      const imported = importKeyJWK(
        jwk,
        { name: "RSA-OAEP", hash: resolveNativeHashName(hash) },
        true,
        ["encrypt"],
      );
      return {
        id: imported.id,
        modulusLengthBits: imported.algorithm.modulusLength ?? DEFAULT_RSA_MODULUS_LENGTH_BITS,
      };
    },
    importPrivateKeyPKCS8(
      pkcs8DER: Readonly<Uint8Array>,
      hash: CryptographicDigestAlgorithm,
      isExtractable: boolean,
    ): AsymmetricKeyMetadata {
      const imported = importKeyBytes(
        "pkcs8",
        pkcs8DER,
        { name: "RSA-OAEP", hash: resolveNativeHashName(hash) },
        isExtractable,
        ["decrypt"],
      );
      return {
        id: imported.id,
        modulusLengthBits: imported.algorithm.modulusLength ?? DEFAULT_RSA_MODULUS_LENGTH_BITS,
      };
    },
    importPrivateKeyJWK(
      jwk: Readonly<Record<string, unknown>>,
      hash: CryptographicDigestAlgorithm,
      isExtractable: boolean,
    ): AsymmetricKeyMetadata {
      const imported = importKeyJWK(
        jwk,
        { name: "RSA-OAEP", hash: resolveNativeHashName(hash) },
        isExtractable,
        ["decrypt"],
      );
      return {
        id: imported.id,
        modulusLengthBits: imported.algorithm.modulusLength ?? DEFAULT_RSA_MODULUS_LENGTH_BITS,
      };
    },
    encrypt(
      publicKeyId: number,
      plaintext: Readonly<Uint8Array>,
      label?: Readonly<Uint8Array>,
    ): Uint8Array {
      return requireNativeCryptoCiphersChannel().callBinary(
        "encrypt",
        { algorithm: buildOAEPAlgorithmPayload(label), keyId: publicKeyId },
        plaintext,
      );
    },
    decrypt(
      privateKeyId: number,
      ciphertext: Readonly<Uint8Array>,
      label?: Readonly<Uint8Array>,
    ): Uint8Array {
      return requireNativeCryptoCiphersChannel().callBinary(
        "decrypt",
        { algorithm: buildOAEPAlgorithmPayload(label), keyId: privateKeyId },
        ciphertext,
      );
    },
  };
