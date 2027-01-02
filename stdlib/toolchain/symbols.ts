/**
 * Extracts exported API symbols, signatures,
 * members, and TSDoc/JSDoc metadata from JavaScript, TypeScript, JSX, TSX,
 * `.d.ts`, and Svelte 5 sources.
 *
 * @module ttunlov:toolchain/symbols
 */
import type { Language } from "ttunlov:toolchain/languages";
import { dirname, join, normalize } from "ttunlov:platform/path";
import { LANGUAGES } from "ttunlov:toolchain/languages";

declare const $ttunlov_toolchain_symbols_bridge: __TtunlovHostChannelBridge;

/**
 * Thrown when symbol extraction fails due to a parse error in the input source.
 *
 * @example
 * ```ts
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 * import { extract, SymbolExtractionError } from "ttunlov:toolchain/symbols";
 *
 * try {
 *   extract("export function (", LANGUAGES.typescript);
 * } catch (error: unknown) {
 *   if (error instanceof SymbolExtractionError) {
 *     console.error(error.message);
 *   }
 * }
 * ```
 */
export class SymbolExtractionError extends Error {
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "SymbolExtractionError";
  }
}

/**
 * Subset of `LANGUAGES` from `ttunlov:toolchain/languages` supported by
 * `extract()`.
 *
 * @example
 * ```ts
 * import type { SymbolLanguage } from "ttunlov:toolchain/symbols";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 *
 * const language: SymbolLanguage = LANGUAGES.typescript;
 * console.log(language);
 * ```
 */
export type SymbolLanguage =
  | typeof LANGUAGES.javascript
  | typeof LANGUAGES.jsx
  | typeof LANGUAGES.typescript
  | typeof LANGUAGES.tsx
  | typeof LANGUAGES.svelte;

const SYMBOL_LANGUAGE_SET: ReadonlySet<Language> = new Set<SymbolLanguage>([
  LANGUAGES.javascript,
  LANGUAGES.jsx,
  LANGUAGES.typescript,
  LANGUAGES.tsx,
  LANGUAGES.svelte,
]);

/**
 * Type guard returning `true` when `language` is supported by `extract()`.
 *
 * @param language Language identifier from `ttunlov:toolchain/languages`.
 * @returns Whether `language` is a `SymbolLanguage`.
 *
 * @example
 * ```ts
 * import { detectLanguageFromExtension } from "ttunlov:toolchain/languages";
 * import { isSymbolLanguage } from "ttunlov:toolchain/symbols";
 *
 * const language = detectLanguageFromExtension("src/math.ts");
 * if (language !== undefined && isSymbolLanguage(language)) {
 *   console.log(language);
 * }
 * ```
 */
export function isSymbolLanguage(language: Language): language is SymbolLanguage {
  return SYMBOL_LANGUAGE_SET.has(language);
}

/**
 * Categories of exported symbols emitted by `extract()`.
 *
 * @example
 * ```ts
 * import { SYMBOL_KINDS } from "ttunlov:toolchain/symbols";
 *
 * console.log(SYMBOL_KINDS.function, SYMBOL_KINDS.interface, SYMBOL_KINDS.component);
 * ```
 */
export const SYMBOL_KINDS = {
  reExport: "re-export",
  constant: "constant",
  variable: "variable",
  enum: "enum",
  typeAlias: "type-alias",
  interface: "interface",
  component: "component",
  error: "error",
  class: "class",
  function: "function",
} as const;

/**
 * Exported symbol category union.
 *
 * @example
 * ```ts
 * import type { SymbolKind } from "ttunlov:toolchain/symbols";
 * import { SYMBOL_KINDS } from "ttunlov:toolchain/symbols";
 *
 * const kind: SymbolKind = SYMBOL_KINDS.function;
 * console.log(kind);
 * ```
 */
export type SymbolKind = (typeof SYMBOL_KINDS)[keyof typeof SYMBOL_KINDS];

/**
 * Categories of class, interface, and enum members emitted by `extract()`.
 *
 * @example
 * ```ts
 * import { MEMBER_KINDS } from "ttunlov:toolchain/symbols";
 *
 * console.log(MEMBER_KINDS.method, MEMBER_KINDS.property, MEMBER_KINDS.enumMember);
 * ```
 */
