import type {
  ExtractedSymbol,
  MemberKind,
  ModuleSymbols,
  SymbolKind,
  SymbolMember,
} from "ttunlov:toolchain/symbols";
import { slugify } from "ttunlov:text/slugify";
import { MEMBER_KINDS, SYMBOL_KINDS } from "ttunlov:toolchain/symbols";

import type { NavigationGroup, NavigationSubgroup } from "../../components/ui/DocsShell.svelte";
import type { TableOfContentsItem } from "../../components/ui/TableOfContents.svelte";
import type { SidebarNavigationSection, SidebarNavigationSubgroup } from "./types.ts";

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

const SYMBOL_KIND_SINGULAR_LABELS: Readonly<Record<SymbolKind, string>> = {
  [SYMBOL_KINDS.reExport]: "re-export",
  [SYMBOL_KINDS.constant]: "constant",
  [SYMBOL_KINDS.variable]: "variable",
  [SYMBOL_KINDS.enum]: "enum",
  [SYMBOL_KINDS.typeAlias]: "type",
  [SYMBOL_KINDS.interface]: "interface",
  [SYMBOL_KINDS.component]: "component",
  [SYMBOL_KINDS.error]: "error",
  [SYMBOL_KINDS.class]: "class",
  [SYMBOL_KINDS.function]: "function",
};

const SYMBOL_KIND_PLURAL_HEADINGS: Readonly<Record<SymbolKind, string>> = {
  [SYMBOL_KINDS.reExport]: "Re-exports",
  [SYMBOL_KINDS.constant]: "Constants",
  [SYMBOL_KINDS.variable]: "Variables",
  [SYMBOL_KINDS.enum]: "Enums",
  [SYMBOL_KINDS.typeAlias]: "Type Aliases",
  [SYMBOL_KINDS.interface]: "Interfaces",
  [SYMBOL_KINDS.component]: "Components",
  [SYMBOL_KINDS.error]: "Errors",
  [SYMBOL_KINDS.class]: "Classes",
  [SYMBOL_KINDS.function]: "Functions",
};

