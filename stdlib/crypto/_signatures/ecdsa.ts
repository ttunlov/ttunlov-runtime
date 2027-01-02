/**
 * `ttunlov:crypto/_signatures/ecdsa`: Native ECDSA digital signature
 * providers (`ecdsa-p256`, `ecdsa-p384`, and `ecdsa-p521`). Not part of the
 * public API surface.
 *
 * @module
 * @internal
 */

import type {
  SignatureProvider,
  SignatureProviderOperationOptions,
} from "ttunlov:crypto/_signatures/types";
import type { CryptographicDigestAlgorithm } from "ttunlov:crypto/digest";
import {
  requireNativeCryptoCiphersChannel,
  resolveNativeHashName,
} from "ttunlov:crypto/_internal/channels";
import { importKeyBytes, importKeyJWK } from "ttunlov:crypto/_internal/keys";
import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
import { encodeBytes } from "ttunlov:encoding/hex";

export type ECDSASignatureAlgorithm = "ecdsa-p256" | "ecdsa-p384" | "ecdsa-p521";

interface ECDSACurveSpec {
  readonly algorithm: ECDSASignatureAlgorithm;
  readonly namedCurve: "P-256" | "P-384" | "P-521";
  readonly defaultHash: CryptographicDigestAlgorithm;
}

const ECDSA_CURVE_SPECS: readonly ECDSACurveSpec[] = [
  { algorithm: "ecdsa-p256", namedCurve: "P-256", defaultHash: DIGEST_ALGORITHMS.sha256 },
  { algorithm: "ecdsa-p384", namedCurve: "P-384", defaultHash: DIGEST_ALGORITHMS.sha384 },
  { algorithm: "ecdsa-p521", namedCurve: "P-521", defaultHash: DIGEST_ALGORITHMS.sha512 },
];

function createECDSAProvider(spec: ECDSACurveSpec): SignatureProvider<ECDSASignatureAlgorithm> {
  const keyAlgorithm = { name: "ECDSA", namedCurve: spec.namedCurve } as const;

  return {
    algorithm: spec.algorithm,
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
        algorithm: keyAlgorithm,
        extractable: isExtractable,
        usages: ["sign", "verify"],
      });
      return {
        privateKeyId: response.keyPair.privateKey.id,
        publicKeyId: response.keyPair.publicKey.id,
      };
    },
    importSigningKeyPKCS8(pkcs8DER: Readonly<Uint8Array>, isExtractable: boolean): number {
      return importKeyBytes("pkcs8", pkcs8DER, keyAlgorithm, isExtractable, ["sign"]).id;
    },
    importSigningKeyJWK(jwk: Readonly<Record<string, unknown>>, isExtractable: boolean): number {
      return importKeyJWK(jwk, keyAlgorithm, isExtractable, ["sign"]).id;
    },
    importVerifyingKeySPKI(spkiDER: Readonly<Uint8Array>): number {
      return importKeyBytes("spki", spkiDER, keyAlgorithm, true, ["verify"]).id;
    },
    importVerifyingKeyRaw(rawPublicKey: Readonly<Uint8Array>): number {
      return importKeyBytes("raw", rawPublicKey, keyAlgorithm, true, ["verify"]).id;
    },
    importVerifyingKeyJWK(jwk: Readonly<Record<string, unknown>>): number {
      return importKeyJWK(jwk, keyAlgorithm, true, ["verify"]).id;
    },
    sign(
      privateKeyId: number,
      messageBytes: Readonly<Uint8Array>,
      options?: SignatureProviderOperationOptions,
    ): Uint8Array {
      return requireNativeCryptoCiphersChannel().callBinary(
        "sign",
        {
          algorithm: {
            name: "ECDSA",
            hash: resolveNativeHashName(options?.hash ?? spec.defaultHash),
          },
          keyId: privateKeyId,
        },
        messageBytes,
      );
    },
    verify(
      publicKeyId: number,
      signature: Readonly<Uint8Array>,
      messageBytes: Readonly<Uint8Array>,
      options?: SignatureProviderOperationOptions,
    ): boolean {
      const response = requireNativeCryptoCiphersChannel().callBinaryJSON<{
        readonly valid: boolean;
      }>(
        "verify",
        {
          algorithm: {
            name: "ECDSA",
            hash: resolveNativeHashName(options?.hash ?? spec.defaultHash),
          },
          keyId: publicKeyId,
          signature: encodeBytes(signature),
        },
        messageBytes,
      );
      return response.valid;
    },
  };
}

/**
 * Digital signature providers for `ECDSA` curves (`ecdsa-p256`,
 * `ecdsa-p384`, and `ecdsa-p521`).
 */
export const ECDSA_SIGNATURE_PROVIDERS: readonly SignatureProvider<ECDSASignatureAlgorithm>[] =
  ECDSA_CURVE_SPECS.map((spec) => createECDSAProvider(spec));
