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
import { createSymbol } from "./test_fixtures.ts";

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
    ]);

    expect(symbolKindSingularLabel(SYMBOL_KINDS.constant)).toBe("constant");
    expect(symbolKindSingularLabel(SYMBOL_KINDS.error)).toBe("error");
    expect(symbolKindSingularLabel(SYMBOL_KINDS.typeAlias)).toBe("type");
    expect(symbolKindSingularLabel(SYMBOL_KINDS.reExport)).toBe("re-export");
    expect(symbolKindPluralHeading(SYMBOL_KINDS.constant)).toBe("Constants");
    expect(symbolKindPluralHeading(SYMBOL_KINDS.error)).toBe("Errors");
    expect(symbolKindPluralHeading(SYMBOL_KINDS.function)).toBe("Functions");
    expect(symbolKindPluralHeading(SYMBOL_KINDS.class)).toBe("Classes");
    expect(memberKindPluralHeading(MEMBER_KINDS.prop)).toBe("Props");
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
      "globalThis",
      "src",
      "svelte",
      "ttunlov:io",
      "ttunlov:runtime",
    ]);
    expect(sections[1]?.modules.map((entry) => entry.path)).toEqual([
      "src/alpha.ts",
      "src/Alpha.ts",
      "src/zebra.ts",
    ]);
    expect(sections[2]?.modules.map((entry) => entry.path)).toEqual([
      "svelte",
      "svelte/reactivity",
    ]);

    const navigation = buildNavigationGroups(sections, "../", "ttunlov:io/filesystem");
    expect(navigation).toHaveLength(1);
    expect(navigation[0]?.title).toBeUndefined();
    expect(navigation[0]?.links).toEqual([]);
    expect(navigation[0]?.subgroups).toEqual([
      {
        title: "globalThis",
        links: [
          {
            label: "Console",
            href: "../globalThis/Console.html",
            isActive: false,
          },
        ],
      },
      {
        title: "src",
        links: [
          {
            label: "alpha.ts",
            href: "../src/alpha.html",
            isActive: false,
          },
          {
            label: "Alpha.ts",
            href: "../src/Alpha.html",
            isActive: false,
          },
          {
            label: "zebra.ts",
            href: "../src/zebra.html",
            isActive: false,
          },
        ],
      },
      {
        title: "svelte",
        links: [
          {
            label: "svelte",
            href: "../svelte.html",
            isActive: false,
          },
          {
            label: "reactivity",
            href: "../svelte/reactivity.html",
            isActive: false,
          },
        ],
      },
      {
        title: "ttunlov:io",
        links: [
          {
            label: "filesystem",
            href: "../ttunlov/io/filesystem.html",
            isActive: true,
          },
        ],
      },
      {
        title: "ttunlov:runtime",
        links: [
          {
            label: "process",
            href: "../ttunlov/runtime/process.html",
            isActive: false,
          },
        ],
      },
    ]);

    expect(buildIndexTableOfContents(sections)).toEqual([
      { label: "globalThis", href: "#globalthis" },
      { label: "src", href: "#src" },
      { label: "svelte", href: "#svelte" },
      { label: "ttunlov:io", href: "#ttunlov-io" },
      { label: "ttunlov:runtime", href: "#ttunlov-runtime" },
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
      SYMBOL_KINDS.interface,
      SYMBOL_KINDS.component,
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
    expect(firstParagraphSummary("src/app.ts", "`src/app.ts`: First.\n\nSecond.")).toBe("First.");
    expect(firstParagraphSummary("src/app.ts", undefined)).toBe("");
  });

  test("strips common slash prefixes inside explicit @category sidebar groups", () => {
    const modules: ModuleSymbols[] = [
      { path: "globalThis/console", category: "Globals", symbols: [] },
      { path: "globalThis/fetch", category: "Globals", symbols: [] },
      { path: "svelte", category: "Svelte", symbols: [] },
      { path: "svelte/action", category: "Svelte", symbols: [] },
      { path: "svelte/reactivity/window", category: "Svelte", symbols: [] },
      { path: "src/a.ts", category: "Mixed", symbols: [] },
      { path: "lib/b.ts", category: "Mixed", symbols: [] },
      { path: "pkg/alpha", category: "pkg", symbols: [] },
      { path: "pkg/pkg", category: "pkg", symbols: [] },
    ];
    const sections = groupModulesBySection(modules);
    const navigation = buildNavigationGroups(sections, "./", "svelte/action");

    expect(navigation[0]?.subgroups).toEqual([
      {
        title: "Globals",
        links: [
          { label: "console", href: "./globalThis/console.html", isActive: false },
          { label: "fetch", href: "./globalThis/fetch.html", isActive: false },
        ],
      },
      {
        title: "Mixed",
        links: [
          { label: "lib/b.ts", href: "./lib/b.html", isActive: false },
          { label: "src/a.ts", href: "./src/a.html", isActive: false },
        ],
      },
      {
        title: "pkg",
        links: [
          { label: "alpha", href: "./pkg/alpha.html", isActive: false },
          { label: "pkg", href: "./pkg/pkg.html", isActive: false },
        ],
      },
      {
        title: "Svelte",
        links: [
          { label: "svelte", href: "./svelte.html", isActive: false },
          { label: "action", href: "./svelte/action.html", isActive: true },
          {
            label: "reactivity/window",
            href: "./svelte/reactivity/window.html",
            isActive: false,
          },
        ],
      },
    ]);
  });
});
