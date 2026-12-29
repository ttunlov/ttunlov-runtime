import type { ExtractedSymbol, ModuleSymbols, SymbolMember } from "ttunlov:toolchain/symbols";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { MEMBER_KINDS, SYMBOL_KINDS } from "ttunlov:toolchain/symbols";

import {
  buildHighlightStylesheetCSS,
  buildSearchIndexEntries,
  escapeHTML,
  groupMembersByKind,
  groupModulesBySection,
  groupSymbolsByKind,
  highlightCodeHTML,
  highlightTypeScriptHTML,
  memberKindPluralHeading,
  moduleOutputRelativePath,
  renderIndexMarkdown,
  renderMarkdownToHTML,
  renderModuleMarkdown,
  rootRelativePrefix,
  slugifyAnchor,
  stripRedundantModulePrefix,
  SYMBOL_KIND_DISPLAY_ORDER,
  symbolAnchors,
  symbolKindPluralHeading,
  symbolKindSingularLabel,
} from "./api-reference-layout.ts";

function createSymbol(
  overrides: Partial<ExtractedSymbol> & Pick<ExtractedSymbol, "name" | "kind">,
): ExtractedSymbol {
  return {
    signature: `export ${overrides.name}`,
    source: { file: "src/example.ts", line: 10, column: 1 },
    docs: {},
    ...overrides,
  };
}

function createModule(
  path: string,
  symbols: readonly ExtractedSymbol[] = [],
  extras: Partial<Omit<ModuleSymbols, "path" | "symbols">> = {},
): ModuleSymbols {
  return {
    path,
    symbols,
    ...extras,
  };
}

