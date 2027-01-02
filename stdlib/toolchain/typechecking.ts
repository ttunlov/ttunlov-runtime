/**
 * Strict TypeScript and Svelte 5 project
 * type-checking with optional `.tsbuildinfo` incremental caching.
 *
 * @module ttunlov:toolchain/typechecking
 */
import type { Language } from "ttunlov:toolchain/languages";
import type { ProjectDirectories } from "ttunlov:toolchain/pathing";
import { assertNonEmptyString } from "ttunlov:toolchain/_internal/validation";
import { LANGUAGES } from "ttunlov:toolchain/languages";

declare const $ttunlov_toolchain_typechecking_bridge: __TtunlovHostChannelBridge;

/**
 * Subset of `LANGUAGES` from `ttunlov:toolchain/languages` supported by
 * `TypeChecker.check()`.
 *
 * @example
 * ```ts
 * import type { TypeCheckLanguage } from "ttunlov:toolchain/typechecking";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 *
 * const language: TypeCheckLanguage = LANGUAGES.typescript;
 * console.log(language);
 * ```
 */
export type TypeCheckLanguage =
  | typeof LANGUAGES.typescript
  | typeof LANGUAGES.tsx
  | typeof LANGUAGES.svelte;

const TYPE_CHECK_LANGUAGE_SET: ReadonlySet<Language> = new Set<TypeCheckLanguage>([
  LANGUAGES.typescript,
  LANGUAGES.tsx,
  LANGUAGES.svelte,
]);

/**
 * Type guard returning `true` when `language` is supported by `TypeChecker.check()`.
 *
 * @param language Language identifier from `ttunlov:toolchain/languages`.
 * @returns Whether `language` is a `TypeCheckLanguage`.
 *
 * @example
 * ```ts
 * import { detectLanguageFromExtension } from "ttunlov:toolchain/languages";
 * import { isTypeCheckLanguage } from "ttunlov:toolchain/typechecking";
 *
 * const language = detectLanguageFromExtension("src/mod.ts");
 * if (language !== undefined && isTypeCheckLanguage(language)) {
 *   console.log(language);
 * }
 * ```
 */
export function isTypeCheckLanguage(language: Language): language is TypeCheckLanguage {
  return TYPE_CHECK_LANGUAGE_SET.has(language);
}

/**
 * Options for constructing a `TypeCheckError`.
 *
 * @example
 * ```ts
 * import type { TypeCheckErrorOptions } from "ttunlov:toolchain/typechecking";
 * import { TypeCheckError } from "ttunlov:toolchain/typechecking";
 *
 * const options: TypeCheckErrorOptions = { code: "ResolutionError" };
 * throw new TypeCheckError("Failed to load importmap.json", options);
 * ```
 */
export interface TypeCheckErrorOptions extends ErrorOptions {
  /** Machine-readable error category (for example `"IOError"` or `"ResolutionError"`). */
  readonly code?: string;
}

/**
 * Thrown or rejected when project setup, module resolution, or I/O fails
 * during type-checking.
 *
 * Type errors in source code are returned as `TypeDiagnostic` items from
 * `TypeChecker.check()` rather than thrown as `TypeCheckError`.
 *
 * @example
 * ```ts
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { createTypeChecker, TypeCheckError } from "ttunlov:toolchain/typechecking";
 *
 * const checker = createTypeChecker({ project: createProjectDirectories("/nonexistent/project") });
 * try {
 *   await checker.check(["src/mod.ts"]);
 * } catch (error: unknown) {
 *   if (error instanceof TypeCheckError) {
 *     console.error(error.code, error.message);
 *   }
 * }
 * ```
 */
export class TypeCheckError extends Error {
  /** Machine-readable error category, when reported by the type-checker. */
  readonly code: string | undefined;

  /**
   * Creates a new `TypeCheckError`.
   *
   * @param message Human-readable description of the failure.
   * @param options Optional `TypeCheckErrorOptions` carrying a `code` or `cause`.
   */
  constructor(message?: string, options?: Readonly<TypeCheckErrorOptions>) {
    super(message, options);
    this.name = "TypeCheckError";
    this.code = options?.code;
  }
}

