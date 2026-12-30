/**
 * `ttunlov:toolchain/bundling`: Project-scoped library and application bundler
 * with declaration emission and Svelte 5 compilation.
 * Performs syntax stripping without type-checking (use
 * `ttunlov:toolchain/typechecking` separately to validate types).
 */

import type { Architecture, OperatingSystem } from "ttunlov:platform/operating-system";
import type { ProjectDirectories } from "ttunlov:toolchain/pathing";
import { assertNonEmptyString } from "ttunlov:toolchain/_internal";

declare const $ttunlov_toolchain_bundling_bridge: __TtunlovHostChannelBridge;

/**
 * Options for constructing a `BundleError`.
 *
 * @example
 * ```ts
 * import type { BundleErrorOptions } from "ttunlov:toolchain/bundling";
 * import { BundleError } from "ttunlov:toolchain/bundling";
 *
 * const options: BundleErrorOptions = { code: "ResolutionError" };
 * throw new BundleError("Failed to resolve entry module", options);
 * ```
 */
export interface BundleErrorOptions extends ErrorOptions {
  /** Machine-readable error category (for example `"IOError"`, `"ResolutionError"`, or `"BundleError"`). */
  readonly code?: string;
}

/**
 * Thrown or rejected when bundling a library or application entry point fails
 * during resolution, syntax transformation, bundling, or `.d.ts` rollup.
 *
 * @example
 * ```ts
 * import { BundleError, createBundler } from "ttunlov:toolchain/bundling";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const bundler = createBundler({ project: createProjectDirectories("/nonexistent/project") });
 * try {
 *   await bundler.bundleLibrary({ entryPath: "src/mod.ts" });
 * } catch (error: unknown) {
 *   if (error instanceof BundleError) {
 *     console.error(error.code, error.message);
 *   }
 * }
 * ```
 */
export class BundleError extends Error {
  /** Machine-readable error category, when reported by the bundler. */
  readonly code: string | undefined;

  /**
   * Creates a new `BundleError`.
   *
   * @param message Human-readable description of the bundling failure.
   * @param options Optional `BundleErrorOptions` carrying a `code` or `cause`.
   */
  constructor(message?: string, options?: BundleErrorOptions) {
    super(message, options);
    this.name = "BundleError";
    this.code = options?.code;
  }
}

/**
 * Configuration options for `createBundler()`.
 *
 * @example
 * ```ts
 * import type { BundlerOptions } from "ttunlov:toolchain/bundling";
 * import { createBundler } from "ttunlov:toolchain/bundling";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const options: BundlerOptions = {
 *   project: createProjectDirectories("."),
 *   shouldUseCache: true,
 * };
 * const bundler = createBundler(options);
 * console.log(bundler.project.root);
 * ```
 */
export interface BundlerOptions {
  /** Project directory layout used to resolve `importmap.json`, relative entries, and bundler cache paths. */
  readonly project: ProjectDirectories;
  /**
   * Whether to read and write incremental bundler cache artifacts under `project.cache.bundler`.
   *
   * @default `true`
   */
  readonly shouldUseCache?: boolean;
}

/**
 * Per-entry options passed to `Bundler.bundleLibrary()`.
 *
 * @example
 * ```ts
 * import type { LibraryBundleOptions } from "ttunlov:toolchain/bundling";
 * import { createBundler } from "ttunlov:toolchain/bundling";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const bundler = createBundler({ project: createProjectDirectories(".") });
 * const options: LibraryBundleOptions = {
 *   entryPath: "src/mod.ts",
 *   declarations: true,
 *   sourceMap: true,
 * };
 * const result = await bundler.bundleLibrary(options);
 * console.log(result.code.length);
 * ```
 */
export interface LibraryBundleOptions {
  /**
   * Emit a rolled-up `.d.ts` declaration string alongside the ES module.
   *
   * @default `false`
   */
  readonly declarations?: boolean;
  /** Entry `.ts`, `.tsx`, `.js`, `.jsx`, or `.svelte` file path (relative to `project.root` or absolute). */
  readonly entryPath: string;
  /**
   * Emit a Source Map v3 JSON string.
   *
   * @default `true`
   */
  readonly sourceMap?: boolean;
}

