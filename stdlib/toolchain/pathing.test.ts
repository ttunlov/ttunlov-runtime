/**
 * In-process tests for `ttunlov:toolchain/pathing`.
 */
import { TTUNLOV_VERSION } from "ttunlov:platform/build";
import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
import { APPLICATION_DIRECTORIES, dirname, join } from "ttunlov:platform/path";
import { getExecutablePath } from "ttunlov:runtime/process";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  CLI_DIRECTORIES,
  createProjectDirectories,
  createTemplateDirectories,
  createTemplateDirectory,
  createToolchainDirectories,
  resolveTemplateTargetDirectory,
  resolveTemplateTripleDirectory,
  resolveTemplateVersionDirectory,
  resolveToolchainBinary,
  TEMPLATE_DIRECTORIES,
  TOOLCHAIN_DIRECTORIES,
} from "ttunlov:toolchain/pathing";
import { resolveTarget, TARGET_ARCHITECTURES, TARGET_PLATFORMS } from "ttunlov:toolchain/targeting";

const CLI_IDENTIFIER = "com.github.ttunlov.ttunlov-runtime.cli";

describe("toolchain/pathing", () => {
  test("exposes CLI_DIRECTORIES namespaced to the ttunlov CLI", () => {
    expect(CLI_DIRECTORIES).toEqual({
      cache: join(dirname(APPLICATION_DIRECTORIES.cache), CLI_IDENTIFIER),
      config: join(dirname(APPLICATION_DIRECTORIES.config), CLI_IDENTIFIER),
      data: join(dirname(APPLICATION_DIRECTORIES.data), CLI_IDENTIFIER),
      state: join(dirname(APPLICATION_DIRECTORIES.state), CLI_IDENTIFIER),
    });
  });

  test("resolves default and overridden ToolchainDirectories", () => {
    const executable = getExecutablePath();
    const expectedRoot = dirname(dirname(executable));
    const suffix = getOperatingSystem() === OPERATING_SYSTEM.windows ? ".exe" : "";

    expect(TOOLCHAIN_DIRECTORIES.executable).toBe(executable);
    expect(TOOLCHAIN_DIRECTORIES.root).toBe(expectedRoot);
    expect(TOOLCHAIN_DIRECTORIES.bin).toBe(join(expectedRoot, "bin"));
    expect(TOOLCHAIN_DIRECTORIES.lib).toBe(join(expectedRoot, "lib"));
    expect(TOOLCHAIN_DIRECTORIES.clangLib).toBe(join(expectedRoot, "lib", "clang"));
    expect(TOOLCHAIN_DIRECTORIES.binary("clang")).toBe(join(expectedRoot, "bin", `clang${suffix}`));
    expect(resolveToolchainBinary("shermes")).toBe(join(expectedRoot, "bin", `shermes${suffix}`));

    const custom = createToolchainDirectories({
      executablePath: "/opt/ttunlov/bin/ttunlov",
      rootDirectory: "/srv/toolchain",
    });
    expect(custom.executable).toBe("/opt/ttunlov/bin/ttunlov");
    expect(custom.root).toBe("/srv/toolchain");
    expect(custom.bin).toBe(join("/srv/toolchain", "bin"));
    expect(custom.lib).toBe(join("/srv/toolchain", "lib"));
    expect(custom.clangLib).toBe(join("/srv/toolchain", "lib", "clang"));
    expect(custom.binary("ld.lld")).toBe(join("/srv/toolchain", "bin", `ld.lld${suffix}`));
  });

  test("resolves concrete TemplateDirectory and versioned TemplateDirectories", () => {
    const single = createTemplateDirectory("/tmp/flat-template");
    expect(single).toEqual({
      root: "/tmp/flat-template",
      lib: join("/tmp/flat-template", "lib"),
      include: join("/tmp/flat-template", "include"),
      dynamicLinker: join("/tmp/flat-template", "dynamic-linker.txt"),
    });

    const expectedRoot = join(CLI_DIRECTORIES.cache, "templates");
    const expectedCurrent = join(expectedRoot, TTUNLOV_VERSION);
    const expectedTripleRoot = join(expectedCurrent, "x86_64-unknown-linux-gnu");
    const linuxTarget = resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64);

    expect(TEMPLATE_DIRECTORIES.root).toBe(expectedRoot);
    expect(TEMPLATE_DIRECTORIES.version).toBe(TTUNLOV_VERSION);
    expect(TEMPLATE_DIRECTORIES.current).toBe(expectedCurrent);
    expect(resolveTemplateVersionDirectory()).toBe(expectedCurrent);
    expect(resolveTemplateVersionDirectory("0.1.0")).toBe(join(expectedRoot, "0.1.0"));
    expect(resolveTemplateTripleDirectory("x86_64-unknown-linux-gnu")).toEqual({
      root: expectedTripleRoot,
      lib: join(expectedTripleRoot, "lib"),
      include: join(expectedTripleRoot, "include"),
      dynamicLinker: join(expectedTripleRoot, "dynamic-linker.txt"),
    });
    expect(resolveTemplateTargetDirectory(linuxTarget).root).toBe(expectedTripleRoot);

    const customByCache = createTemplateDirectories({
      cacheDirectory: "/tmp/custom-cache",
      version: "0.9.0",
    });
    expect(customByCache.root).toBe(join("/tmp/custom-cache", "templates"));
    expect(customByCache.current).toBe(join("/tmp/custom-cache", "templates", "0.9.0"));
    expect(customByCache.targetDirectory(linuxTarget, "0.8.0").root).toBe(
      join("/tmp/custom-cache", "templates", "0.8.0", "x86_64-unknown-linux-gnu"),
    );

    const customByRoot = createTemplateDirectories({
      rootDirectory: "/tmp/direct-templates",
      version: "0.5.0",
    });
    expect(customByRoot.root).toBe("/tmp/direct-templates");
    expect(customByRoot.current).toBe(join("/tmp/direct-templates", "0.5.0"));
  });

  test("resolves default and overridden ProjectDirectories", () => {
    const project = createProjectDirectories("/workspace/app");
    expect(project).toEqual({
      root: "/workspace/app",
      manifest: join("/workspace/app", "ttunlov.toml"),
      state: join("/workspace/app", ".ttunlov"),
      cache: {
        root: join("/workspace/app", ".ttunlov", "cache"),
        bundler: join("/workspace/app", ".ttunlov", "cache", "bundler"),
        run: join("/workspace/app", ".ttunlov", "run"),
        testShards: join("/workspace/app", ".ttunlov", "cache", "test-shards"),
        typecheckBuildInfo: join("/workspace/app", ".ttunlov", "cache", "tsbuildinfo.json"),
      },
    });

    const overridden = createProjectDirectories("/workspace/app", {
      stateDirectory: "/tmp/state",
      cacheDirectory: "/tmp/cache",
    });
    expect(overridden.state).toBe("/tmp/state");
    expect(overridden.cache.root).toBe("/tmp/cache");
    expect(overridden.cache.bundler).toBe(join("/tmp/cache", "bundler"));
    expect(overridden.cache.run).toBe(join("/tmp/state", "run"));
    expect(overridden.cache.testShards).toBe(join("/tmp/cache", "test-shards"));
    expect(overridden.cache.typecheckBuildInfo).toBe(join("/tmp/cache", "tsbuildinfo.json"));
  });

  test("validates empty string arguments", () => {
    assertThrows(() => createProjectDirectories(""), TypeError);
    assertThrows(() => createProjectDirectories(".", { stateDirectory: "" }), TypeError);
    assertThrows(() => createProjectDirectories(".", { cacheDirectory: "  " }), TypeError);
    assertThrows(() => createToolchainDirectories({ executablePath: "" }), TypeError);
    assertThrows(() => createToolchainDirectories({ rootDirectory: "   " }), TypeError);
    assertThrows(() => TOOLCHAIN_DIRECTORIES.binary(""), TypeError);
    assertThrows(() => createTemplateDirectory(""), TypeError);
    assertThrows(() => createTemplateDirectory("  "), TypeError);
    assertThrows(() => createTemplateDirectories({ cacheDirectory: "" }), TypeError);
    assertThrows(() => createTemplateDirectories({ rootDirectory: "" }), TypeError);
    assertThrows(() => createTemplateDirectories({ version: " " }), TypeError);
    assertThrows(() => TEMPLATE_DIRECTORIES.versionDirectory(""), TypeError);
    assertThrows(() => TEMPLATE_DIRECTORIES.tripleDirectory(""), TypeError);
    assertThrows(
      () => TEMPLATE_DIRECTORIES.tripleDirectory("x86_64-unknown-linux-gnu", ""),
      TypeError,
    );
  });
});
