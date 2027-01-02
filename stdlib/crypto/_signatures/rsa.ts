/**
 * `ttunlov:crypto/_signatures/rsa`: Native RSA family digital signature
 * providers (`rsa-pkcs1-v1_5` and `rsa-pss`). Not part of the public API
 * surface.
 *
 * @module
 * @internal
 */

import type {
  SignatureProvider,
  SignatureProviderKeyOptions,
  SignatureProviderOperationOptions,
} from "ttunlov:crypto/_signatures/types";
import {
  requireNativeCryptoCiphersChannel,
  resolveNativeHashName,
} from "ttunlov:crypto/_internal/channels";
import { importKeyBytes, importKeyJWK } from "ttunlov:crypto/_internal/keys";
import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
import { encodeBytes } from "ttunlov:encoding/hex";

const DEFAULT_RSA_MODULUS_LENGTH_BITS = 2048;

export type RSASignatureAlgorithm = "rsa-pkcs1-v1_5" | "rsa-pss";

interface RSASignatureSpec {
  readonly algorithm: RSASignatureAlgorithm;
  readonly nativeName: "RSASSA-PKCS1-v1_5" | "RSA-PSS";
  readonly buildOperationAlgorithm: (
    options?: SignatureProviderOperationOptions,
  ) => Record<string, unknown>;
}

const RSA_SIGNATURE_SPECS: readonly RSASignatureSpec[] = [
  {
    algorithm: "rsa-pkcs1-v1_5",
    nativeName: "RSASSA-PKCS1-v1_5",
    buildOperationAlgorithm(): Record<string, unknown> {
      return { name: "RSASSA-PKCS1-v1_5" };
    },
  },
  {
    algorithm: "rsa-pss",
    nativeName: "RSA-PSS",
    buildOperationAlgorithm(options?: SignatureProviderOperationOptions): Record<string, unknown> {
      return options?.saltLengthBytes === undefined
        ? { name: "RSA-PSS" }
        : { name: "RSA-PSS", saltLength: options.saltLengthBytes };
    },
  },
];

function createRSASignatureProvider(
  spec: RSASignatureSpec,
): SignatureProvider<RSASignatureAlgorithm> {
  function buildKeyAlgorithm(options?: SignatureProviderKeyOptions): Record<string, unknown> {
    return {
      name: spec.nativeName,
      modulusLength: options?.modulusLengthBits ?? DEFAULT_RSA_MODULUS_LENGTH_BITS,
      hash: resolveNativeHashName(options?.hash ?? DIGEST_ALGORITHMS.sha256),
    };
  }

  return {
    algorithm: spec.algorithm,
    supportsRawPublicKey: false,
    generateKeyPair(
      isExtractable: boolean,
      options?: SignatureProviderKeyOptions,
    ): { readonly privateKeyId: number; readonly publicKeyId: number } {
      const response = requireNativeCryptoCiphersChannel().call<{
        readonly keyPair: {
          readonly privateKey: { readonly id: number };
          readonly publicKey: { readonly id: number };
        };
      }>("generate_key", {
        algorithm: buildKeyAlgorithm(options),
        extractable: isExtractable,
        usages: ["sign", "verify"],
      });
      return {
        privateKeyId: response.keyPair.privateKey.id,
        publicKeyId: response.keyPair.publicKey.id,
      };
    },
    importSigningKeyPKCS8(
      pkcs8DER: Readonly<Uint8Array>,
      isExtractable: boolean,
      options?: SignatureProviderKeyOptions,
    ): number {
      return importKeyBytes("pkcs8", pkcs8DER, buildKeyAlgorithm(options), isExtractable, ["sign"])
        .id;
    },
    importSigningKeyJWK(
      jwk: Readonly<Record<string, unknown>>,
      isExtractable: boolean,
      options?: SignatureProviderKeyOptions,
    ): number {
      return importKeyJWK(jwk, buildKeyAlgorithm(options), isExtractable, ["sign"]).id;
    },
    importVerifyingKeySPKI(
      spkiDER: Readonly<Uint8Array>,
      options?: SignatureProviderKeyOptions,
    ): number {
      return importKeyBytes("spki", spkiDER, buildKeyAlgorithm(options), true, ["verify"]).id;
    },
    importVerifyingKeyRaw(): never {
      throw new TypeError(`${spec.algorithm} does not support raw public key import`);
    },
    importVerifyingKeyJWK(
      jwk: Readonly<Record<string, unknown>>,
      options?: SignatureProviderKeyOptions,
    ): number {
      return importKeyJWK(jwk, buildKeyAlgorithm(options), true, ["verify"]).id;
    },
    sign(
      privateKeyId: number,
      messageBytes: Readonly<Uint8Array>,
      options?: SignatureProviderOperationOptions,
    ): Uint8Array {
      return requireNativeCryptoCiphersChannel().callBinary(
        "sign",
        { algorithm: spec.buildOperationAlgorithm(options), keyId: privateKeyId },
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
          algorithm: spec.buildOperationAlgorithm(options),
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
 * Digital signature providers for the RSA family (`rsa-pkcs1-v1_5` and
 * `rsa-pss`).
 */
export const RSA_SIGNATURE_PROVIDERS: readonly SignatureProvider<RSASignatureAlgorithm>[] =
  RSA_SIGNATURE_SPECS.map((spec) => createRSASignatureProvider(spec));