/**
 * Single TypeScript or Svelte 5 type diagnostic reported by `TypeChecker.check()`.
 *
 * @example
 * ```ts
 * import type { TypeDiagnostic } from "ttunlov:toolchain/typechecking";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { createTypeChecker } from "ttunlov:toolchain/typechecking";
 *
 * const checker = createTypeChecker({ project: createProjectDirectories(".") });
 * const diagnostics: readonly TypeDiagnostic[] = await checker.check(["src/mod.ts"]);
 * for (const diagnostic of diagnostics) {
 *   console.log(diagnostic.filePath, diagnostic.line, diagnostic.code, diagnostic.message);
 * }
 * ```
 */
export interface TypeDiagnostic {
  /** TypeScript diagnostic code (for example `"TS2322"`), when present. */
  readonly code?: string;
  /** 1-based column number when available. */
  readonly column?: number;
  /** Project-relative file path when available. */
  readonly filePath?: string;
  /** 1-based line number when available. */
  readonly line?: number;
  /** Human-readable diagnostic message. */
  readonly message: string;
}

/**
 * Single type-aware lint diagnostic reported by `TypeChecker.checkAndLint()`.
 *
 * @example
 * ```ts
 * import type { TypeAwareLintDiagnostic } from "ttunlov:toolchain/typechecking";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { createTypeChecker } from "ttunlov:toolchain/typechecking";
 *
 * const checker = createTypeChecker({ project: createProjectDirectories(".") });
 * const result = await checker.checkAndLint(["src/mod.ts"]);
 * const lints: readonly TypeAwareLintDiagnostic[] = result.lintDiagnostics;
 * console.log(lints.length);
 * ```
 */
export interface TypeAwareLintDiagnostic {
  /** 1-based column number (UTF-8 byte offset within the line) of the primary diagnostic span. */
  readonly column: number;
  /** Project-relative file path. */
  readonly filePath: string;
  /** Optional remediation hint when provided by the rule. */
  readonly help?: string;
  /** 1-based line number of the primary diagnostic span. */
  readonly line: number;
  /** Human-readable diagnostic message. */
  readonly message: string;
  /** Canonical rule identifier (for example `"typescript/no-floating-promises"`). */
  readonly ruleCode: string;
}

/**
 * Combined diagnostics returned by a single-pass `TypeChecker.checkAndLint()` run.
 *
 * @example
 * ```ts
 * import type { TypeAwareCheckResult } from "ttunlov:toolchain/typechecking";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { createTypeChecker } from "ttunlov:toolchain/typechecking";
 *
 * const checker = createTypeChecker({ project: createProjectDirectories(".") });
 * const result: TypeAwareCheckResult = await checker.checkAndLint(["src/mod.ts"]);
 * console.log(result.typeDiagnostics.length, result.lintDiagnostics.length);
 * ```
 */
export interface TypeAwareCheckResult {
  /** Type-aware lint diagnostics emitted from the same TypeScript program pass. */
  readonly lintDiagnostics: readonly TypeAwareLintDiagnostic[];
  /** TypeScript syntactic and semantic compiler diagnostics. */
  readonly typeDiagnostics: readonly TypeDiagnostic[];
}

/**
 * Configuration options for `createTypeChecker()`.
 *
 * @example
 * ```ts
 * import type { TypeCheckerOptions } from "ttunlov:toolchain/typechecking";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { createTypeChecker } from "ttunlov:toolchain/typechecking";
 *
 * const options: TypeCheckerOptions = {
 *   project: createProjectDirectories("."),
 *   shouldUseCache: true,
 * };
 * const checker = createTypeChecker(options);
 * console.log(checker.project.root);
 * ```
 */
export interface TypeCheckerOptions {
  /** Project directory layout used to resolve `importmap.json`, normalize diagnostics, and locate incremental `.tsbuildinfo`. */
  readonly project: ProjectDirectories;
  /**
   * Whether to use incremental `.tsbuildinfo` caching at `project.cache.typecheckBuildInfo`.
   *
   * @default `true`
   */
  readonly shouldUseCache?: boolean;
}

/**
 * Project-scoped TypeScript and Svelte 5 type-checker handle returned by
 * `createTypeChecker()`.
 *
 * @example
 * ```ts
 * import type { TypeChecker } from "ttunlov:toolchain/typechecking";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { createTypeChecker } from "ttunlov:toolchain/typechecking";
 *
 * const checker: TypeChecker = createTypeChecker({ project: createProjectDirectories(".") });
 * const diagnostics = await checker.check(["src/mod.ts"]);
 * console.log(diagnostics.length);
 * ```
 */
