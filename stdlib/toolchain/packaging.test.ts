/**
 * In-process tests for `ttunlov:toolchain/packaging`.
 */
import { createTemporaryDirectory, exists, readBytes, writeBytes } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  ANDROID_ABIS,
  ANDROID_PACKAGE_FORMATS,
  createAndroidPackager,
  createIOSPackager,
  createLinuxPackager,
  createMacOSPackager,
  createWindowsPackager,
  IOS_PACKAGE_FORMATS,
  MACOS_ARCHITECTURES,
  MACOS_PACKAGE_FORMATS,
  PACKAGE_PLATFORMS,
  PackagingError,
  WINDOWS_SUBSYSTEMS,
} from "ttunlov:toolchain/packaging";

describe("PackagingError", () => {
  test("preserves Error inheritance, name, message, code, and cause", () => {
    const cause = new Error("truncated header");
    const error = new PackagingError("invalid binary", { code: "InvalidBinary", cause });

    expect(error instanceof Error).toBe(true);
    expect(error instanceof PackagingError).toBe(true);
    expect(error.name).toBe("PackagingError");
    expect(error.message).toBe("invalid binary");
    expect(error.code).toBe("InvalidBinary");
    expect(error.cause).toBe(cause);
  });
});

describe("packaging constants", () => {
  test("exposes all platform, format, architecture, subsystem, and ABI constants", () => {
    expect(PACKAGE_PLATFORMS.linux).toBe("linux");
    expect(PACKAGE_PLATFORMS.windows).toBe("windows");
    expect(PACKAGE_PLATFORMS.macos).toBe("macos");
    expect(PACKAGE_PLATFORMS.ios).toBe("ios");
    expect(PACKAGE_PLATFORMS.android).toBe("android");

    expect(WINDOWS_SUBSYSTEMS.console).toBe("console");
    expect(WINDOWS_SUBSYSTEMS.windows).toBe("windows");

    expect(MACOS_PACKAGE_FORMATS.binary).toBe("binary");
    expect(MACOS_PACKAGE_FORMATS.appBundle).toBe("app-bundle");

    expect(MACOS_ARCHITECTURES.arm64).toBe("arm64");
    expect(MACOS_ARCHITECTURES.x86_64).toBe("x86-64");

    expect(IOS_PACKAGE_FORMATS.appBundle).toBe("app-bundle");
    expect(IOS_PACKAGE_FORMATS.ipa).toBe("ipa");

    expect(ANDROID_PACKAGE_FORMATS.apk).toBe("apk");
    expect(ANDROID_PACKAGE_FORMATS.aab).toBe("aab");

    expect(ANDROID_ABIS.arm64V8a).toBe("arm64-v8a");
    expect(ANDROID_ABIS.armeabiV7a).toBe("armeabi-v7a");
    expect(ANDROID_ABIS.x86_64).toBe("x86_64");
    expect(ANDROID_ABIS.x86).toBe("x86");
  });
});

describe("LinuxPackager", () => {
  test("packages a minimal ELF binary fixture into outputPath", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-pkg-linux-",
    });
    const executablePath = join(temporaryDirectory.path, "input-app");
    const outputPath = join(temporaryDirectory.path, "dist", "output-app");
    const minimalELFBytes = new Uint8Array(64);
    minimalELFBytes[0] = 0x7f;
    minimalELFBytes[1] = 0x45;
    minimalELFBytes[2] = 0x4c;
    minimalELFBytes[3] = 0x46;
    await writeBytes(executablePath, minimalELFBytes);

    const packager = createLinuxPackager();
    const packaged = await packager.package({ executablePath, outputPath });

    expect(packaged.outputPath).toBe(outputPath);
    expect(packaged.platform).toBe(PACKAGE_PLATFORMS.linux);
    expect(packaged.sizeBytes).toBe(minimalELFBytes.byteLength);
    expect(await exists(outputPath)).toBe(true);
    expect(await readBytes(outputPath)).toEqual(minimalELFBytes);
  });

  test("rejects with PackagingError when executablePath is missing", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-pkg-linux-err-",
    });
    const packager = createLinuxPackager();

    await assertRejects(
      () =>
        packager.package({
          executablePath: join(temporaryDirectory.path, "missing"),
          outputPath: join(temporaryDirectory.path, "out"),
        }),
      PackagingError,
    );
  });
});

describe("cross-platform packager error paths", () => {
  test("Windows, macOS, iOS, and Android packagers reject missing inputs with PackagingError", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-pkg-errors-",
    });
    const missingInput = join(temporaryDirectory.path, "missing-bin");

    const windowsPackager = createWindowsPackager({ subsystem: WINDOWS_SUBSYSTEMS.console });
    await assertRejects(
      () =>
        windowsPackager.package({
          executablePath: missingInput,
          outputPath: join(temporaryDirectory.path, "app.exe"),
        }),
      PackagingError,
    );

    const macOSPackager = createMacOSPackager({
      bundleIdentifier: "com.example.app",
      displayName: "Demo",
      version: "1.0.0",
    });
    await assertRejects(
      () =>
        macOSPackager.package({
          format: MACOS_PACKAGE_FORMATS.appBundle,
          slices: [{ architecture: MACOS_ARCHITECTURES.arm64, executablePath: missingInput }],
          outputPath: join(temporaryDirectory.path, "Demo.app"),
        }),
      PackagingError,
    );

    const iOSPackager = createIOSPackager({
      bundleIdentifier: "com.example.app",
      displayName: "Demo",
      minimumOSVersion: "15.0",
    });
    await assertRejects(
      () =>
        iOSPackager.package({
          format: IOS_PACKAGE_FORMATS.appBundle,
          executablePath: missingInput,
          outputPath: join(temporaryDirectory.path, "DemoIOS.app"),
        }),
      PackagingError,
    );

    const androidPackager = createAndroidPackager({
      packageIdentifier: "com.example.app",
      applicationLabel: "Demo",
      shellTemplatePath: join(temporaryDirectory.path, "missing-shell.apk"),
    });
    await assertRejects(
      () =>
        androidPackager.package({
          format: ANDROID_PACKAGE_FORMATS.apk,
          libraries: [{ abi: ANDROID_ABIS.arm64V8a, sharedLibraryPath: missingInput }],
          outputPath: join(temporaryDirectory.path, "app.apk"),
        }),
      PackagingError,
    );
  });
});
