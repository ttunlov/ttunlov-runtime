/**
 * Ahead-of-time application preparation
 * (syntax lowering, two-domain capability liveness analysis, `__boot` closure
 * wrapping, source-map shifting, and `app_config.c` bootstrap generation).
 *
 * @module ttunlov:toolchain/compiling
 */

import {
  assertNonEmptyString,
  assertOptionalNonEmptyString,
} from "ttunlov:toolchain/_internal/validation";

declare const $ttunlov_toolchain_compiling_bridge: __TtunlovHostChannelBridge;

/**
 * Options for constructing a `CompileError`.
 *
 * @example
 * ```ts
 * import type { CompileErrorOptions } from "ttunlov:toolchain/compiling";
 * import { CompileError } from "ttunlov:toolchain/compiling";
 *
 * const options: CompileErrorOptions = { code: "SourceMapError" };
 * throw new CompileError("Failed to shift source map for __boot", options);
 * ```
 */
export interface CompileErrorOptions extends ErrorOptions {
  /** Machine-readable error category (for example `"IOError"` or `"SourceMapError"`). */
  readonly code?: string;
}

/**
 * Thrown or rejected when preparing ahead-of-time compilation artifacts fails.
 *
 * @example
 * ```ts
 * import { CompileError, createCompiler } from "ttunlov:toolchain/compiling";
 *
 * const compiler = createCompiler({
 *   projectID: "com.example.app",
 *   embeddedArchivePath: "/nonexistent/assets.vfsar",
 * });
 * try {
 *   await compiler.compile({ code: "console.log('hi');" });
 * } catch (error: unknown) {
 *   if (error instanceof CompileError) {
 *     console.error(error.code, error.message);
 *   }
 * }
 * ```
 */
export class CompileError extends Error {
  /** Machine-readable error category, when reported by the compiler. */
  readonly code: string | undefined;

  /**
   * Creates a new `CompileError`.
   *
   * @param message Human-readable description of the compilation failure.
   * @param options Optional `CompileErrorOptions` carrying a `code` or `cause`.
   */
  constructor(message?: string, options?: Readonly<CompileErrorOptions>) {
    super(message, options);
    this.name = "CompileError";
    this.code = options?.code;
  }
}

/**
 * Configuration options for `createCompiler()`.
 *
 * @example
 * ```ts
 * import type { CompilerOptions } from "ttunlov:toolchain/compiling";
 * import { createCompiler } from "ttunlov:toolchain/compiling";
 *
 * const options: CompilerOptions = {
 *   projectID: "com.example.app",
 *   release: true,
 * };
 * const compiler = createCompiler(options);
 * console.log(compiler.projectID, compiler.release);
 * ```
 */
export interface CompilerOptions {
  /**
   * Dynamic unit mode omits `sh_export_app_unit` for `--hot-reload` `dlopen` dev hosts.
   *
   * @default `false`
   */
  readonly dynamicUnit?: boolean;
  /** Optional path to a packed VFSAR archive file to embed in `app_config.c`. */
  readonly embeddedArchivePath?: string;
  /** Optional path where debug builds write the shifted source map for `#embed` inclusion. */
  readonly embeddedSourcemapPath?: string;
  /** Deterministic reverse-DNS project identifier (for example `"com.example.app"`). */
  readonly projectID: string;
  /**
   * Release mode omits embedded source maps and enables sync-only dead-stripping.
   *
   * @default `false`
   */
  readonly release?: boolean;
}

/**
 * Bundled JavaScript input passed to `Compiler.compile()`, structurally
 * compatible with `ApplicationBundleResult` from `ttunlov:toolchain/bundling`.
 *
 * @example
 * ```ts
 * import type { CompileInput } from "ttunlov:toolchain/compiling";
 * import { createCompiler } from "ttunlov:toolchain/compiling";
 *
 * const compiler = createCompiler({ projectID: "com.example.app" });
 * const input: CompileInput = {
 *   code: 'console.log("hello");',
 *   usedModules: [],
 * };
 * const result = await compiler.compile(input);
 * console.log(result.capabilities);
 * ```
 */
export interface CompileInput {
  /** Bundled main application JavaScript from `Bundler.bundleApplication()`. */
  readonly code: string;
  /** Optional Source Map v3 JSON string from `bundleApplication().sourceMap`. */
  readonly sourceMap?: string;
  /** Surviving tree-shaken `ttunlov:*` specifiers from `bundleApplication().usedModules`. */
  readonly usedModules?: readonly string[];
  /** Bundled static worker entry scripts (`entryId = 1..N`), if any. */
  readonly workers?: readonly string[];
}

/**
 * Ahead-of-time preparation output returned by `Compiler.compile()`.
 *
 * @example
 * ```ts
 * import type { CompileResult } from "ttunlov:toolchain/compiling";
 * import { createCompiler } from "ttunlov:toolchain/compiling";
 *
 * const compiler = createCompiler({ projectID: "com.example.app" });
 * const result: CompileResult = await compiler.compile({
 *   code: 'console.log("hello");',
 * });
 * console.log(result.code.length, result.appConfigC.length, result.needsToolchainBridge);
 * ```
 */
