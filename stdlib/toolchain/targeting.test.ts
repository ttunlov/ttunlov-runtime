/**
 * In-process tests for `ttunlov:toolchain/targeting`.
 */
import { createDirectory, createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { TTUNLOV_VERSION } from "ttunlov:platform/build";
import { getArchitecture, getOperatingSystem } from "ttunlov:platform/operating-system";
import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
import { assertRejects, assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  createToolchain,
  defaultArchitectureForPlatform,
  discoverToolchain,
  resolveHostTarget,
  resolveTarget,
  resolveTemplateDirectory,
  TARGET_ARCHITECTURES,
  TARGET_PLATFORMS,
  TargetError,
} from "ttunlov:toolchain/targeting";

describe("TargetError", () => {
  test("preserves Error inheritance, name, message, code, and cause", () => {
    const cause = new Error("missing binary");
    const error = new TargetError("toolchain not found", { code: "ToolchainMissing", cause });

    expect(error instanceof Error).toBe(true);
    expect(error instanceof TargetError).toBe(true);
    expect(error.name).toBe("TargetError");
    expect(error.message).toBe("toolchain not found");
    expect(error.code).toBe("ToolchainMissing");
    expect(error.cause).toBe(cause);
  });
});

describe("toolchain/targeting", () => {
  test("resolves host target and default architectures per platform", () => {
    const hostTarget = resolveHostTarget();
    expect(hostTarget.platform).toBe(getOperatingSystem());
    expect(hostTarget.architecture).toBe(getArchitecture());
    expect(hostTarget.primaryTriple).toBe(hostTarget.clangTriples[0]);
    expect(hostTarget.slices.length).toBe(1);
    expect(hostTarget.slices[0]?.architecture).toBe(getArchitecture());

    expect(defaultArchitectureForPlatform(TARGET_PLATFORMS.macos)).toBe(
      TARGET_ARCHITECTURES.universal,
    );
    expect(defaultArchitectureForPlatform(TARGET_PLATFORMS.android)).toBe(
      TARGET_ARCHITECTURES.universal,
    );
    expect(defaultArchitectureForPlatform(TARGET_PLATFORMS.ios)).toBe(TARGET_ARCHITECTURES.arm64);

    const nonHostDesktop =
      getOperatingSystem() === TARGET_PLATFORMS.linux
        ? TARGET_PLATFORMS.windows
        : TARGET_PLATFORMS.linux;
    expect(defaultArchitectureForPlatform(nonHostDesktop)).toBe(TARGET_ARCHITECTURES.x86_64);
    expect(defaultArchitectureForPlatform(getOperatingSystem())).toBe(getArchitecture());
  });

  test("resolves supported platform/architecture triples and slices", () => {
    const linuxX64 = resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64);
    expect(linuxX64.primaryTriple).toBe("x86_64-unknown-linux-gnu");
    expect(linuxX64.clangTriples).toEqual(["x86_64-unknown-linux-gnu"]);

    const macosUniversal = resolveTarget(TARGET_PLATFORMS.macos);
    expect(macosUniversal.architecture).toBe(TARGET_ARCHITECTURES.universal);
    expect(macosUniversal.clangTriples).toEqual([
      "aarch64-apple-macos12.0",
      "x86_64-apple-macos12.0",
    ]);
    expect(macosUniversal.slices.map((slice) => slice.architecture)).toEqual(["arm64", "x86-64"]);

    const androidUniversal = resolveTarget(
      TARGET_PLATFORMS.android,
      TARGET_ARCHITECTURES.universal,
    );
    expect(androidUniversal.clangTriples).toEqual([
      "aarch64-linux-android24",
      "armv7a-linux-androideabi24",
      "x86_64-linux-android24",
      "i686-linux-android24",
    ]);
    expect(androidUniversal.slices.map((slice) => slice.architecture)).toEqual([
      "arm64",
      "arm32",
      "x86-64",
      "x86",
    ]);
  });

  test("resolves default template directory inside the application cache", () => {
    expect(resolveTemplateDirectory("x86_64-unknown-linux-gnu")).toBe(
      join(APPLICATION_DIRECTORIES.cache, "templates", TTUNLOV_VERSION, "x86_64-unknown-linux-gnu"),
    );
  });

  test("throws TargetError on unsupported platform and architecture combinations", () => {
    assertThrows(
      () => resolveTarget(TARGET_PLATFORMS.ios, TARGET_ARCHITECTURES.x86_64),
      TargetError,
    );
    assertThrows(
      () => resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.universal),
      "Unsupported target combination 'linux' with 'universal'",
    );
  });

  test("discovers and memoizes bundled toolchain paths from custom directories", async () => {
    await using sandbox = await createTemporaryDirectory({ prefix: "ttunlov-targeting-" });
    const toolchainRoot = join(sandbox.path, "toolchain");
    const binDirectory = join(toolchainRoot, "bin");
    const clangInclude = join(toolchainRoot, "lib", "clang", "19", "include");
    const templateDirectory = join(sandbox.path, "template");
    await Promise.all([
      createDirectory(binDirectory, { recursive: true }),
      createDirectory(clangInclude, { recursive: true }),
      createDirectory(templateDirectory, { recursive: true }),
    ]);

    const suffix = getOperatingSystem() === TARGET_PLATFORMS.windows ? ".exe" : "";
    await Promise.all([
      writeText(join(binDirectory, `shermes${suffix}`), ""),
      writeText(join(binDirectory, `clang${suffix}`), ""),
      writeText(join(binDirectory, `ld.lld${suffix}`), ""),
    ]);

    const linuxTarget = resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64);
    const toolchain = createToolchain({
      target: linuxTarget,
      toolchainDirectory: toolchainRoot,
      templateDirectory,
    });

    const first = await toolchain.discover();
    const second = await toolchain.discover();
    expect(first).toBe(second);
    expect(first.shermesBinary).toBe(join(binDirectory, `shermes${suffix}`));
    expect(first.clangBinary).toBe(join(binDirectory, `clang${suffix}`));
    expect(first.lldBinary).toBe(join(binDirectory, `ld.lld${suffix}`));
    expect(first.clangBuiltinInclude).toBe(clangInclude);
    expect(first.templateDirectory).toBe(templateDirectory);
  });

  test("rejects with TargetError when toolchain artifacts are missing", async () => {
    await using emptyDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-targeting-empty-",
    });
    const linuxTarget = resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64);
    await assertRejects(
      () =>
        discoverToolchain(linuxTarget, {
          toolchainDirectory: emptyDirectory.path,
          templateDirectory: join(emptyDirectory.path, "missing-template"),
        }),
      TargetError,
    );
  });
});