export const MEMBER_KINDS = {
  prop: "prop",
  constructor: "constructor",
  property: "property",
  getter: "getter",
  setter: "setter",
  method: "method",
  callSignature: "call-signature",
  indexSignature: "index-signature",
  constructSignature: "construct-signature",
  enumMember: "enum-member",
} as const;

/**
 * Class, interface, or enum member category union.
 *
 * @example
 * ```ts
 * import type { MemberKind } from "ttunlov:toolchain/symbols";
 * import { MEMBER_KINDS } from "ttunlov:toolchain/symbols";
 *
 * const memberKind: MemberKind = MEMBER_KINDS.property;
 * console.log(memberKind);
 * ```
 */
export type MemberKind = (typeof MEMBER_KINDS)[keyof typeof MEMBER_KINDS];

/**
 * Release stability stages declared via `@experimental`, `@alpha`, `@beta`, or `@public`.
 *
 * @example
 * ```ts
 * import { RELEASE_STAGES } from "ttunlov:toolchain/symbols";
 *
 * console.log(RELEASE_STAGES.experimental, RELEASE_STAGES.alpha, RELEASE_STAGES.beta);
 * ```
 */
export const RELEASE_STAGES = {
  experimental: "experimental",
  alpha: "alpha",
  beta: "beta",
  public: "public",
} as const;

/**
 * Release stability stage union.
 *
 * @example
 * ```ts
 * import type { ReleaseStage } from "ttunlov:toolchain/symbols";
 * import { RELEASE_STAGES } from "ttunlov:toolchain/symbols";
 *
 * const stage: ReleaseStage = RELEASE_STAGES.beta;
 * console.log(stage);
 * ```
 */
export type ReleaseStage = (typeof RELEASE_STAGES)[keyof typeof RELEASE_STAGES];

/**
 * Single `@typeParam` or `@template` entry extracted from TSDoc.
 *
 * @example
 * ```ts
 * import type { SymbolTypeParameterDoc } from "ttunlov:toolchain/symbols";
 *
 * const doc: SymbolTypeParameterDoc = { name: "Value", description: "Element type." };
 * console.log(doc.name, doc.description);
 * ```
 */
export interface SymbolTypeParameterDoc {
  /** Description Markdown for this type parameter. */
  readonly description: string;
  /** Type parameter identifier. */
  readonly name: string;
}

/**
 * One-based source coordinate where an extracted symbol is declared.
 *
 * @example
 * ```ts
 * import type { SymbolSourceLocation } from "ttunlov:toolchain/symbols";
 *
 * const location: SymbolSourceLocation = { file: "src/math.ts", line: 3, column: 1 };
 * console.log(`${location.file}:${location.line}:${location.column}`);
 * ```
 */
export interface SymbolSourceLocation {
  /** One-based column number. */
  readonly column: number;
  /** Relative forward-slash file path. */
  readonly file: string;
  /** One-based line number. */
  readonly line: number;
}

/**
 * Parsed leading TSDoc / JSDoc block attached to a symbol or member.
 *
 * @example
 * ```ts
 * import type { SymbolComment } from "ttunlov:toolchain/symbols";
 *
 * const comment: SymbolComment = { summary: "Adds two numbers." };
 * console.log(comment.summary);
 * ```
 */
export interface SymbolComment {
  /** Parsed `@default` / `@defaultValue` value note. */
  readonly defaultValue?: string;
  /** Parsed `@example` code blocks. */
  readonly examples?: readonly string[];
  /** `true` when marked internal or ignored in TSDoc / JSDoc. */
  readonly isInternal?: boolean;
  /** Release stage modifier (`@experimental`, `@alpha`, `@beta`, or `@public`). */
  readonly releaseStage?: ReleaseStage;
  /** Parsed `@remarks` detailed notes block. */
  readonly remarks?: string;
  /** Parsed `@returns` / `@return` description. */
  readonly returns?: string;
  /** Parsed `@see` references. */
  readonly see?: readonly string[];
  /** Parsed `@since` version note. */
  readonly since?: string;
  /** Leading Markdown summary / description text. */
  readonly summary?: string;
  /** Platform or environment tokens declared via `@supports`. */
  readonly supports?: readonly string[];
  /** Parsed `@throws` / `@exception` notes. */
  readonly throws?: readonly string[];
  /** Parsed `@typeParam` / `@template` descriptions. */
  readonly typeParams?: readonly SymbolTypeParameterDoc[];
}

