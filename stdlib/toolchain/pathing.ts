/**
 * `ttunlov:toolchain/pathing`: Resolves `ttunlov` CLI directories, bundled
 * toolchain directory layouts, concrete export template directories, and
 * versioned export template cache layouts.
 *
 * @module
 */
import type { ApplicationDirectories } from "ttunlov:platform/path";
import type { ResolvedTarget, TargetSlice } from "ttunlov:toolchain/targeting";
import { TTUNLOV_VERSION } from "ttunlov:platform/build";
import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
import { APPLICATION_DIRECTORIES, dirname, join } from "ttunlov:platform/path";
import { getExecutablePath } from "ttunlov:runtime/process";
import {
  assertNonEmptyString,
  assertOptionalNonEmptyString,
} from "ttunlov:toolchain/_internal/validation";

const TTUNLOV_CLI_IDENTIFIER = "com.github.ttunlov.ttunlov-runtime.cli";

function resolveCLIDirectories(): ApplicationDirectories {
  return {
    cache: join(dirname(APPLICATION_DIRECTORIES.cache), TTUNLOV_CLI_IDENTIFIER),
    config: join(dirname(APPLICATION_DIRECTORIES.config), TTUNLOV_CLI_IDENTIFIER),
    data: join(dirname(APPLICATION_DIRECTORIES.data), TTUNLOV_CLI_IDENTIFIER),
    state: join(dirname(APPLICATION_DIRECTORIES.state), TTUNLOV_CLI_IDENTIFIER),
  };
}

/**
 * Standard directory paths (`cache`, `config`, `data`, `state`) namespaced to
 * the `ttunlov` CLI (`com.github.ttunlov.ttunlov-runtime.cli`).
 *
 * @supports native
 *
 * @example
 * ```ts
 * import { CLI_DIRECTORIES } from "ttunlov:toolchain/pathing";
 *
 * console.log(CLI_DIRECTORIES.cache, CLI_DIRECTORIES.config);
 * ```
 */
export const CLI_DIRECTORIES: ApplicationDirectories = /* #__PURE__ */ resolveCLIDirectories();

/**
 * Configuration options for `createToolchainDirectories()`.
 *
 * @example
 * ```ts
 * import type { ToolchainDirectoriesOptions } from "ttunlov:toolchain/pathing";
 * import { createToolchainDirectories } from "ttunlov:toolchain/pathing";
 *
 * const options: ToolchainDirectoriesOptions = { rootDirectory: "/opt/ttunlov" };
 * const directories = createToolchainDirectories(options);
 * console.log(directories.bin);
 * ```
 */
export interface ToolchainDirectoriesOptions {
  /**
   * Override for the executable path used to derive the toolchain root.
   *
   * @default `getExecutablePath()`
   */
  readonly executablePath?: string;
  /**
   * Explicit bundled toolchain root directory override (containing `bin/` and `lib/clang/`).
   *
   * @default `dirname(dirname(executablePath))`
   */
  readonly rootDirectory?: string;
}

/**
 * Bundled toolchain directory layout bound to an installation root and
 * executable path.
 *
 * @example
 * ```ts
 * import type { ToolchainDirectories } from "ttunlov:toolchain/pathing";
 * import { createToolchainDirectories } from "ttunlov:toolchain/pathing";
 *
 * const directories: ToolchainDirectories = createToolchainDirectories();
 * console.log(directories.binary("clang"), directories.clangLib);
 * ```
 */
export interface ToolchainDirectories {
  /** Directory containing bundled toolchain executables (`<root>/bin`). */
  readonly bin: string;
  /** Directory containing Clang builtin header versions (`<root>/lib/clang`). */
  readonly clangLib: string;
  /** Absolute path to the executable associated with this toolchain layout. */
  readonly executable: string;
  /** Bundled toolchain library directory (`<root>/lib`). */
  readonly lib: string;
  /** Bundled toolchain installation root directory. */
  readonly root: string;
  /**
   * Resolves the path to a bundled executable inside `bin`, appending `.exe` on Windows.
   *
   * @param name Base executable filename without platform extension (for example `"clang"`).
   * @returns Full path to the bundled executable.
   */
  readonly binary: (name: string) => string;
}