/**
 * In-memory output produced by `Bundler.bundleLibrary()`.
 *
 * @example
 * ```ts
 * import type { LibraryBundleResult } from "ttunlov:toolchain/bundling";
 * import { createBundler } from "ttunlov:toolchain/bundling";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const bundler = createBundler({ project: createProjectDirectories(".") });
 * const result: LibraryBundleResult = await bundler.bundleLibrary({
 *   entryPath: "src/mod.ts",
 *   declarations: true,
 * });
 * console.log(result.code.length, result.sourceMap !== undefined, result.declarations !== undefined);
 * ```
 */
export interface LibraryBundleResult {
  /** Standard ES module JavaScript keeping `ttunlov:*` and `svelte/*` specifiers external. */
  readonly code: string;
  /** Rolled-up `.d.ts` declaration text, when `declarations` is `true`. */
  readonly declarations?: string;
  /** Source Map v3 JSON string, when `sourceMap` is enabled. */
  readonly sourceMap?: string;
}

/**
 * Per-entry options passed to `Bundler.bundleApplication()`.
 *
 * @example
 * ```ts
 * import type { ApplicationBundleOptions } from "ttunlov:toolchain/bundling";
 * import { createBundler } from "ttunlov:toolchain/bundling";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const bundler = createBundler({ project: createProjectDirectories(".") });
 * const options: ApplicationBundleOptions = {
 *   entryPath: "src/mod.ts",
 *   sourceMap: true,
 * };
 * const result = await bundler.bundleApplication(options);
 * console.log(result.usedModules);
 * ```
 */
export interface ApplicationBundleOptions {
  /** Entry `.ts`, `.tsx`, `.js`, `.jsx`, or `.svelte` file path (relative to `project.root` or absolute). */
  readonly entryPath: string;
  /**
   * Whether this bundle targets a `--release` build.
   *
   * @default `minify` or `false`
   */
  readonly isRelease?: boolean;
  /**
   * Minify bundled JavaScript output.
   *
   * @default `false`
   */
  readonly minify?: boolean;
  /**
   * Emit a Source Map v3 JSON string.
   *
   * @default `true`
   */
  readonly sourceMap?: boolean;
  /**
   * Target CPU architecture injected into `ttunlov:platform/build`.
   *
   * @default host architecture
   */
  readonly targetArchitecture?: Architecture;
  /**
   * Target operating system injected into `ttunlov:platform/build`.
   *
   * @default host operating system
   */
  readonly targetOperatingSystem?: OperatingSystem;
  /**
   * Target triple injected into `ttunlov:platform/build`.
   *
   * @default host triple
   */
  readonly targetTriple?: string;
}

/**
 * In-memory output produced by `Bundler.bundleApplication()`.
 *
 * @example
 * ```ts
 * import type { ApplicationBundleResult } from "ttunlov:toolchain/bundling";
 * import { createBundler } from "ttunlov:toolchain/bundling";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const bundler = createBundler({ project: createProjectDirectories(".") });
 * const result: ApplicationBundleResult = await bundler.bundleApplication({
 *   entryPath: "src/mod.ts",
 * });
 * console.log(result.code.length, result.workers.length, result.usedModules);
 * ```
 */
export interface ApplicationBundleResult {
  /** Bundled main application JavaScript with `ttunlov:*` and `svelte/*` inlined. */
  readonly code: string;
  /** Canonical filesystem paths of all transitive source, asset, and config inputs read during bundling. */
  readonly inputFiles?: readonly string[];
  /** Source Map v3 JSON string, when `sourceMap` is enabled. */
  readonly sourceMap?: string;
  /** Surviving tree-shaken `ttunlov:*` module specifiers across main and worker bundles. */
  readonly usedModules: readonly string[];
  /** Bundled static worker entry scripts (`entryId = 1..N`). */
  readonly workers: readonly string[];
}

/**
 * Project-scoped library and application bundler handle returned by
 * `createBundler()`.
 *
 * @example
 * ```ts
 * import type { Bundler } from "ttunlov:toolchain/bundling";
 * import { createBundler } from "ttunlov:toolchain/bundling";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const bundler: Bundler = createBundler({ project: createProjectDirectories(".") });
 * const app = await bundler.bundleApplication({ entryPath: "src/mod.ts" });
 * console.log(app.code.length, app.usedModules);
 * ```
 */
