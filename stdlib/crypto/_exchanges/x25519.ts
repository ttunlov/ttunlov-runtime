/**
 * `ttunlov:crypto/_exchanges/x25519`: Native X25519 Diffie-Hellman key
 * agreement provider. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type { ExchangeProvider } from "ttunlov:crypto/_exchanges/types";
import { requireNativeCryptoCiphersChannel } from "ttunlov:crypto/_internal/channels";
import { importKeyBytes, importKeyJWK } from "ttunlov:crypto/_internal/keys";

const BITS_PER_BYTE = 8;
const X25519_ALGORITHM = { name: "X25519" } as const;

export type X25519ExchangeAlgorithm = "x25519";

/**
 * Key agreement provider for `x25519`.
 */
export const X25519_EXCHANGE_PROVIDER: ExchangeProvider<X25519ExchangeAlgorithm> = {
  algorithm: "x25519",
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
      algorithm: X25519_ALGORITHM,
      extractable: isExtractable,
      usages: ["deriveBits"],
    });
    return {
      privateKeyId: response.keyPair.privateKey.id,
      publicKeyId: response.keyPair.publicKey.id,
    };
  },
  importPrivateKeyPKCS8(pkcs8DER: Readonly<Uint8Array>, isExtractable: boolean): number {
    return importKeyBytes("pkcs8", pkcs8DER, X25519_ALGORITHM, isExtractable, ["deriveBits"]).id;
  },
  importPrivateKeyJWK(jwk: Readonly<Record<string, unknown>>, isExtractable: boolean): number {
    return importKeyJWK(jwk, X25519_ALGORITHM, isExtractable, ["deriveBits"]).id;
  },
  importPublicKeySPKI(spkiDER: Readonly<Uint8Array>): number {
    return importKeyBytes("spki", spkiDER, X25519_ALGORITHM, true, []).id;
  },
  importPublicKeyRaw(rawPublicKey: Readonly<Uint8Array>): number {
    return importKeyBytes("raw", rawPublicKey, X25519_ALGORITHM, true, []).id;
  },
  importPublicKeyJWK(jwk: Readonly<Record<string, unknown>>): number {
    return importKeyJWK(jwk, X25519_ALGORITHM, true, []).id;
  },
  deriveSharedSecret(
    privateKeyId: number,
    peerPublicKeyId: number,
    outputByteLength?: number,
  ): Uint8Array {
    return requireNativeCryptoCiphersChannel().callBinary(
      "derive_bits",
      outputByteLength === undefined
        ? {
            algorithm: { name: "X25519", publicKeyId: peerPublicKeyId },
            keyId: privateKeyId,
          }
        : {
            algorithm: { name: "X25519", publicKeyId: peerPublicKeyId },
            keyId: privateKeyId,
            length: outputByteLength * BITS_PER_BYTE,
          },
    );
  },
};