const MEMBER_KIND_PLURAL_HEADINGS: Readonly<Record<MemberKind, string>> = {
  [MEMBER_KINDS.prop]: "Props",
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
  MEMBER_KINDS.prop,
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

const SCHEME_NAMESPACE_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:[^/]+\//u;
const DEFAULT_UNGROUPED_SECTION_TITLE = "Modules";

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

function splitStructuralModuleNamespace(modulePath: string): {
  readonly label: string;
  readonly namespace?: string | undefined;
} {
  if (SCHEME_NAMESPACE_PATTERN.test(modulePath)) {
    const slashIndex = modulePath.indexOf("/");
    return {
      label: modulePath.slice(slashIndex + 1),
      namespace: modulePath.slice(0, slashIndex),
    };
  }
  const lastSlashIndex = modulePath.lastIndexOf("/");
  if (lastSlashIndex > 0) {
    return {
      label: modulePath.slice(lastSlashIndex + 1),
      namespace: modulePath.slice(0, lastSlashIndex),
    };
  }
  return { label: modulePath };
}

function collectKnownNamespaces(modules: readonly ModuleSymbols[]): ReadonlySet<string> {
  const namespaces = new Set<string>();
  for (const moduleDoc of modules) {
    if (moduleDoc.category !== undefined && moduleDoc.category.length > 0) {
      continue;
    }
    const { namespace } = splitStructuralModuleNamespace(moduleDoc.path);
    if (namespace !== undefined) {
      namespaces.add(namespace);
    }
  }
  return namespaces;
}

function resolveModuleGroup(
  moduleDoc: ModuleSymbols,
  knownNamespaces: ReadonlySet<string>,
): { readonly group?: string | undefined; readonly label: string } {
  if (moduleDoc.category !== undefined && moduleDoc.category.length > 0) {
    return { group: moduleDoc.category, label: moduleDoc.path };
  }
  const structural = splitStructuralModuleNamespace(moduleDoc.path);
  if (structural.namespace !== undefined) {
    return { group: structural.namespace, label: structural.label };
  }
  if (knownNamespaces.has(moduleDoc.path)) {
    return { group: moduleDoc.path, label: moduleDoc.path };
  }
  return { label: moduleDoc.path };
}

export function groupModulesBySection(modules: readonly ModuleSymbols[]): ModuleSection[] {
  const knownNamespaces = collectKnownNamespaces(modules);
  const buckets = new Map<string, ModuleSymbols[]>();

  for (const moduleDoc of modules) {
    const { group } = resolveModuleGroup(moduleDoc, knownNamespaces);
    const sectionTitle = group ?? DEFAULT_UNGROUPED_SECTION_TITLE;
    const existing = buckets.get(sectionTitle);
    if (existing === undefined) {
      buckets.set(sectionTitle, [moduleDoc]);
    } else {
      existing.push(moduleDoc);
    }
  }

  return [...buckets.entries()]
    .toSorted(([left], [right]) => compareAlphabetically(left, right))
    .map(([title, bucket]) => ({
      anchor: slugifyAnchor(title),
      modules: bucket.toSorted((left, right) => compareAlphabetically(left.path, right.path)),
      title,
    }));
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

function computeCommonSlashRoot(labels: readonly string[]): string {
  if (labels.length < 2) {
    return "";
  }
  const slashSegmentLists: (readonly string[])[] = [];
  const bareLabels: string[] = [];
  for (const label of labels) {
    if (label.endsWith("/")) {
      return "";
    }
    if (label.includes("/")) {
      slashSegmentLists.push(label.split("/").slice(0, -1));
    } else {
      bareLabels.push(label);
    }
  }
  const firstSegments = slashSegmentLists[0];
  if (firstSegments === undefined || firstSegments.length === 0) {
    return "";
  }
  let commonLength = firstSegments.length;
  for (const candidate of slashSegmentLists.slice(1)) {
    commonLength = Math.min(commonLength, candidate.length);
    for (let segmentIndex = 0; segmentIndex < commonLength; segmentIndex += 1) {
      if (candidate[segmentIndex] !== firstSegments[segmentIndex]) {
        commonLength = segmentIndex;
        break;
      }
    }
  }
  if (commonLength === 0) {
    return "";
  }
  const commonRoot = firstSegments.slice(0, commonLength).join("/");
  if (commonRoot.length === 0 || bareLabels.some((label) => label !== commonRoot)) {
    return "";
  }
  return commonRoot;
}

function normalizeSubgroupLinks(
  title: string,
  links: readonly { readonly href: string; readonly label: string }[],
): readonly { readonly href: string; readonly label: string }[] {
  const commonRoot = computeCommonSlashRoot(links.map((link) => link.label));
  const commonPrefix = commonRoot.length === 0 ? "" : `${commonRoot}/`;
  const annotatedLinks = links.map((link) => {
    const isRoot = link.label === title || (commonRoot.length > 0 && link.label === commonRoot);
    const trimmedLabel =
      commonPrefix.length > 0 && link.label.startsWith(commonPrefix)
        ? link.label.slice(commonPrefix.length)
        : link.label;
    return { href: link.href, isRoot, label: trimmedLabel };
  });

  return annotatedLinks
    .toSorted((left, right) => {
      if (left.isRoot && !right.isRoot) {
        return -1;
      }
      if (right.isRoot && !left.isRoot) {
        return 1;
      }
      return compareAlphabetically(left.label, right.label);
    })
    .map(({ href, label }) => ({ href, label }));
}

export function buildSidebarNavigationSections(
  sections: readonly ModuleSection[],
): readonly SidebarNavigationSection[] {
  const allModules = sections.flatMap((section) => section.modules);
  const knownNamespaces = collectKnownNamespaces(allModules);
  const topLevelLinks: { readonly href: string; readonly label: string }[] = [];
  const linksByNamespace = new Map<string, { readonly href: string; readonly label: string }[]>();

  for (const moduleDoc of allModules) {
    const href = moduleOutputRelativePath(moduleDoc.path, "html");
    const { group, label } = resolveModuleGroup(moduleDoc, knownNamespaces);
    if (group === undefined) {
      topLevelLinks.push({ href, label });
    } else {
      const existingLinks = linksByNamespace.get(group);
      if (existingLinks === undefined) {
        linksByNamespace.set(group, [{ href, label }]);
      } else {
        existingLinks.push({ href, label });
      }
    }
  }

  const subgroups: SidebarNavigationSubgroup[] = [...linksByNamespace.entries()]
    .toSorted(([left], [right]) => compareAlphabetically(left, right))
    .map(([title, links]) => ({
      links: normalizeSubgroupLinks(title, links),
      title,
    }));

  if (topLevelLinks.length === 0 && subgroups.length === 0) {
    return [];
  }
  if (subgroups.length === 0) {
    return [{ links: topLevelLinks }];
  }
  return [{ links: topLevelLinks, subgroups }];
}

export function buildNavigationGroups(
  sections: readonly ModuleSection[],
  rootPrefix: string,
  activeModulePath?: string,
): readonly NavigationGroup[] {
  const activeOutputPath =
    activeModulePath === undefined ? undefined : moduleOutputRelativePath(activeModulePath, "html");
  const projectLink = (link: { readonly href: string; readonly label: string }) => ({
    href: `${rootPrefix}${link.href}`,
    isActive: activeOutputPath === link.href,
    label: link.label,
  });

  return buildSidebarNavigationSections(sections).map((section) => {
    const links = section.links.map(projectLink);
    if (section.subgroups === undefined) {
      return section.title === undefined ? { links } : { links, title: section.title };
    }
    const subgroups: NavigationSubgroup[] = section.subgroups.map((subgroup) => ({
      links: subgroup.links.map(projectLink),
      title: subgroup.title,
    }));
    return section.title === undefined
      ? { links, subgroups }
      : { links, subgroups, title: section.title };
  });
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
