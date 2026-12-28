/**
 * `ttunlov:toolchain/symbols`: Extracts exported API symbols, signatures,
 * members, and TSDoc/JSDoc metadata from JavaScript, TypeScript, JSX, TSX,
 * `.d.ts`, and Svelte 5 sources using OXC and `oxc_jsdoc`.
 */
import type { Language } from "ttunlov:toolchain/languages";
import { LANGUAGES } from "ttunlov:toolchain/languages";

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_toolchain_symbols_bridge: __TtunlovHostChannelBridge;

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
  constructor(message?: string, options?: ErrorOptions) {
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
  component: "component",
  variable: "variable",
  typeAlias: "type-alias",
  enum: "enum",
  interface: "interface",
  class: "class",
  function: "function",
  reExport: "re-export",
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
  /** Parsed `@default` value note. */
  readonly defaultValue?: string;
  /** Parsed `@example` code blocks. */
  readonly examples?: readonly string[];
  /** `true` when marked internal or ignored in TSDoc / JSDoc. */
  readonly isInternal?: boolean;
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
  /** Parsed leading TSDoc / JSDoc block for this member. */
  readonly docs: SymbolComment;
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
  /** `true` when the module itself is marked internal or ignored in TSDoc / JSDoc. */
  readonly isInternal?: boolean;
  /** Relative forward-slash module path (or `declare module` specifier / `globalThis/<stem>` for `.d.ts`). */
  readonly path: string;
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
   * Optional relative module path (used for Svelte component naming, ambient
   * `.d.ts` `globalThis/<stem>` naming, and `source.file` coordinates).
   */
  readonly modulePath?: string;
}

const SYMBOLS_CHANNEL = __ttunlov_create_host_channel(
  typeof __ttunlov_toolchain_symbols_bridge === "undefined"
    ? undefined
    : __ttunlov_toolchain_symbols_bridge,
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
 * blocks emit one `ModuleSymbols` entry per module declaration. Ambient `.d.ts`
 * files without `declare module` emit a `globalThis/<stem>` module entry.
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
