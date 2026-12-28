import type {
  ExtractedSymbol,
  MemberKind,
  ModuleSymbols,
  SymbolKind,
  SymbolMember,
} from "ttunlov:toolchain/symbols";
import { decodeText, encodeText } from "ttunlov:encoding/entities";
import { renderToHTML } from "ttunlov:richtext/markdown";
import { getThemeCSS, renderHTML } from "ttunlov:text/highlight";
import { slugify } from "ttunlov:text/slugify";
import { MEMBER_KINDS, SYMBOL_KINDS } from "ttunlov:toolchain/symbols";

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

export interface SearchIndexEntry {
  readonly href: string;
  readonly kind: string;
  readonly module: string;
  readonly name: string;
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

const MODULE_SECTION_TITLES = [
  "ttunlov Standard Library",
  "Svelte",
  "Global APIs",
  "Modules",
] as const;

export function symbolKindSingularLabel(kind: SymbolKind): string {
  return SYMBOL_KIND_SINGULAR_LABELS[kind];
}

export function symbolKindPluralHeading(kind: SymbolKind): string {
  return SYMBOL_KIND_PLURAL_HEADINGS[kind];
}

export function memberKindPluralHeading(kind: MemberKind): string {
  return MEMBER_KIND_PLURAL_HEADINGS[kind];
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

function compareAlphabetically(left: string, right: string): number {
  const caseInsensitive = left.toLowerCase().localeCompare(right.toLowerCase());
  return caseInsensitive !== 0 ? caseInsensitive : left.localeCompare(right);
}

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
      groups.push({
        kind,
        heading,
        anchor: slugifyAnchor(heading),
        symbols: matching,
      });
    }
  }
  return groups;
}

