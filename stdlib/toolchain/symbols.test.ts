/**
 * In-process tests for `ttunlov:toolchain/symbols`.
 */
import type { SymbolLanguage } from "ttunlov:toolchain/symbols";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { LANGUAGES } from "ttunlov:toolchain/languages";
import {
  extract,
  isSymbolLanguage,
  MEMBER_KINDS,
  RELEASE_STAGES,
  resolveReExports,
  SYMBOL_KINDS,
  SymbolExtractionError,
} from "ttunlov:toolchain/symbols";

describe("SymbolExtractionError", () => {
  test("preserves Error inheritance, name, message, and cause", () => {
    const cause = new Error("parse error");
    const error = new SymbolExtractionError("extraction failed", { cause });

    expect(error instanceof Error).toBe(true);
    expect(error instanceof SymbolExtractionError).toBe(true);
    expect(error.name).toBe("SymbolExtractionError");
    expect(error.message).toBe("extraction failed");
    expect(error.cause).toBe(cause);
  });
});

describe("constants and isSymbolLanguage", () => {
  test("exposes all SYMBOL_KINDS, MEMBER_KINDS, and RELEASE_STAGES values", () => {
    expect(SYMBOL_KINDS.reExport).toBe("re-export");
    expect(SYMBOL_KINDS.constant).toBe("constant");
    expect(SYMBOL_KINDS.variable).toBe("variable");
    expect(SYMBOL_KINDS.enum).toBe("enum");
    expect(SYMBOL_KINDS.typeAlias).toBe("type-alias");
    expect(SYMBOL_KINDS.interface).toBe("interface");
    expect(SYMBOL_KINDS.component).toBe("component");
    expect(SYMBOL_KINDS.error).toBe("error");
    expect(SYMBOL_KINDS.class).toBe("class");
    expect(SYMBOL_KINDS.function).toBe("function");

    expect(RELEASE_STAGES.experimental).toBe("experimental");
    expect(RELEASE_STAGES.alpha).toBe("alpha");
    expect(RELEASE_STAGES.beta).toBe("beta");
    expect(RELEASE_STAGES.public).toBe("public");

    expect(MEMBER_KINDS.prop).toBe("prop");
    expect(MEMBER_KINDS.constructor).toBe("constructor");
    expect(MEMBER_KINDS.property).toBe("property");
    expect(MEMBER_KINDS.getter).toBe("getter");
    expect(MEMBER_KINDS.setter).toBe("setter");
    expect(MEMBER_KINDS.method).toBe("method");
    expect(MEMBER_KINDS.callSignature).toBe("call-signature");
    expect(MEMBER_KINDS.indexSignature).toBe("index-signature");
    expect(MEMBER_KINDS.constructSignature).toBe("construct-signature");
    expect(MEMBER_KINDS.enumMember).toBe("enum-member");
  });

  test("identifies supported SymbolLanguage values accurately", () => {
    const supported: readonly SymbolLanguage[] = [
      LANGUAGES.javascript,
      LANGUAGES.jsx,
      LANGUAGES.typescript,
      LANGUAGES.tsx,
      LANGUAGES.svelte,
    ];
    const unsupported = [
      LANGUAGES.css,
      LANGUAGES.scss,
      LANGUAGES.less,
      LANGUAGES.json,
      LANGUAGES.jsonc,
      LANGUAGES.json5,
      LANGUAGES.toml,
    ] as const;

    for (const language of supported) {
      expect(isSymbolLanguage(language)).toBe(true);
    }
    for (const language of unsupported) {
      expect(isSymbolLanguage(language)).toBe(false);
    }
  });
});