export interface Bundler {
  /** Project directory layout bound to this bundler. */
  readonly project: ProjectDirectories;
  /** Whether incremental bundler caching is enabled. */
  readonly shouldUseCache: boolean;
  /**
   * Bundles `options.entryPath` (and any static worker entries) for standalone
   * application compilation with `ttunlov:*` and `svelte/*` inlined.
   *
   * @param options Entry path and application output options.
   * @returns In-memory `ApplicationBundleResult` containing bundled `code`, `workers`, optional `sourceMap`, and surviving `usedModules`.
   * @throws `BundleError` If module resolution, Svelte compilation, or bundling fails.
   * @throws `TypeError` If `options.entryPath` is not a non-empty string.
   */
  bundleApplication(options: ApplicationBundleOptions): Promise<ApplicationBundleResult>;
  /**
   * Bundles `options.entryPath` into a standard ES module library keeping
   * `ttunlov:*` and `svelte/*` external, with optional source map and
   * rolled-up `.d.ts` declarations.
   *
   * @param options Entry path and library output options.
   * @returns In-memory `LibraryBundleResult`.
   * @throws `BundleError` If module resolution, syntax transformation, bundling, or `.d.ts` rollup fails.
   * @throws `TypeError` If `options.entryPath` is not a non-empty string.
   */
  bundleLibrary(options: LibraryBundleOptions): Promise<LibraryBundleResult>;
}

const BUNDLING_CHANNEL = $ttunlov_create_host_channel(
  typeof $ttunlov_toolchain_bundling_bridge === "undefined"
    ? undefined
    : $ttunlov_toolchain_bundling_bridge,
  {
    defaultErrorName: "BundleError",
    errorConstructors: {
      BundleError,
      TypeError,
    },
  },
);

/**
 * Creates a project-scoped `Bundler` bound to `options.project`.
 *
 * @param options Project directory layout and cache toggle.
 * @returns Read-only `Bundler` handle.
 * @supports native
 *
 * @example
 * ```ts
 * import { createBundler } from "ttunlov:toolchain/bundling";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const bundler = createBundler({ project: createProjectDirectories(".") });
 * const app = await bundler.bundleApplication({ entryPath: "src/mod.ts" });
 * console.log(app.usedModules);
 * ```
 */
export function createBundler(options: BundlerOptions): Bundler {
  const project = options.project;
  const shouldUseCache = options.shouldUseCache ?? true;
  const projectRoot = project.root;
  const cacheDirectory = shouldUseCache ? project.cache.bundler : undefined;

  return {
    project,
    shouldUseCache,

    bundleLibrary(bundleOptions: LibraryBundleOptions): Promise<LibraryBundleResult> {
      try {
        assertNonEmptyString(bundleOptions.entryPath, "options.entryPath");

        const payload: Readonly<Record<string, unknown>> = {
          projectRoot,
          ...(cacheDirectory === undefined ? {} : { cacheDirectory }),
          entryPath: bundleOptions.entryPath,
          declarations: bundleOptions.declarations ?? false,
          sourceMap: bundleOptions.sourceMap ?? true,
        };
        return Promise.resolve(
          BUNDLING_CHANNEL.call<LibraryBundleResult>("bundleLibrary", payload),
        );
      } catch (error: unknown) {
        return Promise.reject(error);
      }
    },

    bundleApplication(bundleOptions: ApplicationBundleOptions): Promise<ApplicationBundleResult> {
      try {
        assertNonEmptyString(bundleOptions.entryPath, "options.entryPath");

        const payload: Readonly<Record<string, unknown>> = {
          projectRoot,
          ...(cacheDirectory === undefined ? {} : { cacheDirectory }),
          entryPath: bundleOptions.entryPath,
          minify: bundleOptions.minify ?? false,
          sourceMap: bundleOptions.sourceMap ?? true,
          ...(bundleOptions.targetTriple === undefined
            ? {}
            : { targetTriple: bundleOptions.targetTriple }),
          ...(bundleOptions.targetArchitecture === undefined
            ? {}
            : { targetArchitecture: bundleOptions.targetArchitecture }),
          ...(bundleOptions.targetOperatingSystem === undefined
            ? {}
            : { targetOperatingSystem: bundleOptions.targetOperatingSystem }),
          ...(bundleOptions.isRelease === undefined ? {} : { isRelease: bundleOptions.isRelease }),
        };
        return Promise.resolve(
          BUNDLING_CHANNEL.call<ApplicationBundleResult>("bundleApplication", payload),
        );
      } catch (error: unknown) {
        return Promise.reject(error);
      }
    },
  };
}
