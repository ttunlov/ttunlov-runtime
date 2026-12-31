import type {
  ExtractedSymbol,
  MemberKind,
  ModuleSymbols,
  SymbolKind,
  SymbolMember,
} from "ttunlov:toolchain/symbols";
import { slugify } from "ttunlov:text/slugify";
import { MEMBER_KINDS, SYMBOL_KINDS } from "ttunlov:toolchain/symbols";

import type { NavigationGroup } from "../../components/ui/DocsShell.svelte";
import type { TableOfContentsItem } from "../../components/ui/TableOfContents.svelte";

export interface ModuleSection {
  readonly anchor: string;
  readonly modules: readonly ModuleSymbols[];
  readonly title: string;
}

export interface AnchoredSymbol {
  readonly anchor: string;
  readonly symbol: ExtractedSymbol;
}

export interface SymbolKindGroup {
  readonly anchor: string;
  readonly heading: string;
  readonly kind: SymbolKind;
  readonly symbols: readonly AnchoredSymbol[];
}

export interface MemberKindGroup {
  readonly heading: string;
  readonly kind: MemberKind;
  readonly members: readonly SymbolMember[];
}

export const SYMBOL_KIND_DISPLAY_ORDER: readonly SymbolKind[] = [
  SYMBOL_KINDS.component,
  SYMBOL_KINDS.variable,
  SYMBOL_KINDS.typeAlias,
  SYMBOL_KINDS.enum,
  SYMBOL_KINDS.interface,
  SYMBOL_KINDS.class,
  SYMBOL_KINDS.function,
  SYMBOL_KINDS.reExport,
];

const SYMBOL_KIND_SINGULAR_LABELS: Readonly<Record<SymbolKind, string>> = {
  [SYMBOL_KINDS.component]: "component",
  [SYMBOL_KINDS.variable]: "variable",
  [SYMBOL_KINDS.typeAlias]: "type",
  [SYMBOL_KINDS.enum]: "enum",
  [SYMBOL_KINDS.interface]: "interface",
  [SYMBOL_KINDS.class]: "class",
  [SYMBOL_KINDS.function]: "function",
  [SYMBOL_KINDS.reExport]: "re-export",
};

const SYMBOL_KIND_PLURAL_HEADINGS: Readonly<Record<SymbolKind, string>> = {
  [SYMBOL_KINDS.component]: "Components",
  [SYMBOL_KINDS.variable]: "Variables",
  [SYMBOL_KINDS.typeAlias]: "Type Aliases",
  [SYMBOL_KINDS.enum]: "Enums",
  [SYMBOL_KINDS.interface]: "Interfaces",
  [SYMBOL_KINDS.class]: "Classes",
  [SYMBOL_KINDS.function]: "Functions",
  [SYMBOL_KINDS.reExport]: "Re-exports",
};

const MEMBER_KIND_PLURAL_HEADINGS: Readonly<Record<MemberKind, string>> = {
  [MEMBER_KINDS.constructor]: "Constructors",
  [MEMBER_KINDS.property]: "Properties",
  [MEMBER_KINDS.getter]: "Getters",
  [MEMBER_KINDS.setter]: "Setters",
  [MEMBER_KINDS.method]: "Methods",
  [MEMBER_KINDS.callSignature]: "Call Signatures",
  [MEMBER_KINDS.indexSignature]: "Index Signatures",
  [MEMBER_KINDS.constructSignature]: "Construct Signatures",
  [MEMBER_KINDS.enumMember]: "Enum Members",
};

const MEMBER_KIND_DISPLAY_ORDER: readonly MemberKind[] = [
  MEMBER_KINDS.constructor,
  MEMBER_KINDS.property,
  MEMBER_KINDS.getter,
  MEMBER_KINDS.setter,
  MEMBER_KINDS.method,
  MEMBER_KINDS.callSignature,
  MEMBER_KINDS.indexSignature,
  MEMBER_KINDS.constructSignature,
  MEMBER_KINDS.enumMember,
];

const MODULE_SECTION_TITLES = [
  "ttunlov Standard Library",
  "Svelte",
  "Global APIs",
  "Modules",
] as const;

export function compareAlphabetically(left: string, right: string): number {
  const caseInsensitive = left.toLowerCase().localeCompare(right.toLowerCase());
  return caseInsensitive === 0 ? left.localeCompare(right) : caseInsensitive;
}

export function symbolKindSingularLabel(kind: SymbolKind): string {
  return SYMBOL_KIND_SINGULAR_LABELS[kind];
}

export function symbolKindPluralHeading(kind: SymbolKind): string {
  return SYMBOL_KIND_PLURAL_HEADINGS[kind];
}

export function memberKindPluralHeading(kind: MemberKind): string {
  return MEMBER_KIND_PLURAL_HEADINGS[kind];
}

export function formatSymbolKindLabel(symbol: ExtractedSymbol): string {
  const parts: string[] = [];
  if (symbol.isDefaultExport === true) {
    parts.push("default");
  }
  if (symbol.isAbstract === true) {
    parts.push("abstract");
  }
  if (symbol.isAsync === true) {
    parts.push("async");
  }
  parts.push(symbolKindSingularLabel(symbol.kind));
  return parts.join(" ");
}

export function moduleOutputRelativePath(modulePath: string, extension: "html" | "md"): string {
  const trimmed = modulePath.replaceAll("\\", "/").replace(/^(?:\.\/|\/)+/u, "");
  const stripped = trimmed
    .replace(/\.d\.ts$/u, "")
    .replace(/\.(?:tsx|mts|ts|jsx|mjs|js|svelte)$/u, "");
  const safePath = stripped.replaceAll(":", "/");
  return `${safePath}.${extension}`;
}

