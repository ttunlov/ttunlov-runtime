/**
 * In-process tests for `ttunlov:toolchain/targeting`.
 */
import type { ToolchainDirectories } from "ttunlov:toolchain/pathing";
import { createDirectory, createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { getArchitecture, getOperatingSystem } from "ttunlov:platform/operating-system";
import { join } from "ttunlov:platform/path";
import { assertRejects, assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { createTemplateDirectory, createToolchainDirectories } from "ttunlov:toolchain/pathing";
import {
  createToolchain,
  defaultArchitectureForPlatform,
  discoverToolchain,
  resolveHostTarget,
  resolveTarget,
  TARGET_ARCHITECTURES,
  TARGET_PLATFORMS,
  TargetError,
} from "ttunlov:toolchain/targeting";

async function createMockToolchainDirectories(
  rootDirectory: string,
): Promise<{ readonly clangInclude: string; readonly directories: ToolchainDirectories }> {
  const directories = createToolchainDirectories({ rootDirectory });
  const clangInclude = join(directories.clangLib, "19", "include");
  await Promise.all([
    createDirectory(directories.bin, { recursive: true }),
    createDirectory(clangInclude, { recursive: true }),
  ]);
  await Promise.all([
    writeText(directories.binary("shermes"), ""),
    writeText(directories.binary("clang"), ""),
    writeText(directories.binary("ld.lld"), ""),
    writeText(join(clangInclude, "stddef.h"), ""),
  ]);
  return { clangInclude, directories };
}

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
    const templateRoot = join(sandbox.path, "template");
    const [{ clangInclude, directories }] = await Promise.all([
      createMockToolchainDirectories(join(sandbox.path, "toolchain")),
      createDirectory(templateRoot, { recursive: true }),
    ]);

    const linuxTarget = resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64);
    const expectedTemplate = createTemplateDirectory(templateRoot);
    const toolchain = createToolchain({
      target: linuxTarget,
      toolchainDirectories: directories,
      templates: expectedTemplate,
    });

    const first = await toolchain.discover();
    const second = await toolchain.discover();
    expect(first).toBe(second);
    expect(first.shermesBinary).toBe(directories.binary("shermes"));
    expect(first.clangBinary).toBe(directories.binary("clang"));
    expect(first.lldBinary).toBe(directories.binary("ld.lld"));
    expect(first.clangBuiltinInclude).toBe(clangInclude);
    expect(first.templateDirectory).toEqual(expectedTemplate);
  });

  test("rejects with TargetError when toolchain artifacts are missing", async () => {
    await using emptyDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-targeting-empty-",
    });
    const linuxTarget = resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64);
    await assertRejects(
      () =>
        discoverToolchain(linuxTarget, {
          toolchainDirectories: createToolchainDirectories({ rootDirectory: emptyDirectory.path }),
          templates: createTemplateDirectory(join(emptyDirectory.path, "missing-template")),
        }),
      TargetError,
    );
  });

  test("rejects with TemplateMissing when only the export template directory is missing", async () => {
    await using sandbox = await createTemporaryDirectory({
      prefix: "ttunlov-targeting-template-missing-",
    });
    const { directories } = await createMockToolchainDirectories(join(sandbox.path, "toolchain"));

    const linuxTarget = resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64);
    let caughtError: unknown;
    try {
      await discoverToolchain(linuxTarget, {
        toolchainDirectories: directories,
        templates: createTemplateDirectory(join(sandbox.path, "missing-template")),
      });
    } catch (error: unknown) {
      caughtError = error;
    }

    expect(caughtError instanceof TargetError).toBe(true);
    if (caughtError instanceof TargetError) {
      expect(caughtError.code).toBe("TemplateMissing");
    }
  });
});