/**
 * Extracted function or method parameter metadata.
 *
 * @example
 * ```ts
 * import type { SymbolParameter } from "ttunlov:toolchain/symbols";
 *
 * const parameter: SymbolParameter = { name: "count", typeAnnotation: "number" };
 * console.log(parameter.name, parameter.typeAnnotation);
 * ```
 */
export interface SymbolParameter {
  /** Default initializer expression text, when present. */
  readonly defaultValue?: string;
  /** Matching `@param` description from TSDoc, when present. */
  readonly description?: string;
  /** `true` when the parameter is optional (`?` or has a default value). */
  readonly isOptional?: boolean;
  /** `true` when the parameter is a rest parameter (`...args`). */
  readonly isRest?: boolean;
  /** Parameter binding name or destructuring pattern text. */
  readonly name: string;
  /** Explicit TypeScript type annotation, when present. */
  readonly typeAnnotation?: string;
}

/**
 * Extracted member of a class, interface, or enum.
 *
 * @example
 * ```ts
 * import type { SymbolMember } from "ttunlov:toolchain/symbols";
 * import { MEMBER_KINDS } from "ttunlov:toolchain/symbols";
 *
 * const member: SymbolMember = {
 *   name: "length",
 *   kind: MEMBER_KINDS.property,
 *   signature: "readonly length: number",
 *   isReadonly: true,
 *   docs: {},
 * };
 * console.log(member.name);
 * ```
 */
export interface SymbolMember {
  /** Optional `@deprecated` note (empty string when `@deprecated` has no reason text). */
  readonly deprecated?: string;
  /** Parsed leading TSDoc / JSDoc block for this member. */
  readonly docs: SymbolComment;
  /** `true` when this Svelte 5 component prop is two-way bindable (`$bindable()`). */
  readonly isBindable?: boolean;
  /** `true` when the member is optional (`?`). */
  readonly isOptional?: boolean;
  /** `true` when the member is `readonly`. */
  readonly isReadonly?: boolean;
  /** `true` when the member is `static`. */
  readonly isStatic?: boolean;
  /** Member category from `MEMBER_KINDS`. */
  readonly kind: MemberKind;
  /** Member name (for example `"length"`, `"constructor"`, or `"get"`). */
  readonly name: string;
  /** Compact TypeScript declaration signature for this member. */
  readonly signature: string;
}

/**
 * Extracted exported symbol within a `ModuleSymbols` record.
 *
 * @example
 * ```ts
 * import type { ExtractedSymbol } from "ttunlov:toolchain/symbols";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 * import { extract } from "ttunlov:toolchain/symbols";
 *
 * const modules = extract("export function add(a: number, b: number): number { return a + b; }", LANGUAGES.typescript);
 * const symbol: ExtractedSymbol | undefined = modules[0]?.symbols[0];
 * console.log(symbol?.name, symbol?.kind, symbol?.signature);
 * ```
 */
export interface ExtractedSymbol {
  /** Optional `@deprecated` note (empty string when `@deprecated` has no reason text). */
  readonly deprecated?: string;
  /** Parsed leading TSDoc / JSDoc block. */
  readonly docs: SymbolComment;
  /** `true` when the class is `abstract`. */
  readonly isAbstract?: boolean;
  /** `true` when the function is `async`. */
  readonly isAsync?: boolean;
  /** `true` when exported via `export default`. */
  readonly isDefaultExport?: boolean;
  /** Declaration category from `SYMBOL_KINDS`. */
  readonly kind: SymbolKind;
  /** Members of a class, interface, or enum. */
  readonly members?: readonly SymbolMember[];
  /** Exported symbol identifier (or `"default"` for anonymous default exports). */
  readonly name: string;
  /** Function parameters (for `SYMBOL_KINDS.function`). */
  readonly parameters?: readonly SymbolParameter[];
  /** Declared return type (for `SYMBOL_KINDS.function`). */
  readonly returnType?: string;
  /** Compact TypeScript declaration signature. */
  readonly signature: string;
  /** Source coordinate where the symbol is declared. */
  readonly source: SymbolSourceLocation;
  /** Declared generic type parameters, when present. */
  readonly typeParameters?: readonly string[];
}