export function groupMembersByKind(members: readonly SymbolMember[]): MemberKindGroup[] {
  const groups: MemberKindGroup[] = [];
  for (const kind of MEMBER_KIND_DISPLAY_ORDER) {
    const matching = members
      .filter((member) => member.kind === kind)
      .sort((left, right) => compareAlphabetically(left.name, right.name));
    if (matching.length > 0) {
      groups.push({
        kind,
        heading: memberKindPluralHeading(kind),
        members: matching,
      });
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

export function escapeHTML(text: string): string {
  return encodeText(text);
}

function normalizeHighlightLanguage(language: string): string {
  const trimmed = language.trim().toLowerCase();
  if (trimmed.length === 0 || trimmed === "ts" || trimmed === "typescript") {
    return "ts";
  }
  if (trimmed === "js" || trimmed === "javascript" || trimmed === "mjs" || trimmed === "cjs") {
    return "js";
  }
  if (trimmed === "sh" || trimmed === "bash" || trimmed === "shell" || trimmed === "zsh") {
    return "bash";
  }
  return trimmed;
}

export function highlightCodeHTML(language: string, source: string): string {
  if (source.length === 0) {
    return "";
  }
  const resolved = normalizeHighlightLanguage(language);
  try {
    return renderHTML(source, resolved, { classPrefix: "hl-" });
  } catch {
    if (resolved !== "ts") {
      try {
        return renderHTML(source, "ts", { classPrefix: "hl-" });
      } catch {
        return escapeHTML(source);
      }
    }
    return escapeHTML(source);
  }
}

export function highlightTypeScriptHTML(source: string): string {
  return highlightCodeHTML("ts", source);
}

function stripBackgroundRules(css: string): string {
  return css
    .split("\n")
    .filter((line) => !line.trim().startsWith("background-color:"))
    .join("\n");
}

export function buildHighlightStylesheetCSS(): string {
  const lightCSS = stripBackgroundRules(getThemeCSS("InspiredGitHub", { classPrefix: "hl-" }));
  const darkCSS = stripBackgroundRules(getThemeCSS("OneHalfDark", { classPrefix: "hl-" }));
  return `@media (prefers-color-scheme: light) {\n${lightCSS}\n}\n@media (prefers-color-scheme: dark) {\n${darkCSS}\n}\n`;
}

export function renderMarkdownToHTML(markdown: string): string {
  const rawHTML = renderToHTML(markdown, { allowRawHTML: false });
  const wrappedTables = rawHTML.replace(
    /<table>[\s\S]*?<\/table>/gu,
    (tableHTML) => `<div class="table-wrap">\n${tableHTML}</div>\n`,
  );
  return wrappedTables.replace(
    /<pre><code(?:\s+class="language-([^"]*)")?>([\s\S]*?)<\/code><\/pre>/gu,
    (_fullMatch, languageMatch: string | undefined, escapedCode: string) => {
      const language = languageMatch ?? "";
      const decodedCode = decodeText(escapedCode);
      const highlighted = highlightCodeHTML(language, decodedCode);
      const classAttribute = language.length > 0 ? ` class="language-${encodeText(language)}"` : "";
      return `<pre><code${classAttribute}>${highlighted}</code></pre>`;
    },
  );
}

export function buildSearchIndexEntries(modules: readonly ModuleSymbols[]): SearchIndexEntry[] {
  const kindOrder = new Map<SymbolKind, number>(
    SYMBOL_KIND_DISPLAY_ORDER.map((kind, index) => [kind, index]),
  );
  const indexed: { readonly entry: SearchIndexEntry; readonly kindRank: number }[] = [];

  for (const moduleDoc of modules) {
    const page = moduleOutputRelativePath(moduleDoc.path, "html");
    const anchors = symbolAnchors(moduleDoc.symbols);
    for (let index = 0; index < moduleDoc.symbols.length; index += 1) {
      const symbol = moduleDoc.symbols[index];
      const anchor = anchors[index];
      if (symbol === undefined || anchor === undefined) {
        continue;
      }
      indexed.push({
        kindRank: kindOrder.get(symbol.kind) ?? SYMBOL_KIND_DISPLAY_ORDER.length,
        entry: {
          name: symbol.name,
          kind: symbolKindSingularLabel(symbol.kind),
          module: moduleDoc.path,
          href: `${page}#${anchor}`,
        },
      });
    }
  }

  indexed.sort((left, right) => {
    if (left.kindRank !== right.kindRank) {
      return left.kindRank - right.kindRank;
    }
    const nameOrder = compareAlphabetically(left.entry.name, right.entry.name);
    if (nameOrder !== 0) {
      return nameOrder;
    }
    return left.entry.module.localeCompare(right.entry.module);
  });

  return indexed.map((item) => item.entry);
}

export function renderIndexMarkdown(modules: readonly ModuleSymbols[]): string {
  const lines: string[] = ["# API Reference", ""];
  if (modules.length === 0) {
    lines.push("No exported symbols were found.", "");
    return lines.join("\n");
  }

  for (const section of groupModulesBySection(modules)) {
    lines.push(`## ${section.title}`, "");
    for (const moduleDoc of section.modules) {
      const href = moduleOutputRelativePath(moduleDoc.path, "md");
      const supportsSuffix =
        moduleDoc.supports !== undefined && moduleDoc.supports.length > 0
          ? ` (${moduleDoc.supports.join(", ")})`
          : "";
      const summary = firstParagraphSummary(moduleDoc.path, moduleDoc.summary);
      const summarySuffix = summary.length > 0 ? ` — ${summary.replaceAll("\n", " ")}` : "";
      lines.push(`- [\`${moduleDoc.path}\`](./${href})${supportsSuffix}${summarySuffix}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function renderModuleMarkdown(moduleDoc: ModuleSymbols): string {
  const lines: string[] = [`# \`${moduleDoc.path}\``, ""];
  if (moduleDoc.supports !== undefined && moduleDoc.supports.length > 0) {
    lines.push(`**Supports:** ${moduleDoc.supports.map((token) => `\`${token}\``).join(", ")}`, "");
  }
  if (moduleDoc.summary !== undefined && moduleDoc.summary.length > 0) {
    lines.push(stripRedundantModulePrefix(moduleDoc.path, moduleDoc.summary), "");
  }
  if (moduleDoc.symbols.length === 0) {
    lines.push("_No exported symbols._", "");
    return lines.join("\n");
  }

  const anchors = symbolAnchors(moduleDoc.symbols);
  const grouped = groupSymbolsByKind(moduleDoc.symbols, anchors);

  lines.push("## Table of Contents", "");
  for (const group of grouped) {
    lines.push(`- [${group.heading}](#${group.anchor})`);
    for (const item of group.symbols) {
      lines.push(`  - [\`${item.symbol.name}\`](#${item.anchor})`);
    }
  }
  lines.push("");

  for (const group of grouped) {
    lines.push(`## ${group.heading}`, "");
    for (const { symbol } of group.symbols) {
      lines.push(`### \`${symbol.name}\``, "");
      const badges = [
        symbolKindSingularLabel(symbol.kind),
        ...(symbol.isDefaultExport === true ? ["default"] : []),
        ...(symbol.isAsync === true ? ["async"] : []),
        ...(symbol.isAbstract === true ? ["abstract"] : []),
        ...(symbol.docs.supports ?? []),
      ];
      lines.push(
        `_${symbol.source.file}:${symbol.source.line}_ · ${badges.map((badge) => `\`${badge}\``).join(" ")}`,
        "",
      );
      if (symbol.deprecated !== undefined) {
        const note = symbol.deprecated.length > 0 ? `: ${symbol.deprecated}` : "";
        lines.push(`> **Deprecated**${note}`, "");
      }
      if (symbol.signature.length > 0) {
        lines.push("```ts", symbol.signature, "```", "");
      }
      if (symbol.docs.summary !== undefined && symbol.docs.summary.length > 0) {
        lines.push(symbol.docs.summary, "");
      }
      if (symbol.parameters !== undefined && symbol.parameters.length > 0) {
        lines.push(
          "#### Parameters",
          "",
          "| Parameter | Type | Description |",
          "| --- | --- | --- |",
        );
        for (const parameter of symbol.parameters) {
          const name = `${parameter.isRest === true ? "..." : ""}${parameter.name}${parameter.isOptional === true ? "?" : ""}`;
          const typeText = (parameter.typeAnnotation ?? "unknown").replaceAll("|", "\\|");
          const description = (parameter.description ?? "")
            .replaceAll("\n", " ")
            .replaceAll("|", "\\|");
          lines.push(`| \`${name}\` | \`${typeText}\` | ${description} |`);
        }
        lines.push("");
      }
      if (symbol.docs.returns !== undefined && symbol.docs.returns.length > 0) {
        lines.push("#### Returns", "", symbol.docs.returns, "");
      }
      if (symbol.docs.throws !== undefined && symbol.docs.throws.length > 0) {
        lines.push("#### Throws", "");
        for (const note of symbol.docs.throws) {
          lines.push(`- ${note}`);
        }
        lines.push("");
      }
      if (symbol.members !== undefined && symbol.members.length > 0) {
        lines.push("#### Members", "");
        for (const memberGroup of groupMembersByKind(symbol.members)) {
          lines.push(`##### ${memberGroup.heading}`, "");
          for (const member of memberGroup.members) {
            const memberSummary =
              member.docs.summary !== undefined && member.docs.summary.length > 0
                ? ` — ${member.docs.summary.replaceAll("\n", " ")}`
                : "";
            lines.push(`- \`${member.signature}\`${memberSummary}`);
          }
          lines.push("");
        }
      }
      for (const example of symbol.docs.examples ?? []) {
        lines.push("#### Example", "");
        if (example.includes("```")) {
          lines.push(example, "");
        } else {
          lines.push("```ts", example, "```", "");
        }
      }
      if (symbol.docs.see !== undefined && symbol.docs.see.length > 0) {
        lines.push("#### See Also", "");
        for (const reference of symbol.docs.see) {
          lines.push(`- ${reference}`);
        }
        lines.push("");
      }
    }
  }

  return lines.join("\n");
}
