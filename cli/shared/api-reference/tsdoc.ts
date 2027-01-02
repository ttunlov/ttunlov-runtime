import type { ModuleSymbols } from "ttunlov:toolchain/symbols";

import { moduleOutputRelativePath, rootRelativePrefix, symbolAnchors } from "./grouping.ts";

interface TSDocSymbolTarget {
  readonly anchor: string;
  readonly modulePath: string;
  readonly outputPath: string;
}

export interface TSDocLinkIndex {
  readonly extension: "html" | "md";
  readonly modulesByPath: ReadonlyMap<string, string>;
  readonly symbolsByModule: ReadonlyMap<string, ReadonlyMap<string, string>>;
  readonly uniqueGlobalSymbols: ReadonlyMap<string, TSDocSymbolTarget>;
}

export interface TSDocLinkContext {
  readonly currentModulePath: string | undefined;
  readonly currentModuleSymbols: ReadonlyMap<string, string>;
  readonly index: TSDocLinkIndex;
  readonly rootPrefix: string;
}

const EMPTY_SYMBOL_MAP: ReadonlyMap<string, string> = new Map();
const HTTP_URL_PATTERN = /^https?:\/\//iu;
const INLINE_TAG_PATTERN = /^\{@(linkcode|linkplain|link)(?:\s+([^}]+))?\}/iu;

export function createTSDocLinkIndex(
  modules: readonly ModuleSymbols[],
  extension: "html" | "md",
): TSDocLinkIndex {
  const modulesByPath = new Map<string, string>();
  const symbolsByModule = new Map<string, ReadonlyMap<string, string>>();
  const globalMatches = new Map<string, TSDocSymbolTarget | null>();

  for (const moduleDoc of modules) {
    const outputPath = moduleOutputRelativePath(moduleDoc.path, extension);
    modulesByPath.set(moduleDoc.path, outputPath);

    const anchors = symbolAnchors(moduleDoc.symbols);
    const moduleSymbolMap = new Map<string, string>();
    for (let index = 0; index < moduleDoc.symbols.length; index += 1) {
      const symbol = moduleDoc.symbols[index];
      const anchor = anchors[index];
      if (symbol === undefined || anchor === undefined) {
        continue;
      }
      if (!moduleSymbolMap.has(symbol.name)) {
        moduleSymbolMap.set(symbol.name, anchor);
      }
      const existing = globalMatches.get(symbol.name);
      if (existing === undefined) {
        globalMatches.set(symbol.name, { anchor, modulePath: moduleDoc.path, outputPath });
      } else if (existing !== null && existing.modulePath !== moduleDoc.path) {
        globalMatches.set(symbol.name, null);
      }
    }
    symbolsByModule.set(moduleDoc.path, moduleSymbolMap);
  }

  const uniqueGlobalSymbols = new Map<string, TSDocSymbolTarget>();
  for (const [name, target] of globalMatches) {
    if (target !== null) {
      uniqueGlobalSymbols.set(name, target);
    }
  }

  return {
    extension,
    modulesByPath,
    symbolsByModule,
    uniqueGlobalSymbols,
  };
}

export function createTSDocLinkContext(
  index: TSDocLinkIndex,
  currentModulePath?: string,
): TSDocLinkContext {
  const currentOutputPath =
    currentModulePath === undefined
      ? `index.${index.extension}`
      : moduleOutputRelativePath(currentModulePath, index.extension);
  return {
    currentModulePath,
    currentModuleSymbols:
      currentModulePath === undefined
        ? EMPTY_SYMBOL_MAP
        : (index.symbolsByModule.get(currentModulePath) ?? EMPTY_SYMBOL_MAP),
    index,
    rootPrefix: rootRelativePrefix(currentOutputPath),
  };
}

function formatLinkLabel(text: string, shouldFormatAsCode: boolean): string {
  if (!shouldFormatAsCode) {
    return text;
  }
  if (text.startsWith("`") && text.endsWith("`") && text.length >= 2) {
    return text;
  }
  return `\`${text}\``;
}

