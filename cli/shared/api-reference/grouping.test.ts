import type { ExtractedSymbol, ModuleSymbols, SymbolMember } from "ttunlov:toolchain/symbols";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { MEMBER_KINDS, SYMBOL_KINDS } from "ttunlov:toolchain/symbols";

import {
  buildIndexTableOfContents,
  buildModuleTableOfContents,
  buildNavigationGroups,
  firstParagraphSummary,
  formatSymbolKindLabel,
  groupMembersByKind,
  groupModulesBySection,
  groupSymbolsByKind,
  memberKindPluralHeading,
  moduleOutputRelativePath,
  rootRelativePrefix,
  slugifyAnchor,
  stripRedundantModulePrefix,
  SYMBOL_KIND_DISPLAY_ORDER,
  symbolAnchors,
  symbolKindPluralHeading,
  symbolKindSingularLabel,
} from "./grouping.ts";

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

describe("api-reference/grouping", () => {
  test("maps symbol and member kinds to labels, headings, and formatted kind labels", () => {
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

    expect(
      formatSymbolKindLabel(
        createSymbol({
          name: "run",
          kind: SYMBOL_KINDS.function,
          isDefaultExport: true,
          isAsync: true,
        }),
      ),
    ).toBe("default async function");
    expect(
      formatSymbolKindLabel(
        createSymbol({ name: "Base", kind: SYMBOL_KINDS.class, isAbstract: true }),
      ),
    ).toBe("abstract class");
  });

  test("normalizes module output paths, root relative prefixes, and deduplicated anchors", () => {
    expect(moduleOutputRelativePath("ttunlov:io/filesystem", "html")).toBe(
      "ttunlov/io/filesystem.html",
    );
    expect(moduleOutputRelativePath("./src/widget.svelte", "md")).toBe("src/widget.md");
    expect(moduleOutputRelativePath("/types/public.d.ts", "html")).toBe("types/public.html");
    expect(moduleOutputRelativePath("lib\\nested\\index.mts", "md")).toBe("lib/nested/index.md");

    expect(rootRelativePrefix("index.html")).toBe("./");
    expect(rootRelativePrefix("svelte/reactivity.html")).toBe("../");
    expect(rootRelativePrefix("ttunlov/io/filesystem.html")).toBe("../../");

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

  test("groups modules, symbols, members, navigation, and table of contents", () => {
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
    expect(sections[0]?.modules.map((entry) => entry.path)).toEqual([
      "ttunlov:io/filesystem",
      "ttunlov:runtime/process",
    ]);
    expect(sections[3]?.modules.map((entry) => entry.path)).toEqual([
      "src/alpha.ts",
      "src/Alpha.ts",
      "src/zebra.ts",
    ]);

    const navigation = buildNavigationGroups(sections, "../", "ttunlov:io/filesystem");
    expect(navigation[0]?.links[0]).toEqual({
      label: "ttunlov:io/filesystem",
      href: "../ttunlov/io/filesystem.html",
      isActive: true,
    });
    expect(navigation[0]?.links[1]?.isActive).toBe(false);

    expect(buildIndexTableOfContents(sections)).toEqual([
      { label: "ttunlov Standard Library", href: "#ttunlov-standard-library" },
      { label: "Svelte", href: "#svelte" },
      { label: "Global APIs", href: "#global-apis" },
      { label: "Modules", href: "#modules" },
    ]);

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

    const moduleTOC = buildModuleTableOfContents(groupedSymbols);
    expect(moduleTOC[2]).toEqual({
      label: "Functions",
      href: "#functions",
      children: [
        { label: "alpha", href: "#alpha", isCode: true },
        { label: "zeta", href: "#zeta", isCode: true },
      ],
    });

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

  test("strips redundant prefixes and extracts first paragraph summaries", () => {
    expect(
      stripRedundantModulePrefix("ttunlov:io/filesystem", "`ttunlov:io/filesystem`: File helpers"),
    ).toBe("File helpers");
    expect(stripRedundantModulePrefix("src/app.ts", "`src/app.ts` — Application entry")).toBe(
      "Application entry",
    );
    expect(stripRedundantModulePrefix("globalThis/Timer", "Ambient global: Timer utilities")).toBe(
      "Timer utilities",
    );
    expect(firstParagraphSummary("src/app.ts", "`src/app.ts`: First.\n\nSecond.")).toBe("First.");
    expect(firstParagraphSummary("src/app.ts", undefined)).toBe("");
  });
});