/**
 * Directory layout of a single concrete export template (`root`, `lib`,
 * `include`, and `dynamicLinker`).
 *
 * @example
 * ```ts
 * import type { TemplateDirectory } from "ttunlov:toolchain/pathing";
 * import { createTemplateDirectory } from "ttunlov:toolchain/pathing";
 *
 * const template: TemplateDirectory = createTemplateDirectory("templates/linux/x86-64");
 * console.log(template.lib, template.include);
 * ```
 */
export interface TemplateDirectory {
  /** Path to the dynamic linker metadata file (`<root>/dynamic-linker.txt`). */
  readonly dynamicLinker: string;
  /** Path to the template C header directory (`<root>/include`). */
  readonly include: string;
  /** Path to the template static library directory (`<root>/lib`). */
  readonly lib: string;
  /** Root directory of this concrete export template. */
  readonly root: string;
}

/**
 * Configuration options for `createTemplateDirectories()`.
 *
 * @example
 * ```ts
 * import type { TemplateDirectoriesOptions } from "ttunlov:toolchain/pathing";
 * import { createTemplateDirectories } from "ttunlov:toolchain/pathing";
 *
 * const options: TemplateDirectoriesOptions = { version: "0.2.1" };
 * const directories = createTemplateDirectories(options);
 * console.log(directories.current);
 * ```
 */
export interface TemplateDirectoriesOptions {
  /**
   * Override for the base cache directory under which `templates/` is stored.
   * Ignored when `rootDirectory` is also provided.
   *
   * @default `CLI_DIRECTORIES.cache`
   */
  readonly cacheDirectory?: string;
  /**
   * Explicit unversioned export templates root directory override.
   *
   * @default `join(cacheDirectory, "templates")`
   */
  readonly rootDirectory?: string;
  /**
   * Default toolchain version bound to this template directory layout.
   *
   * @default `TTUNLOV_VERSION`
   */
  readonly version?: string;
}

/**
 * Versioned export template cache directory layout bound to an unversioned
 * root and default toolchain version.
 *
 * @example
 * ```ts
 * import type { TemplateDirectories } from "ttunlov:toolchain/pathing";
 * import { resolveHostTarget } from "ttunlov:toolchain/targeting";
 * import { createTemplateDirectories } from "ttunlov:toolchain/pathing";
 *
 * const directories: TemplateDirectories = createTemplateDirectories();
 * console.log(directories.targetDirectory(resolveHostTarget()).root);
 * ```
 */
export interface TemplateDirectories {
  /** Version-scoped export templates directory for `version` (`<root>/<version>`). */
  readonly current: string;
  /** Unversioned root directory storing versioned export template caches. */
  readonly root: string;
  /** Default toolchain version bound to this layout. */
  readonly version: string;
  /**
   * Resolves the concrete `TemplateDirectory` for a `ResolvedTarget` or `TargetSlice`.
   *
   * @param target Resolved compilation target or concrete target slice.
   * @param version Optional version override. Defaults to this layout's `version`.
   * @returns Concrete `TemplateDirectory` under `<root>/<version>/<triple>`.
   */
  readonly targetDirectory: (
    target: ResolvedTarget | TargetSlice,
    version?: string,
  ) => TemplateDirectory;
  /**
   * Resolves the concrete `TemplateDirectory` for a target `triple`.
   *
   * @param triple Target triple string (for example `"x86_64-unknown-linux-gnu"`).
   * @param version Optional version override. Defaults to this layout's `version`.
   * @returns Concrete `TemplateDirectory` under `<root>/<version>/<triple>`.
   */
  readonly tripleDirectory: (triple: string, version?: string) => TemplateDirectory;
  /**
   * Resolves the version-scoped export templates directory for `version`.
   *
   * @param version Optional version override. Defaults to this layout's `version`.
   * @returns Filesystem path to `<root>/<version>`.
   */
  readonly versionDirectory: (version?: string) => string;
}

