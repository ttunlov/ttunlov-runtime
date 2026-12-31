import type { ExtractedSymbol, ModuleSymbols } from "ttunlov:toolchain/symbols";

import type { SearchIndexEntry } from "./search.ts";
import type {
  RenderedIndexPage,
  RenderedMemberGroup,
  RenderedModulePage,
  RenderedSymbol,
  RenderedSymbolExample,
  RenderedSymbolGroup,
  SidebarNavigationSection,
} from "./types.ts";
import {
  buildIndexTableOfContents,
  buildModuleTableOfContents,
  firstParagraphSummary,
  formatSymbolKindLabel,
  groupMembersByKind,
  groupModulesBySection,
  groupSymbolsByKind,
  moduleOutputRelativePath,
  stripRedundantModulePrefix,
  symbolAnchors,
} from "./grouping.ts";
import {
  highlightCodeHTML,
  highlightTypeScriptHTML,
  renderMarkdownToHTML,
} from "./highlighting.ts";
import { buildSearchIndexEntries } from "./search.ts";

interface ApiReferenceDataset {
  readonly indexPage: RenderedIndexPage;
  readonly modulesBySlug: ReadonlyMap<string, ModuleSymbols>;
  readonly navigation: readonly SidebarNavigationSection[];
  readonly renderedModules: Map<string, RenderedModulePage>;
  readonly searchIndex: readonly SearchIndexEntry[];
}

const ACTIVE_DATASET = new AsyncContext.Variable<ApiReferenceDataset | undefined>({
  name: "ttunlov.cli.apiReferenceDataset",
});

export function moduleOutputSlug(modulePath: string): string {
  return moduleOutputRelativePath(modulePath, "html").replace(/\.html$/u, "");
}

function renderSymbol(symbol: ExtractedSymbol, anchor: string): RenderedSymbol {
  const memberGroups: RenderedMemberGroup[] =
    symbol.members !== undefined && symbol.members.length > 0
      ? groupMembersByKind(symbol.members).map((group) => ({
          heading: group.heading,
          members: group.members.map((member) => ({
            signatureHTML: highlightTypeScriptHTML(member.signature),
            summaryHTML:
              member.docs.summary !== undefined && member.docs.summary.length > 0
                ? renderMarkdownToHTML(member.docs.summary)
                : "",
            supports: member.docs.supports,
          })),
        }))
      : [];

  const examples: RenderedSymbolExample[] = (symbol.docs.examples ?? []).map((example) =>
    example.includes("```")
      ? { html: renderMarkdownToHTML(example), kind: "markdown" }
      : { highlightedHTML: highlightCodeHTML("ts", example), kind: "code", language: "ts" },
  );

  return {
    anchor,
    deprecatedHTML:
      symbol.deprecated !== undefined && symbol.deprecated.length > 0
        ? renderMarkdownToHTML(symbol.deprecated)
        : "",
    examples,
    isDeprecated: symbol.deprecated !== undefined,
    kindLabel: formatSymbolKindLabel(symbol),
    memberGroups,
    name: symbol.name,
    parameters: (symbol.parameters ?? []).map((parameter) => ({
      descriptionHTML:
        parameter.description !== undefined && parameter.description.length > 0
          ? renderMarkdownToHTML(parameter.description)
          : "",
      isOptional: parameter.isOptional,
      isRest: parameter.isRest,
      name: parameter.name,
      typeHTML: highlightTypeScriptHTML(parameter.typeAnnotation ?? "unknown"),
    })),
    returnsHTML:
      symbol.docs.returns !== undefined && symbol.docs.returns.length > 0
        ? renderMarkdownToHTML(symbol.docs.returns)
        : "",
    seeHTML: (symbol.docs.see ?? []).map((entry) => renderMarkdownToHTML(entry)),
    signatureHTML: symbol.signature.length > 0 ? highlightCodeHTML("ts", symbol.signature) : "",
    sourceLocation: `${symbol.source.file}:${String(symbol.source.line)}`,
    summaryHTML:
      symbol.docs.summary !== undefined && symbol.docs.summary.length > 0
        ? renderMarkdownToHTML(symbol.docs.summary)
        : "",
    supports: symbol.docs.supports,
    throwsHTML: (symbol.docs.throws ?? []).map((entry) => renderMarkdownToHTML(entry)),
  };
}

