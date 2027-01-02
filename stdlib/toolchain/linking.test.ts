/**
 * In-process tests for `ttunlov:toolchain/linking`.
 */
import type { Toolchain } from "ttunlov:toolchain/targeting";
import {
  createDirectory,
  createTemporaryDirectory,
  exists,
  readText,
  setPermissions,
  writeText,
} from "ttunlov:io/filesystem";
import {
  getArchitecture,
  getOperatingSystem,
  OPERATING_SYSTEM,
} from "ttunlov:platform/operating-system";
import { join } from "ttunlov:platform/path";
import { assertRejects, assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { createLinker, LinkError } from "ttunlov:toolchain/linking";
import {
  createProjectDirectories,
  createTemplateDirectory,
  createToolchainDirectories,
} from "ttunlov:toolchain/pathing";
import {
  createToolchain,
  resolveTarget,
  TARGET_ARCHITECTURES,
  TARGET_PLATFORMS,
} from "ttunlov:toolchain/targeting";

async function writeStubTool(scriptPath: string, logPath: string, toolName: string): Promise<void> {
  const script = [
    "#!/bin/sh",
    `printf '%s:%s\\n' '${toolName}' "$*" >> '${logPath}'`,
    'out=""',
    'while [ "$#" -gt 0 ]; do',
    '  if [ "$1" = "-o" ]; then',
    "    shift",
    '    out="$1"',
    "  fi",
    "  shift",
    "done",
    'if [ -n "$out" ]; then',
    `  printf '%s-artifact\\n' '${toolName}' > "$out"`,
    "fi",
    "",
  ].join("\n");
  await writeText(scriptPath, script);
  await setPermissions(scriptPath, 0o755);
}

describe("LinkError", () => {
  test("preserves Error inheritance, name, message, code, and cause", () => {
    const cause = new Error("lld exited with 1");
    const error = new LinkError("link failed", { code: "ToolFailed", cause });

    expect(error instanceof Error).toBe(true);
    expect(error instanceof LinkError).toBe(true);
    expect(error.name).toBe("LinkError");
    expect(error.message).toBe("link failed");
    expect(error.code).toBe("ToolFailed");
    expect(error.cause).toBe(cause);
  });
});

describe("createLinker", () => {
  test("defaults to host target and debug mode, and validates string options", () => {
    const hostLinker = createLinker();
    expect(hostLinker.targetPlatform).toBe(getOperatingSystem());
    expect(hostLinker.targetArchitecture).toBe(getArchitecture());
    expect(hostLinker.release).toBe(false);

    assertThrows(
      () =>
        createLinker({
          targetPlatform: TARGET_PLATFORMS.ios,
          targetArchitecture: TARGET_ARCHITECTURES.x86_64,
        }),
      LinkError,
    );
  });

  test("honors an injected Toolchain handle and wraps missing toolchain errors as LinkError", async () => {
    await using emptyDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-linking-missing-",
    });
    const customToolchain = createToolchain({
      target: resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.arm64),
      toolchainDirectories: createToolchainDirectories({ rootDirectory: emptyDirectory.path }),
      templates: createTemplateDirectory(join(emptyDirectory.path, "missing-template")),
    });
    const linker = createLinker({ toolchain: customToolchain, release: true });

    expect(linker.targetPlatform).toBe(TARGET_PLATFORMS.linux);
    expect(linker.targetArchitecture).toBe(TARGET_ARCHITECTURES.arm64);
    expect(linker.release).toBe(true);

    await assertRejects(
      () =>
        linker.link({
          code: "console.log(1);",
          appConfigC: "int config = 1;",
          outputPath: join(emptyDirectory.path, "app"),
        }),
      LinkError,
    );
  });

  test("links executables with caching, conditional libtoolchain_bridge.a, and shared hot units", async () => {
    if (getOperatingSystem() === OPERATING_SYSTEM.windows) {
      return;
    }

    await using sandbox = await createTemporaryDirectory({ prefix: "ttunlov-linking-stub-" });
    const binDirectory = join(sandbox.path, "bin");
    const clangInclude = join(sandbox.path, "clang-include");
    const templateDirectory = join(sandbox.path, "template");
    const templateLibDirectory = join(templateDirectory, "lib");
    const cacheDirectory = join(sandbox.path, "cache");
    const logPath = join(sandbox.path, "invocations.log");

    await Promise.all([
      createDirectory(binDirectory, { recursive: true }),
      createDirectory(clangInclude, { recursive: true }),
      createDirectory(templateLibDirectory, { recursive: true }),
    ]);

    const shermesBinary = join(binDirectory, "shermes");
    const clangBinary = join(binDirectory, "clang");
    const lldBinary = join(binDirectory, "ld.lld");
    await Promise.all([
      writeStubTool(shermesBinary, logPath, "shermes"),
      writeStubTool(clangBinary, logPath, "clang"),
      writeStubTool(lldBinary, logPath, "lld"),
      writeText(join(templateLibDirectory, "libhost_runtime.a"), ""),
      writeText(join(templateLibDirectory, "libtoolchain_bridge.a"), ""),
    ]);

    let discoverCalls = 0;
    const target = resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64);
    const resolvedTemplate = createTemplateDirectory(templateDirectory);
    const stubToolchain: Toolchain = {
      target,
      templateDirectory: resolvedTemplate,
      toolchainDirectories: createToolchainDirectories({ rootDirectory: sandbox.path }),
      discover() {
        discoverCalls += 1;
        return Promise.resolve({
          shermesBinary,
          clangBinary,
          lldBinary,
          clangBuiltinInclude: clangInclude,
          templateDirectory: resolvedTemplate,
        });
      },
    };

    const linker = createLinker({
      toolchain: stubToolchain,
      cache: createProjectDirectories(sandbox.path, { cacheDirectory }).cache,
    });
    const firstOutput = join(sandbox.path, "out", "first");
    const firstResult = await linker.link({
      code: 'console.log("hello");',
      appConfigC: "const char *cfg = 0;",
      needsToolchainBridge: false,
      outputPath: firstOutput,
    });

    expect(firstResult.outputPath).toBe(firstOutput);
    expect(await exists(firstOutput)).toBe(true);
    expect(await exists(join(cacheDirectory, firstResult.cacheKey, "app_config.c"))).toBe(true);

    const firstLog = await readText(logPath);
    expect(firstLog).toContain("shermes:");
    expect(firstLog).toContain("clang:");
    expect(firstLog).toContain("lld:");
    expect(firstLog).not.toContain("libtoolchain_bridge.a");
    expect(firstLog).toContain("libhost_runtime.a");

    // Second link with identical inputs must hit the linked-binary cache without invoking tools.
    const secondOutput = join(sandbox.path, "out", "second");
    const secondResult = await linker.link({
      code: 'console.log("hello");',
      appConfigC: "const char *cfg = 0;",
      needsToolchainBridge: false,
      outputPath: secondOutput,
    });
    expect(secondResult.cacheKey).toBe(firstResult.cacheKey);
    expect(await exists(secondOutput)).toBe(true);
    expect(await readText(logPath)).toBe(firstLog);

    // Hot-reload shared unit compilation links with -shared and -fPIC.
    const sharedUnitPath = join(sandbox.path, "out", "unit.so");
    const builtUnitPath = await linker.linkSharedUnit({
      code: 'console.log("hot");',
      outputPath: sharedUnitPath,
    });
    expect(builtUnitPath).toBe(sharedUnitPath);
    expect(await exists(sharedUnitPath)).toBe(true);
    expect(discoverCalls).toBe(2);

    const finalLog = await readText(logPath);
    expect(finalLog).toContain("-fPIC");
    expect(finalLog).toContain("-shared");
  });
});
