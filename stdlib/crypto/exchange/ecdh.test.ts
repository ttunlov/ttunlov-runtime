import {
  deriveSharedSecret,
  generateP256KeyPair,
  generateP384KeyPair,
  generateP521KeyPair,
} from "ttunlov:crypto/exchange/ecdh";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:crypto/exchange/ecdh", () => {
  test("derives matching shared secrets for ECDH P-256, P-384, and P-521", async () => {
    const generators = [
      { label: "p-256", generate: generateP256KeyPair },
      { label: "p-384", generate: generateP384KeyPair },
      { label: "p-521", generate: generateP521KeyPair },
    ] as const;

    await Promise.all(
      generators.map(async ({ label, generate }) => {
        using alice = await generate({ isExtractable: true });
        using bob = await generate({ isExtractable: true });
        expect(alice.privateKey.curve).toBe(label);

        const aliceSecret = await deriveSharedSecret(alice.privateKey, bob.publicKey);
        const bobSecret = await deriveSharedSecret(bob.privateKey, alice.publicKey);
        expect(aliceSecret).toEqual(bobSecret);

        const truncated = await deriveSharedSecret(alice.privateKey, bob.publicKey, {
          outputByteLength: 16,
        });
        expect(truncated.byteLength).toBe(16);
        expect(truncated).toEqual(aliceSecret.subarray(0, 16));
      }),
    );
  });

  test("rejects mismatched ECDH curves", async () => {
    using p256Pair = await generateP256KeyPair();
    using p384Pair = await generateP384KeyPair();

    await expect(deriveSharedSecret(p256Pair.privateKey, p384Pair.publicKey)).rejects.toThrow(
      TypeError,
    );
  });
});