export interface CompileResult {
  /** Generated `app_config.c` C ABI bootstrap translation unit. */
  readonly appConfigC: string;
  /** Deterministic, deduplicated list of surviving `ttunlov_register_*` C initializer symbols. */
  readonly capabilities: readonly string[];
  /** Lowered, `__boot`-wrapped JavaScript (main + any workers) ready for native compilation. */
  readonly code: string;
  /** Whether the application activates GUI windowing (`ttunlov:app/window`). */
  readonly isGUIApplication: boolean;
  /** Whether final native linking requires `libtoolchain_bridge.a`. */
  readonly needsToolchainBridge: boolean;
  /** Source Map v3 JSON shifted for the `__boot` wrapper, when `sourceMap` was provided. */
  readonly sourceMap?: string;
}

/**
 * Project-scoped ahead-of-time compiler handle returned by `createCompiler()`.
 *
 * @example
 * ```ts
 * import type { Compiler } from "ttunlov:toolchain/compiling";
 * import { createBundler } from "ttunlov:toolchain/bundling";
 * import { createCompiler } from "ttunlov:toolchain/compiling";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const bundler = createBundler({ project: createProjectDirectories(".") });
 * const compiler: Compiler = createCompiler({ projectID: "com.example.app" });
 * const appBundle = await bundler.bundleApplication({ entryPath: "src/mod.ts" });
 * const compiled = await compiler.compile(appBundle);
 * console.log(compiled.capabilities);
 * ```
 */
export interface Compiler {
  /** Whether dynamic `dlopen` hot-reload unit mode is enabled. */
  readonly dynamicUnit: boolean;
  /** Optional packed VFSAR archive path bound to this compiler. */
  readonly embeddedArchivePath?: string;
  /** Deterministic reverse-DNS project identifier bound to this compiler. */
  readonly projectID: string;
  /** Whether release-mode dead-stripping is enabled. */
  readonly release: boolean;
  /**
   * Lowers bundled JS for ahead-of-time compilation, analyzes live capabilities, wraps
   * `globalThis.__boot`, shifts the source map, and generates `app_config.c`.
   *
   * @param input Bundled application JS, optional workers, `usedModules`, and `sourceMap`.
   * @returns `CompileResult` containing lowered JS, shifted `sourceMap`, `appConfigC`, and link metadata.
   * @throws `CompileError` If source-map shifting or reading `embeddedArchivePath` fails.
   * @throws `TypeError` If `input.code` is not a string.
   */
  readonly compile: (input: CompileInput) => Promise<CompileResult>;
}

const COMPILING_CHANNEL = $ttunlov_create_host_channel(
  typeof $ttunlov_toolchain_compiling_bridge === "undefined"
    ? undefined
    : $ttunlov_toolchain_compiling_bridge,
  {
    defaultErrorName: "CompileError",
    errorConstructors: {
      CompileError,
      TypeError,
    },
  },
);

/**
 * Creates a project-scoped ahead-of-time `Compiler` bound to
 * `options.projectID` and build profile settings.
 *
 * @param options Project identifier, build profile, and optional embedded VFSAR archive path.
 * @returns Read-only `Compiler` handle.
 * @supports native
 * @throws `TypeError` If `options.projectID` is not a non-empty string.
 *
 * @example
 * ```ts
 * import { createCompiler } from "ttunlov:toolchain/compiling";
 *
 * const compiler = createCompiler({
 *   projectID: "com.example.app",
 *   release: false,
 * });
 * const compiled = await compiler.compile({ code: 'console.log("ok");' });
 * console.log(compiled.appConfigC);
 * ```
 */
export function createCompiler(options: CompilerOptions): Compiler {
  assertNonEmptyString(options.projectID, "options.projectID");
  assertOptionalNonEmptyString(options.embeddedArchivePath, "options.embeddedArchivePath");
  assertOptionalNonEmptyString(options.embeddedSourcemapPath, "options.embeddedSourcemapPath");

  const projectID = options.projectID;
  const release = options.release ?? false;
  const dynamicUnit = options.dynamicUnit ?? false;
  const embeddedArchivePath = options.embeddedArchivePath;
  const embeddedSourcemapPath = options.embeddedSourcemapPath;

  return {
    projectID,
    release,
    dynamicUnit,
    ...(embeddedArchivePath === undefined ? {} : { embeddedArchivePath }),

    compile(input: CompileInput): Promise<CompileResult> {
      try {
        const codeCandidate: unknown = input.code;
        if (typeof codeCandidate !== "string") {
          throw new TypeError("Input field input.code must be a string");
        }
        const workersCandidate: unknown = input.workers;
        if (workersCandidate !== undefined && !Array.isArray(workersCandidate)) {
          throw new TypeError(
            "Input field input.workers must be an array of strings when provided",
          );
        }
        const usedModulesCandidate: unknown = input.usedModules;
        if (usedModulesCandidate !== undefined && !Array.isArray(usedModulesCandidate)) {
          throw new TypeError(
            "Input field input.usedModules must be an array of strings when provided",
          );
        }

        const payload: Readonly<Record<string, unknown>> = {
          projectID,
          release,
          dynamicUnit,
          ...(embeddedArchivePath === undefined ? {} : { embeddedArchivePath }),
          ...(embeddedSourcemapPath === undefined ? {} : { embeddedSourcemapPath }),
          code: input.code,
          workers: input.workers === undefined ? [] : [...input.workers],
          usedModules: input.usedModules === undefined ? [] : [...input.usedModules],
          ...(input.sourceMap === undefined ? {} : { sourceMap: input.sourceMap }),
        };
        return Promise.resolve(COMPILING_CHANNEL.call<CompileResult>("compile", payload));
      } catch (error: unknown) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
}