/**
 * Extracted public API symbols for a single TypeScript, JavaScript, `.d.ts`,
 * or Svelte 5 module.
 *
 * @example
 * ```ts
 * import type { ModuleSymbols } from "ttunlov:toolchain/symbols";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 * import { extract } from "ttunlov:toolchain/symbols";
 *
 * const modules: readonly ModuleSymbols[] = extract("export const VERSION = 1;", LANGUAGES.typescript);
 * console.log(modules[0]?.path, modules[0]?.symbols.length);
 * ```
 */
export interface ModuleSymbols {
  /** Optional explicit `@category` grouping label for navigation and index sections. */
  readonly category?: string;
  /** Optional `@deprecated` note on the module comment. */
  readonly deprecated?: string;
  /** Parsed `@example` code blocks on the module comment. */
  readonly examples?: readonly string[];
  /** `true` when the module itself is marked internal or ignored in TSDoc / JSDoc. */
  readonly isInternal?: boolean;
  /** Relative forward-slash module path (or `declare module` / `@module` specifier). */
  readonly path: string;
  /** Optional release stage modifier (`@experimental`, `@alpha`, `@beta`, or `@public`). */
  readonly releaseStage?: ReleaseStage;
  /** Optional `@remarks` detailed notes block on the module comment. */
  readonly remarks?: string;
  /** Parsed `@see` references on the module comment. */
  readonly see?: readonly string[];
  /** Optional `@since` version note on the module comment. */
  readonly since?: string;
  /** Underlying relative POSIX-style source file path when distinct from `path`. */
  readonly sourceFile?: string;
  /** Optional leading module-level TSDoc description. */
  readonly summary?: string;
  /** Platform or environment tokens declared via module-level `@supports`. */
  readonly supports?: readonly string[];
  /** Exported symbols declared in this module. */
  readonly symbols: readonly ExtractedSymbol[];
}

/**
 * Optional settings for `extract()`.
 *
 * @example
 * ```ts
 * import type { ExtractSymbolsOptions } from "ttunlov:toolchain/symbols";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 * import { extract } from "ttunlov:toolchain/symbols";
 *
 * const options: ExtractSymbolsOptions = {
 *   modulePath: "src/Button.svelte",
 *   isDeclaration: false,
 * };
 * const modules = extract("<script lang=\"ts\">export let label: string;</script>", LANGUAGES.svelte, options);
 * console.log(modules[0]?.symbols[0]?.name);
 * ```
 */
export interface ExtractSymbolsOptions {
  /** Set `true` when extracting from a TypeScript `.d.ts` declaration file. */
  readonly isDeclaration?: boolean;
  /**
   * Optional relative module path (used as the default module name when no
   * `@module <name>` tag or `declare module` block is present, and for
   * `source.file` coordinates).
   */
  readonly modulePath?: string;
}

/**
 * Extracted module paired with its relative source file path, passed to
 * `resolveReExports()`.
 *
 * @example
 * ```ts
 * import type { ModuleSymbolEntry } from "ttunlov:toolchain/symbols";
 *
 * const entry: ModuleSymbolEntry = {
 *   moduleSymbols: { path: "src/index.ts", symbols: [] },
 *   sourceFilePath: "src/index.ts",
 * };
 * console.log(entry.sourceFilePath);
 * ```
 */
export interface ModuleSymbolEntry {
  /** Extracted `ModuleSymbols` produced by `extract()`. */
  readonly moduleSymbols: ModuleSymbols;
  /** Relative forward-slash source file path used to resolve relative re-export specifiers. */
  readonly sourceFilePath: string;
}