/**
 * Configuration options for `createProjectDirectories()`.
 *
 * @example
 * ```ts
 * import type { ProjectDirectoriesOptions } from "ttunlov:toolchain/pathing";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const options: ProjectDirectoriesOptions = { stateDirectory: "/tmp/project-state" };
 * const project = createProjectDirectories(".", options);
 * console.log(project.cache.root);
 * ```
 */
export interface ProjectDirectoriesOptions {
  /**
   * Override for the project build cache root directory.
   *
   * @default `join(stateDirectory, "cache")`
   */
  readonly cacheDirectory?: string;
  /**
   * Override for the project state directory.
   *
   * @default `join(rootDirectory, ".ttunlov")`
   */
  readonly stateDirectory?: string;
}

/**
 * Project-scoped cache directory and incremental build metadata paths under a
 * `ProjectDirectories` layout.
 *
 * @example
 * ```ts
 * import type { ProjectCacheDirectories } from "ttunlov:toolchain/pathing";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const cache: ProjectCacheDirectories = createProjectDirectories(".").cache;
 * console.log(cache.root, cache.bundler, cache.typecheckBuildInfo);
 * ```
 */
export interface ProjectCacheDirectories {
  /** Bundler incremental cache directory (`<cache>/bundler`). */
  readonly bundler: string;
  /** Project build cache root directory (`<state>/cache`). */
  readonly root: string;
  /** Incremental `run` binary and key cache directory (`<state>/run`). */
  readonly run: string;
  /** Test runner shard binary cache directory (`<cache>/test-shards`). */
  readonly testShards: string;
  /** Type-checker incremental `.tsbuildinfo` file path (`<cache>/tsbuildinfo.json`). */
  readonly typecheckBuildInfo: string;
}

/**
 * Project root, manifest, state, and cache directory layout created by
 * `createProjectDirectories()`.
 *
 * @example
 * ```ts
 * import type { ProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const project: ProjectDirectories = createProjectDirectories(".");
 * console.log(project.manifest, project.cache.bundler);
 * ```
 */
export interface ProjectDirectories {
  /** Project build and incremental execution cache paths. */
  readonly cache: ProjectCacheDirectories;
  /** Project manifest file path (`<root>/ttunlov.toml`). */
  readonly manifest: string;
  /** Project root directory path. */
  readonly root: string;
  /** Project toolchain state directory (`<root>/.ttunlov`). */
  readonly state: string;
}

/**
 * Creates a `ProjectDirectories` layout rooted at `rootDirectory`.
 *
 * @param rootDirectory Project root directory path.
 * @param options Optional state and cache directory overrides.
 * @returns Configured `ProjectDirectories` handle.
 * @throws `TypeError` When `rootDirectory` or any provided string option is empty.
 *
 * @example
 * ```ts
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const project = createProjectDirectories(".");
 * console.log(project.root, project.cache.root);
 * ```
 */
export function createProjectDirectories(
  rootDirectory: string,
  options?: ProjectDirectoriesOptions,
): ProjectDirectories {
  assertNonEmptyString(rootDirectory, "rootDirectory");
  assertOptionalNonEmptyString(options?.stateDirectory, "options.stateDirectory");
  assertOptionalNonEmptyString(options?.cacheDirectory, "options.cacheDirectory");

  const state = options?.stateDirectory ?? join(rootDirectory, ".ttunlov");
  const cacheRoot = options?.cacheDirectory ?? join(state, "cache");
  return {
    root: rootDirectory,
    manifest: join(rootDirectory, "ttunlov.toml"),
    state,
    cache: {
      root: cacheRoot,
      bundler: join(cacheRoot, "bundler"),
      run: join(state, "run"),
      testShards: join(cacheRoot, "test-shards"),
      typecheckBuildInfo: join(cacheRoot, "tsbuildinfo.json"),
    },
  };
}

