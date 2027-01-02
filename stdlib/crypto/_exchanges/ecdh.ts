/**
 * `ttunlov:crypto/_exchanges/ecdh`: Native ECDH Diffie-Hellman key
 * agreement providers (`ecdh-p256`, `ecdh-p384`, and `ecdh-p521`). Not part of
 * the public API surface.
 *
 * @module
 * @internal
 */

import type { ExchangeProvider } from "ttunlov:crypto/_exchanges/types";
import { requireNativeCryptoCiphersChannel } from "ttunlov:crypto/_internal/channels";
import { importKeyBytes, importKeyJWK } from "ttunlov:crypto/_internal/keys";

const BITS_PER_BYTE = 8;

export type ECDHExchangeAlgorithm = "ecdh-p256" | "ecdh-p384" | "ecdh-p521";

interface ECDHCurveSpec {
  readonly algorithm: ECDHExchangeAlgorithm;
  readonly namedCurve: "P-256" | "P-384" | "P-521";
}

const ECDH_CURVE_SPECS: readonly ECDHCurveSpec[] = [
  { algorithm: "ecdh-p256", namedCurve: "P-256" },
  { algorithm: "ecdh-p384", namedCurve: "P-384" },
  { algorithm: "ecdh-p521", namedCurve: "P-521" },
];

function createECDHProvider(spec: ECDHCurveSpec): ExchangeProvider<ECDHExchangeAlgorithm> {
  const keyAlgorithm = { name: "ECDH", namedCurve: spec.namedCurve } as const;

  return {
    algorithm: spec.algorithm,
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
        algorithm: keyAlgorithm,
        extractable: isExtractable,
        usages: ["deriveBits"],
      });
      return {
        privateKeyId: response.keyPair.privateKey.id,
        publicKeyId: response.keyPair.publicKey.id,
      };
    },
    importPrivateKeyPKCS8(pkcs8DER: Readonly<Uint8Array>, isExtractable: boolean): number {
      return importKeyBytes("pkcs8", pkcs8DER, keyAlgorithm, isExtractable, ["deriveBits"]).id;
    },
    importPrivateKeyJWK(jwk: Readonly<Record<string, unknown>>, isExtractable: boolean): number {
      return importKeyJWK(jwk, keyAlgorithm, isExtractable, ["deriveBits"]).id;
    },
    importPublicKeySPKI(spkiDER: Readonly<Uint8Array>): number {
      return importKeyBytes("spki", spkiDER, keyAlgorithm, true, []).id;
    },
    importPublicKeyRaw(rawPublicKey: Readonly<Uint8Array>): number {
      return importKeyBytes("raw", rawPublicKey, keyAlgorithm, true, []).id;
    },
    importPublicKeyJWK(jwk: Readonly<Record<string, unknown>>): number {
      return importKeyJWK(jwk, keyAlgorithm, true, []).id;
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
              algorithm: { name: "ECDH", publicKeyId: peerPublicKeyId },
              keyId: privateKeyId,
            }
          : {
              algorithm: { name: "ECDH", publicKeyId: peerPublicKeyId },
              keyId: privateKeyId,
              length: outputByteLength * BITS_PER_BYTE,
            },
      );
    },
  };
}

/**
 * Key agreement providers for `ECDH` curves (`ecdh-p256`, `ecdh-p384`,
 * and `ecdh-p521`).
 */
export const ECDH_EXCHANGE_PROVIDERS: readonly ExchangeProvider<ECDHExchangeAlgorithm>[] =
  ECDH_CURVE_SPECS.map((spec) => createECDHProvider(spec));