export function rootRelativePrefix(relativeOutputPath: string): string {
  const depth = relativeOutputPath.split("/").length - 1;
  return depth <= 0 ? "./" : "../".repeat(depth);
}

export function slugifyAnchor(text: string): string {
  return slugify(text) || "section";
}

export function symbolAnchors(symbols: readonly ExtractedSymbol[]): string[] {
  const counts = new Map<string, number>();
  return symbols.map((symbol) => {
    const base = slugifyAnchor(symbol.name);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    return seen === 0 ? base : `${base}-${seen + 1}`;
  });
}

function moduleSectionRank(modulePath: string): number {
  if (modulePath.startsWith("ttunlov:")) {
    return 0;
  }
  if (modulePath === "svelte" || modulePath.startsWith("svelte/")) {
    return 1;
  }
  if (modulePath.startsWith("globalThis/")) {
    return 2;
  }
  return 3;
}

export function groupModulesBySection(modules: readonly ModuleSymbols[]): ModuleSection[] {
  const buckets: ModuleSymbols[][] = [[], [], [], []];
  for (const moduleDoc of modules) {
    const bucket = buckets[moduleSectionRank(moduleDoc.path)];
    if (bucket !== undefined) {
      bucket.push(moduleDoc);
    }
  }

  const sections: ModuleSection[] = [];
  for (let index = 0; index < MODULE_SECTION_TITLES.length; index += 1) {
    const title = MODULE_SECTION_TITLES[index];
    const bucket = buckets[index];
    if (title === undefined || bucket === undefined || bucket.length === 0) {
      continue;
    }
    bucket.sort((left, right) => compareAlphabetically(left.path, right.path));
    sections.push({
      title,
      anchor: slugifyAnchor(title),
      modules: bucket,
    });
  }
  return sections;
}

export function groupSymbolsByKind(
  symbols: readonly ExtractedSymbol[],
  anchors: readonly string[],
): SymbolKindGroup[] {
  const groups: SymbolKindGroup[] = [];
  for (const kind of SYMBOL_KIND_DISPLAY_ORDER) {
    const matching: AnchoredSymbol[] = [];
    for (let index = 0; index < symbols.length; index += 1) {
      const symbol = symbols[index];
      const anchor = anchors[index];
      if (symbol !== undefined && anchor !== undefined && symbol.kind === kind) {
        matching.push({ symbol, anchor });
      }
    }
    if (matching.length > 0) {
      matching.sort((left, right) => compareAlphabetically(left.symbol.name, right.symbol.name));
      const heading = symbolKindPluralHeading(kind);
      groups.push({ kind, heading, anchor: slugifyAnchor(heading), symbols: matching });
    }
  }
  return groups;
}

export function groupMembersByKind(members: readonly SymbolMember[]): MemberKindGroup[] {
  const groups: MemberKindGroup[] = [];
  for (const kind of MEMBER_KIND_DISPLAY_ORDER) {
    const matching = members
      .filter((member) => member.kind === kind)
      .toSorted((left, right) => compareAlphabetically(left.name, right.name));
    if (matching.length > 0) {
      groups.push({ kind, heading: memberKindPluralHeading(kind), members: matching });
    }
  }
  return groups;
}

export function stripRedundantModulePrefix(modulePath: string, text: string): string {
  const trimmed = text.trim();
  const backtickPrefix = `\`${modulePath}\``;
  if (trimmed.startsWith(backtickPrefix)) {
    const remainder = trimmed.slice(backtickPrefix.length).replace(/^\s*(?::|—|–|-)\s*/u, "");
    if (remainder.length > 0) {
      return remainder;
    }
  }
  const ambientPrefix = trimmed.match(/^Ambient [^:]+:\s*/u);
  if (ambientPrefix !== null) {
    const remainder = trimmed.slice(ambientPrefix[0].length);
    if (remainder.length > 0) {
      return remainder;
    }
  }
  return trimmed;
}

export function firstParagraphSummary(modulePath: string, summary: string | undefined): string {
  if (summary === undefined || summary.length === 0) {
    return "";
  }
  const firstParagraph = summary.split("\n\n")[0];
  if (firstParagraph === undefined || firstParagraph.length === 0) {
    return "";
  }
  return stripRedundantModulePrefix(modulePath, firstParagraph);
}

export function buildNavigationGroups(
  sections: readonly ModuleSection[],
  rootPrefix: string,
  activeModulePath?: string,
): readonly NavigationGroup[] {
  return sections.map((section) => ({
    title: section.title,
    links: section.modules.map((moduleDoc) => ({
      label: moduleDoc.path,
      href: `${rootPrefix}${moduleOutputRelativePath(moduleDoc.path, "html")}`,
      isActive: activeModulePath === moduleDoc.path,
    })),
  }));
}

export function buildIndexTableOfContents(
  sections: readonly ModuleSection[],
): readonly TableOfContentsItem[] {
  return sections.map((section) => ({
    label: section.title,
    href: `#${section.anchor}`,
  }));
}

export function buildModuleTableOfContents(
  groupedSymbols: readonly SymbolKindGroup[],
): readonly TableOfContentsItem[] {
  return groupedSymbols.map((group) => ({
    label: group.heading,
    href: `#${group.anchor}`,
    children: group.symbols.map((item) => ({
      label: item.symbol.name,
      href: `#${item.anchor}`,
      isCode: true,
    })),
  }));
}