/**
 * Creates a `ToolchainDirectories` handle bound to an optional executable path
 * or installation root directory override.
 *
 * @param options Optional executable path and toolchain root directory overrides.
 * @returns Configured `ToolchainDirectories` handle.
 * @supports native
 * @throws `TypeError` When any provided string option is empty.
 *
 * @example
 * ```ts
 * import { createToolchainDirectories } from "ttunlov:toolchain/pathing";
 *
 * const directories = createToolchainDirectories({ rootDirectory: "/opt/ttunlov" });
 * console.log(directories.binary("shermes"));
 * ```
 */
export function createToolchainDirectories(
  options?: ToolchainDirectoriesOptions,
): ToolchainDirectories {
  assertOptionalNonEmptyString(options?.executablePath, "options.executablePath");
  assertOptionalNonEmptyString(options?.rootDirectory, "options.rootDirectory");

  const executable = options?.executablePath ?? getExecutablePath();
  const root = options?.rootDirectory ?? dirname(dirname(executable));
  const bin = join(root, "bin");
  const lib = join(root, "lib");
  const clangLib = join(lib, "clang");
  const executableSuffix = getOperatingSystem() === OPERATING_SYSTEM.windows ? ".exe" : "";

  return {
    bin,
    clangLib,
    executable,
    lib,
    root,
    binary: (name: string): string => {
      assertNonEmptyString(name, "name");
      return join(bin, `${name}${executableSuffix}`);
    },
  };
}

/**
 * Creates a concrete `TemplateDirectory` handle rooted at `rootDirectory`.
 *
 * @param rootDirectory Root directory containing `lib/` and `include/`.
 * @returns Configured `TemplateDirectory` handle.
 * @throws `TypeError` When `rootDirectory` is empty.
 *
 * @example
 * ```ts
 * import { createTemplateDirectory } from "ttunlov:toolchain/pathing";
 *
 * const template = createTemplateDirectory("templates/linux/x86-64");
 * console.log(template.lib);
 * ```
 */
export function createTemplateDirectory(rootDirectory: string): TemplateDirectory {
  assertNonEmptyString(rootDirectory, "rootDirectory");
  return {
    dynamicLinker: join(rootDirectory, "dynamic-linker.txt"),
    include: join(rootDirectory, "include"),
    lib: join(rootDirectory, "lib"),
    root: rootDirectory,
  };
}

/**
 * Creates a `TemplateDirectories` handle bound to an optional cache root,
 * templates root directory, and default toolchain version.
 *
 * @param options Optional cache directory, templates root directory, and version overrides.
 * @returns Configured `TemplateDirectories` handle.
 * @supports native
 * @throws `TypeError` When any provided string option is empty.
 *
 * @example
 * ```ts
 * import { createTemplateDirectories } from "ttunlov:toolchain/pathing";
 *
 * const directories = createTemplateDirectories({ version: "0.2.1" });
 * console.log(directories.tripleDirectory("x86_64-unknown-linux-gnu").root);
 * ```
 */
export function createTemplateDirectories(
  options?: TemplateDirectoriesOptions,
): TemplateDirectories {
  assertOptionalNonEmptyString(options?.cacheDirectory, "options.cacheDirectory");
  assertOptionalNonEmptyString(options?.rootDirectory, "options.rootDirectory");
  assertOptionalNonEmptyString(options?.version, "options.version");

  const root =
    options?.rootDirectory ?? join(options?.cacheDirectory ?? CLI_DIRECTORIES.cache, "templates");
  const version = options?.version ?? TTUNLOV_VERSION;
  const current = join(root, version);

  const versionDirectory = (targetVersion: string = version): string => {
    assertNonEmptyString(targetVersion, "version");
    return join(root, targetVersion);
  };

  const tripleDirectory = (triple: string, targetVersion: string = version): TemplateDirectory => {
    assertNonEmptyString(triple, "triple");
    assertNonEmptyString(targetVersion, "version");
    return createTemplateDirectory(join(root, targetVersion, triple));
  };

  return {
    current,
    root,
    version,
    versionDirectory,
    tripleDirectory,
    targetDirectory: (
      target: ResolvedTarget | TargetSlice,
      targetVersion: string = version,
    ): TemplateDirectory => {
      const triple = "primaryTriple" in target ? target.primaryTriple : target.clangTriple;
      return tripleDirectory(triple, targetVersion);
    },
  };
}

