/**
 * `ttunlov:toolchain/typechecking`: Strict TypeScript and Svelte 5 project
 * type-checking powered by `tsrs`, with optional `.tsbuildinfo` incremental
 * caching.
 */
import type { Language } from "ttunlov:toolchain/languages";
import { assertNonEmptyString, assertOptionalNonEmptyString } from "ttunlov:toolchain/_internal";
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
 * const language = detectLanguageFromExtension("src/main.ts");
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
 * import { createTypeChecker, TypeCheckError } from "ttunlov:toolchain/typechecking";
 *
 * const checker = createTypeChecker({ projectRoot: "/nonexistent/project" });
 * try {
 *   await checker.check(["src/main.ts"]);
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
  constructor(message?: string, options?: TypeCheckErrorOptions) {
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
 * import { createTypeChecker } from "ttunlov:toolchain/typechecking";
 *
 * const checker = createTypeChecker({ projectRoot: "." });
 * const diagnostics: readonly TypeDiagnostic[] = await checker.check(["src/main.ts"]);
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
 * Configuration options for `createTypeChecker()`.
 *
 * @example
 * ```ts
 * import type { TypeCheckerOptions } from "ttunlov:toolchain/typechecking";
 * import { createTypeChecker } from "ttunlov:toolchain/typechecking";
 *
 * const options: TypeCheckerOptions = {
 *   projectRoot: ".",
 *   buildInfoPath: ".ttunlov/cache/typecheck.tsbuildinfo",
 * };
 * const checker = createTypeChecker(options);
 * console.log(checker.projectRoot);
 * ```
 */
export interface TypeCheckerOptions {
  /** Optional `.tsbuildinfo` file path enabling incremental type-checking across runs. */
  readonly buildInfoPath?: string;
  /** Project root directory used to resolve `importmap.json` and normalize diagnostic paths. */
  readonly projectRoot: string;
}

/**
 * Project-scoped TypeScript and Svelte 5 type-checker handle returned by
 * `createTypeChecker()`.
 *
 * @example
 * ```ts
 * import type { TypeChecker } from "ttunlov:toolchain/typechecking";
 * import { createTypeChecker } from "ttunlov:toolchain/typechecking";
 *
 * const checker: TypeChecker = createTypeChecker({ projectRoot: "." });
 * const diagnostics = await checker.check(["src/main.ts"]);
 * console.log(diagnostics.length);
 * ```
 */
export interface TypeChecker {
  /** Incremental `.tsbuildinfo` path bound to this type-checker, if configured. */
  readonly buildInfoPath?: string;
  /** Project root directory bound to this type-checker. */
  readonly projectRoot: string;
  /**
   * Type-checks `entryPaths` (and their transitive module graphs) under
   * `projectRoot` using `ttunlov`'s locked strict TypeScript profile.
   *
   * @param entryPaths One or more entry `.ts`, `.tsx`, or `.svelte` paths (relative to `projectRoot` or absolute).
   * @returns Array of `TypeDiagnostic` records (empty when all entries pass cleanly).
   * @throws `TypeCheckError` If `projectRoot` is invalid, `importmap.json` fails to parse, or module resolution fails.
   * @throws `TypeError` If `entryPaths` is not an array of non-empty strings.
   */
  check(entryPaths: readonly string[]): Promise<readonly TypeDiagnostic[]>;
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
 * Creates a project-scoped `TypeChecker` bound to `options.projectRoot` and an
 * optional incremental `options.buildInfoPath`.
 *
 * @param options Project root and optional incremental `.tsbuildinfo` path.
 * @returns Read-only `TypeChecker` handle.
 * @supports native
 * @throws `TypeError` If `options.projectRoot` is not a non-empty string.
 *
 * @example
 * ```ts
 * import { createTypeChecker } from "ttunlov:toolchain/typechecking";
 *
 * const checker = createTypeChecker({
 *   projectRoot: ".",
 *   buildInfoPath: ".ttunlov/cache/typecheck.tsbuildinfo",
 * });
 * const diagnostics = await checker.check(["src/main.ts"]);
 * console.log(diagnostics);
 * ```
 */
export function createTypeChecker(options: TypeCheckerOptions): TypeChecker {
  assertNonEmptyString(options.projectRoot, "options.projectRoot");
  assertOptionalNonEmptyString(options.buildInfoPath, "options.buildInfoPath");

  const projectRoot = options.projectRoot;
  const buildInfoPath = options.buildInfoPath;

  return {
    projectRoot,
    ...(buildInfoPath === undefined ? {} : { buildInfoPath }),

    check(entryPaths: readonly string[]): Promise<readonly TypeDiagnostic[]> {
      try {
        if (!Array.isArray(entryPaths)) {
          throw new TypeError("Parameter entryPaths must be an array of file paths");
        }
        for (const entryPath of entryPaths) {
          assertNonEmptyString(
            entryPath,
            "entryPaths",
            "Every entry in entryPaths must be a non-empty string",
          );
        }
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
        return Promise.reject(error);
      }
    },
  };
}