/**
 * Optional specifier resolution hook accepted by `resolveReExports()`.
 *
 * @example
 * ```ts
 * import type { ResolveReExportsOptions } from "ttunlov:toolchain/symbols";
 *
 * const options: ResolveReExportsOptions = {
 *   resolveSpecifier: (specifier) =>
 *     specifier.startsWith("app:") ? `src/${specifier.slice(4)}.ts` : undefined,
 * };
 * console.log(typeof options.resolveSpecifier);
 * ```
 */
export interface ResolveReExportsOptions {
  /**
   * Optional callback mapping a bare or aliased module specifier to a lookup
   * key matching `ModuleSymbolEntry.moduleSymbols.path` or
   * `ModuleSymbolEntry.sourceFilePath`.
   */
  readonly resolveSpecifier?: (specifier: string, importerSourcePath: string) => string | undefined;
}

const SYMBOLS_CHANNEL = $ttunlov_create_host_channel(
  typeof $ttunlov_toolchain_symbols_bridge === "undefined"
    ? undefined
    : $ttunlov_toolchain_symbols_bridge,
  {
    defaultErrorName: "SymbolExtractionError",
    errorConstructors: {
      SymbolExtractionError,
      TypeError,
    },
  },
);

/**
 * Extracts exported symbols, signatures, members, and TSDoc comments from
 * `source`.
 *
 * Declaration files (`isDeclaration: true`) containing `declare module "..."`
 * blocks emit one `ModuleSymbols` entry per module declaration. Other files
 * default to their relative `modulePath` unless renamed via `@module <name>`.
 *
 * @param source Source text to parse and extract symbols from.
 * @param language Explicit `SymbolLanguage` from `LANGUAGES` (`ttunlov:toolchain/languages`).
 * @param options Optional `modulePath` and `isDeclaration` hints.
 * @returns Readonly array of `ModuleSymbols` records.
 * @supports native
 * @throws `SymbolExtractionError` When `source` cannot be parsed.
 * @throws `TypeError` When `language` is not a supported `SymbolLanguage`.
 *
 * @example
 * ```ts
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 * import { extract } from "ttunlov:toolchain/symbols";
 *
 * const modules = extract(
 *   "/** Adds two numbers. *\/\nexport function add(a: number, b: number): number { return a + b; }\n",
 *   LANGUAGES.typescript,
 *   { modulePath: "src/math.ts" },
 * );
 * console.log(modules[0]?.symbols[0]?.name, modules[0]?.symbols[0]?.docs.summary);
 * ```
 */
export function extract(
  source: string,
  language: SymbolLanguage,
  options?: ExtractSymbolsOptions,
): readonly ModuleSymbols[] {
  const response = SYMBOLS_CHANNEL.call<{ readonly modules: readonly ModuleSymbols[] }>("extract", {
    source,
    language,
    modulePath: options?.modulePath,
    isDeclaration: options?.isDeclaration ?? false,
  });
  return response.modules;
}