const defaultToolchainDirectories: ToolchainDirectories =
  /* #__PURE__ */ createToolchainDirectories();

const defaultTemplateDirectories: TemplateDirectories = /* #__PURE__ */ createTemplateDirectories();

/**
 * Default bundled toolchain directory layout for the running executable.
 *
 * @supports native
 *
 * @example
 * ```ts
 * import { TOOLCHAIN_DIRECTORIES } from "ttunlov:toolchain/pathing";
 *
 * console.log(TOOLCHAIN_DIRECTORIES.root, TOOLCHAIN_DIRECTORIES.bin);
 * ```
 */
export const TOOLCHAIN_DIRECTORIES: ToolchainDirectories = defaultToolchainDirectories;

/**
 * Default export template cache directory layout for the `ttunlov` CLI.
 *
 * @supports native
 *
 * @example
 * ```ts
 * import { TEMPLATE_DIRECTORIES } from "ttunlov:toolchain/pathing";
 *
 * console.log(TEMPLATE_DIRECTORIES.root, TEMPLATE_DIRECTORIES.current);
 * ```
 */
export const TEMPLATE_DIRECTORIES: TemplateDirectories = defaultTemplateDirectories;

/**
 * Resolves the path to a bundled executable in the default toolchain layout.
 *
 * @param name Base executable filename without platform extension.
 * @returns Full path to the bundled executable.
 * @supports native
 *
 * @example
 * ```ts
 * import { resolveToolchainBinary } from "ttunlov:toolchain/pathing";
 *
 * console.log(resolveToolchainBinary("clang"));
 * ```
 */
export const resolveToolchainBinary: ToolchainDirectories["binary"] =
  defaultToolchainDirectories.binary;

/**
 * Resolves a version-scoped export templates directory in the default template layout.
 *
 * @param version Optional version override. Defaults to `TTUNLOV_VERSION`.
 * @returns Filesystem path to `<templatesRoot>/<version>`.
 * @supports native
 *
 * @example
 * ```ts
 * import { resolveTemplateVersionDirectory } from "ttunlov:toolchain/pathing";
 *
 * console.log(resolveTemplateVersionDirectory());
 * ```
 */
export const resolveTemplateVersionDirectory: TemplateDirectories["versionDirectory"] =
  defaultTemplateDirectories.versionDirectory;

/**
 * Resolves a concrete `TemplateDirectory` for a target triple in the default layout.
 *
 * @param triple Target triple string.
 * @param version Optional version override. Defaults to `TTUNLOV_VERSION`.
 * @returns Concrete `TemplateDirectory` under `<templatesRoot>/<version>/<triple>`.
 * @supports native
 *
 * @example
 * ```ts
 * import { resolveTemplateTripleDirectory } from "ttunlov:toolchain/pathing";
 *
 * console.log(resolveTemplateTripleDirectory("x86_64-unknown-linux-gnu").root);
 * ```
 */
export const resolveTemplateTripleDirectory: TemplateDirectories["tripleDirectory"] =
  defaultTemplateDirectories.tripleDirectory;

/**
 * Resolves a concrete `TemplateDirectory` for a `ResolvedTarget` or `TargetSlice`
 * in the default layout.
 *
 * @param target Resolved compilation target or concrete target slice.
 * @param version Optional version override. Defaults to `TTUNLOV_VERSION`.
 * @returns Concrete `TemplateDirectory` under `<templatesRoot>/<version>/<triple>`.
 * @supports native
 *
 * @example
 * ```ts
 * import { resolveHostTarget } from "ttunlov:toolchain/targeting";
 * import { resolveTemplateTargetDirectory } from "ttunlov:toolchain/pathing";
 *
 * console.log(resolveTemplateTargetDirectory(resolveHostTarget()).root);
 * ```
 */
export const resolveTemplateTargetDirectory: TemplateDirectories["targetDirectory"] =
  defaultTemplateDirectories.targetDirectory;
