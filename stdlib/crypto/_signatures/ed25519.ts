/**
 * `ttunlov:crypto/_signatures/ed25519`: Native Ed25519 digital signature
 * provider. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type { SignatureProvider } from "ttunlov:crypto/_signatures/types";
import { requireNativeCryptoCiphersChannel } from "ttunlov:crypto/_internal/channels";
import { importKeyBytes, importKeyJWK } from "ttunlov:crypto/_internal/keys";
import { encodeBytes } from "ttunlov:encoding/hex";

export type Ed25519SignatureAlgorithm = "ed25519";

const ED25519_ALGORITHM = { name: "Ed25519" } as const;

/**
 * Digital signature provider for `ed25519`.
 */
export const ED25519_SIGNATURE_PROVIDER: SignatureProvider<Ed25519SignatureAlgorithm> = {
  algorithm: "ed25519",
  supportsRawPublicKey: true,
  generateKeyPair(isExtractable: boolean): {
    readonly privateKeyId: number;
    readonly publicKeyId: number;
  } {
    const response = requireNativeCryptoCiphersChannel().call<{
      readonly keyPair: {
        readonly privateKey: { readonly id: number };
        readonly publicKey: { readonly id: number };
      };
    }>("generate_key", {
      algorithm: ED25519_ALGORITHM,
      extractable: isExtractable,
      usages: ["sign", "verify"],
    });
    return {
      privateKeyId: response.keyPair.privateKey.id,
      publicKeyId: response.keyPair.publicKey.id,
    };
  },
  importSigningKeyPKCS8(pkcs8DER: Readonly<Uint8Array>, isExtractable: boolean): number {
    return importKeyBytes("pkcs8", pkcs8DER, ED25519_ALGORITHM, isExtractable, ["sign"]).id;
  },
  importSigningKeyJWK(jwk: Readonly<Record<string, unknown>>, isExtractable: boolean): number {
    return importKeyJWK(jwk, ED25519_ALGORITHM, isExtractable, ["sign"]).id;
  },
  importVerifyingKeySPKI(spkiDER: Readonly<Uint8Array>): number {
    return importKeyBytes("spki", spkiDER, ED25519_ALGORITHM, true, ["verify"]).id;
  },
  importVerifyingKeyRaw(rawPublicKey: Readonly<Uint8Array>): number {
    return importKeyBytes("raw", rawPublicKey, ED25519_ALGORITHM, true, ["verify"]).id;
  },
  importVerifyingKeyJWK(jwk: Readonly<Record<string, unknown>>): number {
    return importKeyJWK(jwk, ED25519_ALGORITHM, true, ["verify"]).id;
  },
  sign(privateKeyId: number, messageBytes: Readonly<Uint8Array>): Uint8Array {
    return requireNativeCryptoCiphersChannel().callBinary(
      "sign",
      { algorithm: ED25519_ALGORITHM, keyId: privateKeyId },
      messageBytes,
    );
  },
  verify(
    publicKeyId: number,
    signature: Readonly<Uint8Array>,
    messageBytes: Readonly<Uint8Array>,
  ): boolean {
    const response = requireNativeCryptoCiphersChannel().callBinaryJSON<{
      readonly valid: boolean;
    }>(
      "verify",
      {
        algorithm: ED25519_ALGORITHM,
        keyId: publicKeyId,
        signature: encodeBytes(signature),
      },
      messageBytes,
    );
    return response.valid;
  },
};