function stripMemberSuffix(symbolReference: string): string {
  const separatorIndex = symbolReference.search(/[.#]/u);
  return separatorIndex === -1 ? symbolReference : symbolReference.slice(0, separatorIndex);
}

function resolveTargetHref(target: string, context: TSDocLinkContext): string | undefined {
  if (HTTP_URL_PATTERN.test(target)) {
    return target;
  }

  const { index, rootPrefix } = context;

  // Explicit module#symbol or module!symbol reference
  const moduleSplitMatch = /^([^#!]+)[#!](.+)$/u.exec(target);
  if (moduleSplitMatch !== null) {
    const modulePath = moduleSplitMatch[1]?.trim() ?? "";
    const symbolReference = moduleSplitMatch[2]?.trim() ?? "";
    const outputPath = index.modulesByPath.get(modulePath);
    if (outputPath !== undefined) {
      const symbolName = stripMemberSuffix(symbolReference);
      const anchor = index.symbolsByModule.get(modulePath)?.get(symbolName);
      const hrefBase = modulePath === context.currentModulePath ? "" : `${rootPrefix}${outputPath}`;
      return anchor === undefined ? `${rootPrefix}${outputPath}` : `${hrefBase}#${anchor}`;
    }
  }

  // Exact module path reference (e.g. {@link ttunlov:crypto/digest})
  const directModuleOutput = index.modulesByPath.get(target);
  if (directModuleOutput !== undefined) {
    return `${rootPrefix}${directModuleOutput}`;
  }

  const baseSymbolName = stripMemberSuffix(target);

  // Same-module symbol reference (e.g. {@link deriveHKDF} or {@link HKDFOptions.hash})
  const localAnchor = context.currentModuleSymbols.get(baseSymbolName);
  if (localAnchor !== undefined) {
    return `#${localAnchor}`;
  }

  // Unique cross-module symbol reference (e.g. {@link Disposable})
  const globalTarget = index.uniqueGlobalSymbols.get(baseSymbolName);
  if (globalTarget !== undefined) {
    return `${rootPrefix}${globalTarget.outputPath}#${globalTarget.anchor}`;
  }

  return undefined;
}

function parseInlineTagBody(rawBody: string): { readonly label: string; readonly target: string } {
  const trimmed = rawBody.trim();
  const pipeIndex = trimmed.indexOf("|");
  if (pipeIndex !== -1) {
    return {
      target: trimmed.slice(0, pipeIndex).trim(),
      label: trimmed.slice(pipeIndex + 1).trim(),
    };
  }
  const whitespaceMatch = /\s+/u.exec(trimmed);
  if (whitespaceMatch !== null) {
    return {
      target: trimmed.slice(0, whitespaceMatch.index).trim(),
      label: trimmed.slice(whitespaceMatch.index + whitespaceMatch[0].length).trim(),
    };
  }
  return { target: trimmed, label: "" };
}

function renderInlineTag(tagKind: string, rawBody: string, context: TSDocLinkContext): string {
  const { target, label } = parseInlineTagBody(rawBody);
  if (target.length === 0) {
    return "";
  }
  const normalizedKind = tagKind.toLowerCase();
  const hasCustomLabel = label.length > 0;
  const displayText = hasCustomLabel ? label : target;
  const shouldFormatAsCode =
    normalizedKind === "linkcode" ||
    (normalizedKind === "link" && !hasCustomLabel && !HTTP_URL_PATTERN.test(target));
  const formattedLabel = formatLinkLabel(displayText, shouldFormatAsCode);
  const href = resolveTargetHref(target, context);
  return href === undefined ? formattedLabel : `[${formattedLabel}](${href})`;
}

function resolveInlineTagsInLine(line: string, context: TSDocLinkContext): string {
  if (!line.includes("{@")) {
    return line;
  }

  let output = "";
  let index = 0;
  while (index < line.length) {
    const character = line.charAt(index);

    // Preserve inline code spans verbatim so `{@link ...}` or `{@render ...}` inside backticks is untouched.
    if (character === "`") {
      let tickCount = 0;
      while (index + tickCount < line.length && line.charAt(index + tickCount) === "`") {
        tickCount += 1;
      }
      const delimiter = "`".repeat(tickCount);
      const closingIndex = line.indexOf(delimiter, index + tickCount);
      if (closingIndex !== -1) {
        output += line.slice(index, closingIndex + tickCount);
        index = closingIndex + tickCount;
        continue;
      }
    }

    if (character === "{" && line.charAt(index + 1) === "@") {
      const match = INLINE_TAG_PATTERN.exec(line.slice(index));
      if (match !== null) {
        const tagKind = match[1] ?? "link";
        const rawBody = match[2] ?? "";
        output += renderInlineTag(tagKind, rawBody, context);
        index += match[0].length;
        continue;
      }
    }

    output += character;
    index += 1;
  }
  return output;
}

export function resolveTSDocInlineTags(markdown: string, context: TSDocLinkContext): string {
  if (!markdown.includes("{@")) {
    return markdown;
  }

  const lines = markdown.split("\n");
  const resolvedLines: string[] = [];
  let activeFenceMarker: string | undefined;

  for (const line of lines) {
    const trimmedStart = line.trimStart();
    if (activeFenceMarker !== undefined) {
      resolvedLines.push(line);
      if (trimmedStart.startsWith(activeFenceMarker)) {
        activeFenceMarker = undefined;
      }
      continue;
    }

    const fenceMatch = /^(`{3,}|~{3,})/u.exec(trimmedStart);
    if (fenceMatch !== null) {
      activeFenceMarker = fenceMatch[1];
      resolvedLines.push(line);
      continue;
    }

    resolvedLines.push(resolveInlineTagsInLine(line, context));
  }

  return resolvedLines.join("\n");
}
