import type { ExtractedSymbol, ModuleSymbols } from "ttunlov:toolchain/symbols";
import { SYMBOL_KINDS } from "ttunlov:toolchain/symbols";

import type { SearchIndexEntry } from "./search.ts";
import type { TSDocLinkContext, TSDocLinkIndex } from "./tsdoc.ts";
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
  buildSidebarNavigationSections,
  firstParagraphSummary,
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
import { createTSDocLinkContext, createTSDocLinkIndex, resolveTSDocInlineTags } from "./tsdoc.ts";

interface ApiReferenceDataset {
  readonly indexPage: RenderedIndexPage;
  readonly linkIndex: TSDocLinkIndex;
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

function renderDocMarkdownHTML(
  markdown: string | undefined,
  linkContext: TSDocLinkContext,
): string {
  if (markdown === undefined || markdown.length === 0) {
    return "";
  }
  return renderMarkdownToHTML(resolveTSDocInlineTags(markdown, linkContext));
}

function renderExamples(
  examples: readonly string[] | undefined,
  linkContext: TSDocLinkContext,
): readonly RenderedSymbolExample[] {
  return (examples ?? []).map((example) =>
    example.includes("```")
      ? { html: renderDocMarkdownHTML(example, linkContext), kind: "markdown" }
      : { highlightedHTML: highlightCodeHTML("ts", example), kind: "code", language: "ts" },
  );
}

function renderSymbol(
  symbol: ExtractedSymbol,
  anchor: string,
  linkContext: TSDocLinkContext,
): RenderedSymbol {
  const memberGroups: RenderedMemberGroup[] =
    symbol.members !== undefined && symbol.members.length > 0
      ? groupMembersByKind(symbol.members).map((group) => ({
          heading: group.heading,
          members: group.members.map((member) => ({
            defaultHTML: renderDocMarkdownHTML(member.docs.defaultValue, linkContext),
            deprecatedHTML: renderDocMarkdownHTML(member.deprecated, linkContext),
            isBindable: member.isBindable === true,
            isDeprecated: member.deprecated !== undefined,
            returnsHTML: renderDocMarkdownHTML(member.docs.returns, linkContext),
            signatureHTML: highlightTypeScriptHTML(member.signature),
            summaryHTML: renderDocMarkdownHTML(member.docs.summary, linkContext),
            supports: member.docs.supports,
            throwsHTML: (member.docs.throws ?? []).map((entry) =>
              renderDocMarkdownHTML(entry, linkContext),
            ),
          })),
        }))
      : [];

  const defaultValueText = symbol.docs.defaultValue?.trim() ?? "";
  const normalizedDefaultValue =
    defaultValueText.startsWith("`") && defaultValueText.endsWith("`")
      ? defaultValueText.slice(1, -1).trim()
      : defaultValueText;
  const isRedundantWithInlineSignature =
    (symbol.kind === SYMBOL_KINDS.constant || symbol.kind === SYMBOL_KINDS.variable) &&
    normalizedDefaultValue.length > 0 &&
    symbol.signature.endsWith(` = ${normalizedDefaultValue}`);

  return {
    anchor,
    defaultHTML: isRedundantWithInlineSignature
      ? ""
      : renderDocMarkdownHTML(symbol.docs.defaultValue, linkContext),
    deprecatedHTML: renderDocMarkdownHTML(symbol.deprecated, linkContext),
    examples: renderExamples(symbol.docs.examples, linkContext),
    isDeprecated: symbol.deprecated !== undefined,
    memberGroups,
    name: symbol.name,
    parameters: (symbol.parameters ?? []).map((parameter) => ({
      descriptionHTML: renderDocMarkdownHTML(parameter.description, linkContext),
      isOptional: parameter.isOptional,
      isRest: parameter.isRest,
      name: parameter.name,
      typeHTML: highlightTypeScriptHTML(parameter.typeAnnotation ?? "unknown"),
    })),
    releaseStage: symbol.docs.releaseStage,
    remarksHTML: renderDocMarkdownHTML(symbol.docs.remarks, linkContext),
    returnsHTML: renderDocMarkdownHTML(symbol.docs.returns, linkContext),
    seeHTML: (symbol.docs.see ?? []).map((entry) => renderDocMarkdownHTML(entry, linkContext)),
    signatureHTML: symbol.signature.length > 0 ? highlightCodeHTML("ts", symbol.signature) : "",
    since: symbol.docs.since,
    sourceLocation: `${symbol.source.file}:${String(symbol.source.line)}`,
    summaryHTML: renderDocMarkdownHTML(symbol.docs.summary, linkContext),
    supports: symbol.docs.supports,
    throwsHTML: (symbol.docs.throws ?? []).map((entry) =>
      renderDocMarkdownHTML(entry, linkContext),
    ),
    typeParameters: (symbol.docs.typeParams ?? []).map((typeParameter) => ({
      descriptionHTML: renderDocMarkdownHTML(typeParameter.description, linkContext),
      name: typeParameter.name,
    })),
  };
}

function renderModulePage(moduleDoc: ModuleSymbols, linkIndex: TSDocLinkIndex): RenderedModulePage {
  const linkContext = createTSDocLinkContext(linkIndex, moduleDoc.path);
  const anchors = symbolAnchors(moduleDoc.symbols);
  const groupedSymbols = groupSymbolsByKind(moduleDoc.symbols, anchors);
  const summaryMarkdown =
    moduleDoc.summary !== undefined && moduleDoc.summary.length > 0
      ? stripRedundantModulePrefix(moduleDoc.path, moduleDoc.summary)
      : "";

  const symbolGroups: RenderedSymbolGroup[] = groupedSymbols.map((group) => ({
    anchor: group.anchor,
    heading: group.heading,
    symbols: group.symbols.map((item) => renderSymbol(item.symbol, item.anchor, linkContext)),
  }));

  return {
    deprecatedHTML: renderDocMarkdownHTML(moduleDoc.deprecated, linkContext),
    examples: renderExamples(moduleDoc.examples, linkContext),
    isDeprecated: moduleDoc.deprecated !== undefined,
    path: moduleDoc.path,
    releaseStage: moduleDoc.releaseStage,
    remarksHTML: renderDocMarkdownHTML(moduleDoc.remarks, linkContext),
    seeHTML: (moduleDoc.see ?? []).map((entry) => renderDocMarkdownHTML(entry, linkContext)),
    since: moduleDoc.since,
    sourceFile: moduleDoc.sourceFile,
    summaryHTML: renderDocMarkdownHTML(summaryMarkdown, linkContext),
    supports: moduleDoc.supports,
    symbolGroups,
    tocItems: buildModuleTableOfContents(groupedSymbols),
  };
}

function buildDataset(modules: readonly ModuleSymbols[]): ApiReferenceDataset {
  const linkIndex = createTSDocLinkIndex(modules, "html");
  const indexLinkContext = createTSDocLinkContext(linkIndex);
  const sections = groupModulesBySection(modules);
  const navigation: readonly SidebarNavigationSection[] = buildSidebarNavigationSections(sections);

  const indexPage: RenderedIndexPage = {
    sections: sections.map((section) => ({
      anchor: section.anchor,
      modules: section.modules.map((moduleDoc) => {
        const summary = firstParagraphSummary(moduleDoc.path, moduleDoc.summary);
        return {
          href: moduleOutputRelativePath(moduleDoc.path, "html"),
          path: moduleDoc.path,
          summaryHTML: renderDocMarkdownHTML(summary, indexLinkContext),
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

  const searchIndex: SearchIndexEntry[] = buildSearchIndexEntries(modules);

  return {
    indexPage,
    linkIndex,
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
  const rendered = renderModulePage(moduleDoc, dataset.linkIndex);
  dataset.renderedModules.set(moduleSlug, rendered);
  return rendered;
}