describe("api-reference-layout", () => {
  test("maps symbol and member kinds to singular labels and plural headings", () => {
    expect(SYMBOL_KIND_DISPLAY_ORDER).toEqual([
      SYMBOL_KINDS.component,
      SYMBOL_KINDS.variable,
      SYMBOL_KINDS.typeAlias,
      SYMBOL_KINDS.enum,
      SYMBOL_KINDS.interface,
      SYMBOL_KINDS.class,
      SYMBOL_KINDS.function,
      SYMBOL_KINDS.reExport,
    ]);

    expect(symbolKindSingularLabel(SYMBOL_KINDS.typeAlias)).toBe("type");
    expect(symbolKindSingularLabel(SYMBOL_KINDS.reExport)).toBe("re-export");
    expect(symbolKindPluralHeading(SYMBOL_KINDS.function)).toBe("Functions");
    expect(symbolKindPluralHeading(SYMBOL_KINDS.class)).toBe("Classes");
    expect(memberKindPluralHeading(MEMBER_KINDS.constructor)).toBe("Constructors");
    expect(memberKindPluralHeading(MEMBER_KINDS.enumMember)).toBe("Enum Members");
  });

  test("normalizes module output paths and root relative prefixes", () => {
    expect(moduleOutputRelativePath("ttunlov:io/filesystem", "html")).toBe(
      "ttunlov/io/filesystem.html",
    );
    expect(moduleOutputRelativePath("./src/widget.svelte", "md")).toBe("src/widget.md");
    expect(moduleOutputRelativePath("/types/public.d.ts", "html")).toBe("types/public.html");
    expect(moduleOutputRelativePath("lib\\nested\\index.mts", "md")).toBe("lib/nested/index.md");

    expect(rootRelativePrefix("index.html")).toBe("./");
    expect(rootRelativePrefix("svelte/reactivity.html")).toBe("../");
    expect(rootRelativePrefix("ttunlov/io/filesystem.html")).toBe("../../");
  });

  test("slugifies anchors and deduplicates repeated symbol names", () => {
    expect(slugifyAnchor("Hello, World! v2")).toBe("hello-world-v2");
    expect(slugifyAnchor("---")).toBe("section");
    expect(slugifyAnchor("  API Reference  ")).toBe("api-reference");

    const symbols = [
      createSymbol({ name: "createClient", kind: SYMBOL_KINDS.function }),
      createSymbol({ name: "createClient", kind: SYMBOL_KINDS.function }),
      createSymbol({ name: "CreateClient", kind: SYMBOL_KINDS.typeAlias }),
      createSymbol({ name: "uniqueName", kind: SYMBOL_KINDS.variable }),
    ];
    expect(symbolAnchors(symbols)).toEqual([
      "createclient",
      "createclient-2",
      "createclient-3",
      "uniquename",
    ]);
  });

  test("groups and sorts modules into canonical documentation sections", () => {
    const modules = [
      createModule("src/zebra.ts"),
      createModule("globalThis/Console"),
      createModule("svelte/reactivity"),
      createModule("ttunlov:runtime/process"),
      createModule("svelte"),
      createModule("ttunlov:io/filesystem"),
      createModule("src/Alpha.ts"),
      createModule("src/alpha.ts"),
    ];

    const sections = groupModulesBySection(modules);
    expect(sections.map((section) => section.title)).toEqual([
      "ttunlov Standard Library",
      "Svelte",
      "Global APIs",
      "Modules",
    ]);
    expect(sections.map((section) => section.anchor)).toEqual([
      "ttunlov-standard-library",
      "svelte",
      "global-apis",
      "modules",
    ]);
    expect(sections[0]?.modules.map((entry) => entry.path)).toEqual([
      "ttunlov:io/filesystem",
      "ttunlov:runtime/process",
    ]);
    expect(sections[1]?.modules.map((entry) => entry.path)).toEqual([
      "svelte",
      "svelte/reactivity",
    ]);
    expect(sections[2]?.modules.map((entry) => entry.path)).toEqual(["globalThis/Console"]);
    expect(sections[3]?.modules.map((entry) => entry.path)).toEqual([
      "src/alpha.ts",
      "src/Alpha.ts",
      "src/zebra.ts",
    ]);
  });

  test("omits empty module sections", () => {
    const sections = groupModulesBySection([createModule("src/only.ts")]);
    expect(sections).toHaveLength(1);
    expect(sections[0]?.title).toBe("Modules");
  });

  test("groups symbols and members in display order with alphabetical sorting", () => {
    const symbols = [
      createSymbol({ name: "zeta", kind: SYMBOL_KINDS.function }),
      createSymbol({ name: "alpha", kind: SYMBOL_KINDS.function }),
      createSymbol({ name: "Button", kind: SYMBOL_KINDS.component }),
      createSymbol({ name: "Config", kind: SYMBOL_KINDS.interface }),
    ];
    const anchors = symbolAnchors(symbols);
    const groupedSymbols = groupSymbolsByKind(symbols, anchors);

    expect(groupedSymbols.map((group) => group.kind)).toEqual([
      SYMBOL_KINDS.component,
      SYMBOL_KINDS.interface,
      SYMBOL_KINDS.function,
    ]);
    expect(groupedSymbols[2]?.symbols.map((entry) => entry.symbol.name)).toEqual(["alpha", "zeta"]);

    const members: SymbolMember[] = [
      { kind: MEMBER_KINDS.method, name: "run", signature: "run(): void", docs: {} },
      { kind: MEMBER_KINDS.property, name: "id", signature: "readonly id: string", docs: {} },
      { kind: MEMBER_KINDS.constructor, name: "constructor", signature: "constructor()", docs: {} },
      { kind: MEMBER_KINDS.method, name: "close", signature: "close(): void", docs: {} },
    ];
    const groupedMembers = groupMembersByKind(members);
    expect(groupedMembers.map((group) => group.kind)).toEqual([
      MEMBER_KINDS.constructor,
      MEMBER_KINDS.property,
      MEMBER_KINDS.method,
    ]);
    expect(groupedMembers[2]?.members.map((member) => member.name)).toEqual(["close", "run"]);
  });

  test("strips redundant module and ambient prefixes from summaries", () => {
    expect(
      stripRedundantModulePrefix("ttunlov:io/filesystem", "`ttunlov:io/filesystem`: File helpers"),
    ).toBe("File helpers");
    expect(stripRedundantModulePrefix("src/app.ts", "`src/app.ts` — Application entry")).toBe(
      "Application entry",
    );
    expect(stripRedundantModulePrefix("globalThis/Timer", "Ambient global: Timer utilities")).toBe(
      "Timer utilities",
    );
    expect(stripRedundantModulePrefix("src/app.ts", "  Plain summary  ")).toBe("Plain summary");
  });

  test("escapes HTML, highlights code, renders markdown, and builds theme CSS", () => {
    expect(escapeHTML(`<div title="a&b">`)).toBe("&lt;div title=&quot;a&amp;b&quot;&gt;");
    expect(highlightCodeHTML("ts", "")).toBe("");

    const highlighted = highlightTypeScriptHTML("export const answer = 42;");
    expect(highlighted).toContain("hl-");
    expect(highlighted).toContain("answer");

    const unknownLanguageHighlighted = highlightCodeHTML("nonexistent-language", "const x = 1;");
    expect(unknownLanguageHighlighted).toContain("x");

    const renderedMarkdown = renderMarkdownToHTML(
      "# Heading\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n```ts\nconst ok = true;\n```\n\n<script>alert(1)</script>",
    );
    expect(renderedMarkdown).toContain('<div class="table-wrap">');
    expect(renderedMarkdown).toContain('class="language-ts"');
    expect(renderedMarkdown).toContain("hl-");
    expect(renderedMarkdown).not.toContain("<script>");

    const stylesheetCSS = buildHighlightStylesheetCSS();
    expect(stylesheetCSS).toContain("@media (prefers-color-scheme: light)");
    expect(stylesheetCSS).toContain("@media (prefers-color-scheme: dark)");
    expect(stylesheetCSS).toContain(".hl-");
    expect(stylesheetCSS).not.toContain("background-color:");
  });

  test("builds sorted search index entries with deduplicated anchors", () => {
    const modules = [
      createModule("src/b.ts", [
        createSymbol({ name: "beta", kind: SYMBOL_KINDS.function }),
        createSymbol({ name: "alpha", kind: SYMBOL_KINDS.function }),
      ]),
      createModule("ttunlov:core", [
        createSymbol({ name: "alpha", kind: SYMBOL_KINDS.function }),
        createSymbol({ name: "Widget", kind: SYMBOL_KINDS.component }),
        createSymbol({ name: "Widget", kind: SYMBOL_KINDS.component }),
      ]),
    ];

    const entries = buildSearchIndexEntries(modules);
    expect(entries).toEqual([
      {
        name: "Widget",
        kind: "component",
        module: "ttunlov:core",
        href: "ttunlov/core.html#widget",
      },
      {
        name: "Widget",
        kind: "component",
        module: "ttunlov:core",
        href: "ttunlov/core.html#widget-2",
      },
      { name: "alpha", kind: "function", module: "src/b.ts", href: "src/b.html#alpha" },
      { name: "alpha", kind: "function", module: "ttunlov:core", href: "ttunlov/core.html#alpha" },
      { name: "beta", kind: "function", module: "src/b.ts", href: "src/b.html#beta" },
    ]);
  });

  test("renders index and module markdown including metadata and empty states", () => {
    expect(renderIndexMarkdown([])).toContain("No exported symbols were found.");

    const emptyModuleMarkdown = renderModuleMarkdown(
      createModule("src/empty.ts", [], {
        supports: ["linux"],
        summary: "`src/empty.ts`: Empty module.",
      }),
    );
    expect(emptyModuleMarkdown).toContain("**Supports:** `linux`");
    expect(emptyModuleMarkdown).toContain("Empty module.");
    expect(emptyModuleMarkdown).toContain("_No exported symbols._");

    const documentedModule = createModule(
      "ttunlov:demo",
      [
        createSymbol({
          name: "greet",
          kind: SYMBOL_KINDS.function,
          isAsync: true,
          isDefaultExport: true,
          deprecated: "Use greetUser instead",
          signature: "export async function greet(name?: string): Promise<string>",
          parameters: [
            {
              name: "name",
              isOptional: true,
              isRest: false,
              typeAnnotation: "string | undefined",
              description: "Target | caller\nname",
            },
          ],
          docs: {
            summary: "Greets a caller.",
            returns: "Greeting message.",
            throws: ["Error when empty"],
            examples: ["await greet('Ada')", "```ts\nawait greet('Grace')\n```"],
            see: ["`greetUser`"],
            supports: ["linux", "macos"],
          },
          members: [
            {
              kind: MEMBER_KINDS.method,
              name: "format",
              signature: "format(): string",
              docs: { summary: "Formats text" },
            },
          ],
        }),
      ],
      {
        supports: ["linux"],
        summary: "`ttunlov:demo`: Demo module.\n\nSecond paragraph.",
      },
    );

    const indexMarkdown = renderIndexMarkdown([documentedModule]);
    expect(indexMarkdown).toContain("## ttunlov Standard Library");
    expect(indexMarkdown).toContain("[`ttunlov:demo`](./ttunlov/demo.md) (linux) — Demo module.");

    const moduleMarkdown = renderModuleMarkdown(documentedModule);
    expect(moduleMarkdown).toContain("## Table of Contents");
    expect(moduleMarkdown).toContain("## Functions");
    expect(moduleMarkdown).toContain("`function` `default` `async` `linux` `macos`");
    expect(moduleMarkdown).toContain("> **Deprecated**: Use greetUser instead");
    expect(moduleMarkdown).toContain("#### Parameters");
    expect(moduleMarkdown).toContain("`name?` | `string \\| undefined` | Target \\| caller name");
    expect(moduleMarkdown).toContain("#### Returns");
    expect(moduleMarkdown).toContain("#### Throws");
    expect(moduleMarkdown).toContain("#### Members");
    expect(moduleMarkdown).toContain("##### Methods");
    expect(moduleMarkdown).toContain("#### Example");
    expect(moduleMarkdown).toContain("#### See Also");
  });
});