describe("extract", () => {
  test("extracts exported functions, parameters, return types, and TSDoc metadata", () => {
    const source = [
      "/** Sample math module. */",
      "/**",
      " * Adds two numbers.",
      " * @param left First operand.",
      " * @param right Second operand.",
      " * @returns Sum of the operands.",
      " * @deprecated Use addChecked instead.",
      " */",
      "export function add(left: number, right: number = 0): number {",
      "  return left + right;",
      "}",
    ].join("\n");

    const modules = extract(source, LANGUAGES.typescript, { modulePath: "src/math.ts" });
    expect(modules.length).toBe(1);

    const moduleRecord = modules[0];
    expect(moduleRecord?.path).toBe("src/math.ts");
    const addSymbol = moduleRecord?.symbols.find((entry) => entry.name === "add");
    expect(addSymbol).toBeDefined();
    expect(addSymbol?.kind).toBe(SYMBOL_KINDS.function);
    expect(addSymbol?.returnType).toBe("number");
    expect(addSymbol?.docs.summary).toContain("Adds two numbers.");
    expect(addSymbol?.docs.returns).toContain("Sum of the operands.");
    expect(addSymbol?.deprecated).toContain("addChecked");
    expect(addSymbol?.parameters?.length).toBe(2);
    expect(addSymbol?.parameters?.[0]?.name).toBe("left");
    expect(addSymbol?.parameters?.[0]?.typeAnnotation).toBe("number");
    expect(addSymbol?.parameters?.[1]?.isOptional).toBe(true);
    expect(addSymbol?.source.file).toBe("src/math.ts");
    expect(addSymbol?.source.line).toBeGreaterThan(0);
  });

  test("extracts classes, interfaces, enums, and type aliases with members", () => {
    const source = [
      "export interface Config { readonly host: string; port?: number; }",
      "export enum Mode { Fast = 1, Safe = 2 }",
      "export type ID = string | number;",
      "export class Client { readonly id: string = ''; connect(): void {} }",
      "export const VERSION = '1.0.0';",
    ].join("\n");

    const modules = extract(source, LANGUAGES.typescript, { modulePath: "src/api.ts" });
    const symbols = modules[0]?.symbols ?? [];
    const byName = new Map(symbols.map((entry) => [entry.name, entry]));

    expect(byName.get("Config")?.kind).toBe(SYMBOL_KINDS.interface);
    expect(byName.get("Config")?.members?.length).toBe(2);
    expect(byName.get("Mode")?.kind).toBe(SYMBOL_KINDS.enum);
    expect(byName.get("Mode")?.members?.length).toBe(2);
    expect(byName.get("ID")?.kind).toBe(SYMBOL_KINDS.typeAlias);
    expect(byName.get("Client")?.kind).toBe(SYMBOL_KINDS.class);
    expect(byName.get("VERSION")?.kind).toBe(SYMBOL_KINDS.constant);
  });

  test("extracts Svelte 5 components and declare module blocks in declaration files", () => {
    const svelteModules = extract(
      '<script lang="ts">export let label: string = "Click";</script><button>{label}</button>',
      LANGUAGES.svelte,
      { modulePath: "src/Button.svelte" },
    );
    expect(svelteModules.length).toBe(1);
    expect(svelteModules[0]?.symbols.some((entry) => entry.kind === SYMBOL_KINDS.component)).toBe(
      true,
    );

    const declarationSource = [
      'declare module "demo:math" {',
      "  export function square(value: number): number;",
      "}",
    ].join("\n");
    const declarationModules = extract(declarationSource, LANGUAGES.typescript, {
      modulePath: "types/demo.d.ts",
      isDeclaration: true,
    });
    expect(declarationModules.length).toBe(1);
    expect(declarationModules[0]?.path).toBe("demo:math");
    expect(declarationModules[0]?.symbols[0]?.name).toBe("square");
  });

  test("extracts JavaScript, JSX, and TSX exports", () => {
    expect(extract("export const ready = true;", LANGUAGES.javascript)[0]?.symbols.length).toBe(1);
    expect(extract("export const node = <div />;", LANGUAGES.jsx)[0]?.symbols.length).toBe(1);
    expect(
      extract("export const node = (value: string) => <span>{value}</span>;", LANGUAGES.tsx)[0]
        ?.symbols.length,
    ).toBe(1);
  });

  test("throws SymbolExtractionError on invalid syntax and TypeError on unsupported language", () => {
    assertThrows(() => extract("export function (", LANGUAGES.typescript), SymbolExtractionError);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    assertThrows(() => extract("body {}", LANGUAGES.css as unknown as SymbolLanguage), TypeError);
  });
});

describe("resolveReExports", () => {
  test("resolves named, aliased, wildcard, and custom-specifier re-exports", () => {
    const internalModules = extract(
      "export function secretHelper(): number { return 1; }\nexport const VALUE = 2;\n",
      LANGUAGES.typescript,
      { modulePath: "src/_internal.ts" },
    );
    const barrelModules = extract(
      'export { secretHelper as publicHelper } from "app:_internal";\nexport * from "./_internal";\n',
      LANGUAGES.typescript,
      { modulePath: "src/index.ts" },
    );

    const internalDoc = internalModules[0];
    const barrelDoc = barrelModules[0];
    expect(internalDoc).toBeDefined();
    expect(barrelDoc).toBeDefined();
    if (internalDoc === undefined || barrelDoc === undefined) {
      return;
    }

    const resolved = resolveReExports(
      [
        { moduleSymbols: internalDoc, sourceFilePath: "src/_internal.ts" },
        { moduleSymbols: barrelDoc, sourceFilePath: "src/index.ts" },
      ],
      {
        resolveSpecifier(specifier) {
          return specifier.startsWith("app:") ? `src/${specifier.slice(4)}.ts` : undefined;
        },
      },
    );

    const resolvedBarrel = resolved.find((entry) => entry.path === "src/index.ts");
    expect(resolvedBarrel?.symbols.map((symbol) => symbol.name)).toEqual([
      "VALUE",
      "publicHelper",
      "secretHelper",
    ]);
  });
});