const NAMED_REEXPORT_PATTERN =
  /^export\s+(?:type\s+)?\{\s*([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*\}\s+from\s+["']([^"']+)["'];?$/u;
const WILDCARD_REEXPORT_PATTERN = /^export\s+\*\s+from\s+["']([^"']+)["'];?$/u;
const SOURCE_EXTENSION_PATTERN = /\.(?:ts|tsx|mts|js|jsx|mjs)$/u;
const REEXPORT_KIND_ORDER: readonly SymbolKind[] = [
  SYMBOL_KINDS.reExport,
  SYMBOL_KINDS.constant,
  SYMBOL_KINDS.variable,
  SYMBOL_KINDS.enum,
  SYMBOL_KINDS.typeAlias,
  SYMBOL_KINDS.interface,
  SYMBOL_KINDS.component,
  SYMBOL_KINDS.error,
  SYMBOL_KINDS.class,
  SYMBOL_KINDS.function,
];

function normalizeRelativeReExportPath(importerPath: string, specifier: string): string | null {
  const normalized = normalize(join(dirname(importerPath), specifier)).replaceAll("\\", "/");
  return normalized === ".." || normalized.startsWith("../") ? null : normalized;
}

function buildModuleSymbolLookup(
  entries: readonly ModuleSymbolEntry[],
): Map<string, ModuleSymbolEntry> {
  const lookup = new Map<string, ModuleSymbolEntry>();
  for (const entry of entries) {
    lookup.set(entry.moduleSymbols.path, entry);
    lookup.set(entry.sourceFilePath, entry);
    const withoutExtension = entry.sourceFilePath.replace(SOURCE_EXTENSION_PATTERN, "");
    if (withoutExtension !== entry.sourceFilePath && !lookup.has(withoutExtension)) {
      lookup.set(withoutExtension, entry);
    }
  }
  return lookup;
}

function findReExportTarget(
  lookup: Readonly<ReadonlyMap<string, ModuleSymbolEntry>>,
  importerSourcePath: string,
  specifier: string,
  resolveSpecifier:
    | ((specifier: string, importerSourcePath: string) => string | undefined)
    | undefined,
): ModuleSymbolEntry | undefined {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const normalized = normalizeRelativeReExportPath(importerSourcePath, specifier);
    if (normalized === null) {
      return undefined;
    }
    const candidates = [
      normalized,
      `${normalized}.ts`,
      `${normalized}.tsx`,
      `${normalized}.mts`,
      `${normalized}.js`,
      normalized.replace(SOURCE_EXTENSION_PATTERN, ""),
    ];
    for (const candidate of candidates) {
      const found = lookup.get(candidate);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }

  const direct = lookup.get(specifier);
  if (direct !== undefined) {
    return direct;
  }
  if (resolveSpecifier !== undefined) {
    const mapped = resolveSpecifier(specifier, importerSourcePath);
    if (mapped !== undefined) {
      return lookup.get(mapped);
    }
  }
  return undefined;
}

function cloneReExportedSymbol(
  target: ExtractedSymbol,
  exportedName: string,
  isReExportInternal: boolean,
): ExtractedSymbol {
  const docs = isReExportInternal
    ? { ...target.docs, isInternal: true }
    : target.docs.isInternal === true
      ? { ...target.docs, isInternal: false }
      : target.docs;
  return {
    ...target,
    docs,
    name: exportedName,
  };
}

function expandReExportCandidates(
  lookup: Readonly<ReadonlyMap<string, ModuleSymbolEntry>>,
  targetEntry: ModuleSymbolEntry,
  candidates: readonly ExtractedSymbol[],
  exportedName: string | undefined,
  isReExportInternal: boolean,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- tracks active DFS cycle-detection stack in place
  visited: Set<string>,
  resolveSpecifier:
    | ((specifier: string, importerSourcePath: string) => string | undefined)
    | undefined,
): ExtractedSymbol[] {
  const expanded: ExtractedSymbol[] = [];
  for (const candidate of candidates) {
    if (candidate.kind === SYMBOL_KINDS.reExport) {
      const chainedSymbols = resolveSingleReExport(
        lookup,
        targetEntry.sourceFilePath,
        candidate,
        visited,
        resolveSpecifier,
      );
      for (const chained of chainedSymbols) {
        expanded.push(
          exportedName === undefined
            ? chained
            : cloneReExportedSymbol(chained, exportedName, isReExportInternal),
        );
      }
    } else {
      expanded.push(
        cloneReExportedSymbol(candidate, exportedName ?? candidate.name, isReExportInternal),
      );
    }
  }
  return expanded;
}

function resolveSingleReExport(
  lookup: Readonly<ReadonlyMap<string, ModuleSymbolEntry>>,
  importerSourcePath: string,
  reExportSymbol: ExtractedSymbol,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- tracks active DFS cycle-detection stack in place
  visited: Set<string>,
  resolveSpecifier:
    | ((specifier: string, importerSourcePath: string) => string | undefined)
    | undefined,
): readonly ExtractedSymbol[] {
  const signature = reExportSymbol.signature.trim();
  const isReExportInternal = reExportSymbol.docs.isInternal === true;

  const namedMatch = NAMED_REEXPORT_PATTERN.exec(signature);
  if (namedMatch !== null) {
    const localName = namedMatch[1] ?? "";
    const exportedName = namedMatch[2] ?? localName;
    const targetEntry = findReExportTarget(
      lookup,
      importerSourcePath,
      namedMatch[3] ?? "",
      resolveSpecifier,
    );
    if (targetEntry === undefined) {
      return [reExportSymbol];
    }
    const visitKey = `${targetEntry.sourceFilePath}#${localName}`;
    const matches = targetEntry.moduleSymbols.symbols.filter((symbol) => symbol.name === localName);
    if (visited.has(visitKey) || matches.length === 0) {
      return [reExportSymbol];
    }
    visited.add(visitKey);
    const resolved = expandReExportCandidates(
      lookup,
      targetEntry,
      matches,
      exportedName,
      isReExportInternal,
      visited,
      resolveSpecifier,
    );
    visited.delete(visitKey);
    return resolved;
  }

  const wildcardMatch = WILDCARD_REEXPORT_PATTERN.exec(signature);
  if (wildcardMatch !== null) {
    const targetEntry = findReExportTarget(
      lookup,
      importerSourcePath,
      wildcardMatch[1] ?? "",
      resolveSpecifier,
    );
    if (targetEntry === undefined) {
      return [reExportSymbol];
    }
    const visitKey = `${targetEntry.sourceFilePath}#*`;
    if (visited.has(visitKey)) {
      return [];
    }
    visited.add(visitKey);
    const publicTargets = targetEntry.moduleSymbols.symbols.filter(
      (symbol) => symbol.docs.isInternal !== true,
    );
    const expanded = expandReExportCandidates(
      lookup,
      targetEntry,
      publicTargets,
      undefined,
      isReExportInternal,
      visited,
      resolveSpecifier,
    );
    visited.delete(visitKey);
    return expanded;
  }

  return [reExportSymbol];
}

/**
 * Resolves named (`export { foo as bar } from "..."`) and wildcard
 * (`export * from "..."`) re-export entries across extracted modules in memory,
 * guarding against cycles, preserving re-export `@internal` overrides, and
 * deduplicating symbols per module.
 *
 * @param entries Extracted modules paired with their relative source paths.
 * @param options Optional `resolveSpecifier` hook for bare or virtual module specifiers.
 * @returns Readonly array of `ModuleSymbols` with resolvable re-exports expanded.
 *
 * @example
 * ```ts
 * import { resolveReExports } from "ttunlov:toolchain/symbols";
 *
 * const resolved = resolveReExports([
 *   {
 *     moduleSymbols: { path: "src/index.ts", symbols: [] },
 *     sourceFilePath: "src/index.ts",
 *   },
 * ]);
 * console.log(resolved.length);
 * ```
 */
export function resolveReExports(
  entries: readonly ModuleSymbolEntry[],
  options?: ResolveReExportsOptions,
): readonly ModuleSymbols[] {
  const lookup = buildModuleSymbolLookup(entries);
  const resolveSpecifier = options?.resolveSpecifier;

  return entries.map((entry) => {
    const hasReExport = entry.moduleSymbols.symbols.some(
      (symbol) => symbol.kind === SYMBOL_KINDS.reExport,
    );
    if (!hasReExport) {
      return entry.moduleSymbols;
    }

    const resolvedSymbols: ExtractedSymbol[] = [];
    const seenKeys = new Set<string>();
    for (const symbol of entry.moduleSymbols.symbols) {
      const expanded =
        symbol.kind === SYMBOL_KINDS.reExport
          ? resolveSingleReExport(
              lookup,
              entry.sourceFilePath,
              symbol,
              new Set<string>(),
              resolveSpecifier,
            )
          : [symbol];
      for (const item of expanded) {
        const dedupeKey = `${item.kind}:${item.name}`;
        if (seenKeys.has(dedupeKey)) {
          continue;
        }
        seenKeys.add(dedupeKey);
        resolvedSymbols.push(item);
      }
    }

    resolvedSymbols.sort((left, right) => {
      const kindDelta =
        REEXPORT_KIND_ORDER.indexOf(left.kind) - REEXPORT_KIND_ORDER.indexOf(right.kind);
      if (kindDelta !== 0) {
        return kindDelta;
      }
      return left.name.localeCompare(right.name);
    });

    return { ...entry.moduleSymbols, symbols: resolvedSymbols };
  });
}