export interface TypeChecker {
  /** Project directory layout bound to this type-checker. */
  readonly project: ProjectDirectories;
  /** Whether incremental `.tsbuildinfo` caching is enabled. */
  readonly shouldUseCache: boolean;
  /**
   * Type-checks `entryPaths` (and their transitive module graphs) under
   * `project.root` using `ttunlov`'s locked strict TypeScript profile.
   *
   * @param entryPaths One or more entry `.ts`, `.tsx`, or `.svelte` paths (relative to `project.root` or absolute).
   * @returns Array of `TypeDiagnostic` records (empty when all entries pass cleanly).
   * @throws `TypeCheckError` If `project.root` is invalid, `importmap.json` fails to parse, or module resolution fails.
   * @throws `TypeError` If `entryPaths` is not an array of non-empty strings.
   */
  readonly check: (entryPaths: readonly string[]) => Promise<readonly TypeDiagnostic[]>;
  /**
   * Runs strict TypeScript type-checking and `ttunlov`'s enabled type-aware lint rules
   * in a single program pass over `entryPaths` and their transitive module graphs.
   *
   * @param entryPaths One or more entry `.ts`, `.tsx`, or `.svelte` paths (relative to `project.root` or absolute).
   * @returns Combined `TypeAwareCheckResult` containing both compiler type diagnostics and type-aware lint diagnostics.
   * @throws `TypeCheckError` If `project.root` is invalid, `importmap.json` fails to parse, or module resolution fails.
   * @throws `TypeError` If `entryPaths` is not an array of non-empty strings.
   */
  readonly checkAndLint: (entryPaths: readonly string[]) => Promise<TypeAwareCheckResult>;
}

interface CheckResponse {
  readonly diagnostics: readonly TypeDiagnostic[];
}

const TYPECHECKING_CHANNEL = $ttunlov_create_host_channel(
  typeof $ttunlov_toolchain_typechecking_bridge === "undefined"
    ? undefined
    : $ttunlov_toolchain_typechecking_bridge,
  {
    defaultErrorName: "TypeCheckError",
    errorConstructors: {
      TypeCheckError,
      TypeError,
    },
  },
);

/**
 * Creates a project-scoped `TypeChecker` bound to `options.project`.
 *
 * @param options Project directory layout and incremental cache toggle.
 * @returns Read-only `TypeChecker` handle.
 * @supports native
 *
 * @example
 * ```ts
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { createTypeChecker } from "ttunlov:toolchain/typechecking";
 *
 * const checker = createTypeChecker({ project: createProjectDirectories(".") });
 * const diagnostics = await checker.check(["src/mod.ts"]);
 * console.log(diagnostics);
 * ```
 */
function validateEntryPaths(entryPaths: readonly string[]): void {
  const candidate: unknown = entryPaths;
  if (!Array.isArray(candidate)) {
    throw new TypeError("Parameter entryPaths must be an array of file paths");
  }
  for (const entryPath of entryPaths) {
    assertNonEmptyString(
      entryPath,
      "entryPaths",
      "Every entry in entryPaths must be a non-empty string",
    );
  }
}

export function createTypeChecker(options: TypeCheckerOptions): TypeChecker {
  const project = options.project;
  const shouldUseCache = options.shouldUseCache ?? true;
  const projectRoot = project.root;
  const buildInfoPath = shouldUseCache ? project.cache.typecheckBuildInfo : undefined;

  return {
    project,
    shouldUseCache,

    check(entryPaths: readonly string[]): Promise<readonly TypeDiagnostic[]> {
      try {
        validateEntryPaths(entryPaths);
        if (entryPaths.length === 0) {
          return Promise.resolve([]);
        }

        const payload: Readonly<Record<string, unknown>> = {
          projectRoot,
          entryPaths: [...entryPaths],
          ...(buildInfoPath === undefined ? {} : { buildInfoPath }),
        };
        const response = TYPECHECKING_CHANNEL.call<CheckResponse>("check", payload);
        return Promise.resolve(response.diagnostics);
      } catch (error: unknown) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },

    checkAndLint(entryPaths: readonly string[]): Promise<TypeAwareCheckResult> {
      try {
        validateEntryPaths(entryPaths);
        if (entryPaths.length === 0) {
          return Promise.resolve({
            typeDiagnostics: [],
            lintDiagnostics: [],
          });
        }

        const payload: Readonly<Record<string, unknown>> = {
          projectRoot,
          entryPaths: [...entryPaths],
        };
        const response = TYPECHECKING_CHANNEL.call<TypeAwareCheckResult>("check_and_lint", payload);
        return Promise.resolve(response);
      } catch (error: unknown) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
}
