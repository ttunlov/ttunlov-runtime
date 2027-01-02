/**
 * In-process tests for `ttunlov:toolchain/signing`.
 */
import { createTemporaryDirectory } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  APPLE_SIGNING_MODES,
  createAndroidSigner,
  createAppleSigner,
  SigningError,
} from "ttunlov:toolchain/signing";

describe("SigningError", () => {
  test("preserves Error inheritance, name, message, code, and cause", () => {
    const cause = new Error("missing keystore");
    const error = new SigningError("signing failed", { code: "NotFound", cause });

    expect(error instanceof Error).toBe(true);
    expect(error instanceof SigningError).toBe(true);
    expect(error.name).toBe("SigningError");
    expect(error.message).toBe("signing failed");
    expect(error.code).toBe("NotFound");
    expect(error.cause).toBe(cause);
  });
});

describe("APPLE_SIGNING_MODES", () => {
  test("exposes ad-hoc and certificate modes", () => {
    expect(APPLE_SIGNING_MODES.adHoc).toBe("ad-hoc");
    expect(APPLE_SIGNING_MODES.certificate).toBe("certificate");
  });
});

describe("createAppleSigner", () => {
  test("rejects missing target artifacts with SigningError for ad-hoc and certificate modes", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-sign-apple-",
    });
    const missingTarget = join(temporaryDirectory.path, "Missing.app");

    const adHocSigner = createAppleSigner({
      mode: APPLE_SIGNING_MODES.adHoc,
      bundleIdentifier: "com.example.app",
    });
    await assertRejects(() => adHocSigner.sign(missingTarget), SigningError);

    const certificateSigner = createAppleSigner({
      mode: APPLE_SIGNING_MODES.certificate,
      bundleIdentifier: "com.example.app",
      certificatePath: join(temporaryDirectory.path, "missing.p12"),
      certificatePassword: "secret",
    });
    await assertRejects(() => certificateSigner.sign(missingTarget), SigningError);
  });
});

describe("createAndroidSigner", () => {
  test("rejects missing input packages with SigningError", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-sign-android-",
    });
    const signer = createAndroidSigner({
      keystorePath: join(temporaryDirectory.path, "missing.keystore"),
      keyAlias: "androiddebugkey",
      keystorePassword: "secret",
      keyPassword: "secret",
      createDebugIfMissing: false,
    });

    await assertRejects(
      () =>
        signer.sign(
          join(temporaryDirectory.path, "unsigned.apk"),
          join(temporaryDirectory.path, "signed.apk"),
        ),
      SigningError,
    );
  });
});