function renderModulePage(moduleDoc: ModuleSymbols): RenderedModulePage {
  const anchors = symbolAnchors(moduleDoc.symbols);
  const groupedSymbols = groupSymbolsByKind(moduleDoc.symbols, anchors);
  const summaryMarkdown =
    moduleDoc.summary !== undefined && moduleDoc.summary.length > 0
      ? stripRedundantModulePrefix(moduleDoc.path, moduleDoc.summary)
      : "";

  const symbolGroups: RenderedSymbolGroup[] = groupedSymbols.map((group) => ({
    anchor: group.anchor,
    heading: group.heading,
    symbols: group.symbols.map((item) => renderSymbol(item.symbol, item.anchor)),
  }));

  return {
    path: moduleDoc.path,
    summaryHTML: summaryMarkdown.length > 0 ? renderMarkdownToHTML(summaryMarkdown) : "",
    supports: moduleDoc.supports,
    symbolGroups,
    tocItems: buildModuleTableOfContents(groupedSymbols),
  };
}

function buildDataset(modules: readonly ModuleSymbols[]): ApiReferenceDataset {
  const sections = groupModulesBySection(modules);
  const navigation: SidebarNavigationSection[] = sections.map((section) => ({
    links: section.modules.map((moduleDoc) => ({
      href: `/${moduleOutputRelativePath(moduleDoc.path, "html")}`,
      label: moduleDoc.path,
    })),
    title: section.title,
  }));

  const indexPage: RenderedIndexPage = {
    sections: sections.map((section) => ({
      anchor: section.anchor,
      modules: section.modules.map((moduleDoc) => {
        const summary = firstParagraphSummary(moduleDoc.path, moduleDoc.summary);
        return {
          href: `/${moduleOutputRelativePath(moduleDoc.path, "html")}`,
          path: moduleDoc.path,
          summaryHTML: summary.length > 0 ? renderMarkdownToHTML(summary) : "",
          supports: moduleDoc.supports,
        };
      }),
      title: section.title,
    })),
    tocItems: buildIndexTableOfContents(sections),
  };

  const modulesBySlug = new Map<string, ModuleSymbols>(
    modules.map((moduleDoc) => [moduleOutputSlug(moduleDoc.path), moduleDoc]),
  );

  const searchIndex: SearchIndexEntry[] = buildSearchIndexEntries(modules).map((entry) => ({
    href: `/${entry.href}`,
    kind: entry.kind,
    module: entry.module,
    name: entry.name,
  }));

  return {
    indexPage,
    modulesBySlug,
    navigation,
    renderedModules: new Map(),
    searchIndex,
  };
}

function requireActiveDataset(): ApiReferenceDataset {
  const dataset = ACTIVE_DATASET.get();
  if (dataset === undefined) {
    throw new Error("API reference RPC target called outside runWithApiReferenceDataset().");
  }
  return dataset;
}

export function runWithApiReferenceDataset<Result>(
  modules: readonly ModuleSymbols[],
  callback: () => Result,
): Result {
  return ACTIVE_DATASET.run(buildDataset(modules), callback);
}

export function getNavigation(): readonly SidebarNavigationSection[] {
  return requireActiveDataset().navigation;
}

export function getSearchIndex(): readonly SearchIndexEntry[] {
  return requireActiveDataset().searchIndex;
}

export function getIndexPage(): RenderedIndexPage {
  return requireActiveDataset().indexPage;
}

export function getModulePage(moduleSlug: string): RenderedModulePage | undefined {
  const dataset = requireActiveDataset();
  const cached = dataset.renderedModules.get(moduleSlug);
  if (cached !== undefined) {
    return cached;
  }
  const moduleDoc = dataset.modulesBySlug.get(moduleSlug);
  if (moduleDoc === undefined) {
    return undefined;
  }
  const rendered = renderModulePage(moduleDoc);
  dataset.renderedModules.set(moduleSlug, rendered);
  return rendered;
}
