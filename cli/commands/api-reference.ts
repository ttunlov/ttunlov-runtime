import { choiceOption, createCommand, stringOption, variadic } from "ttunlov:cli/command";
import { readText as readEmbeddedText } from "ttunlov:io/embedded";
import * as LOGICAL_FILE_SYSTEM from "ttunlov:io/filesystem";
import { relative } from "ttunlov:platform/path";
import { exit } from "ttunlov:runtime/lifecycle";
import { getWorkingDirectory } from "ttunlov:runtime/process";
import { createStyler } from "ttunlov:text/ansi";
import type { ModuleSymbols, ExtractedSymbol, SymbolKind } from "ttunlov:toolchain/symbols";
import { extract, isSymbolLanguage } from "ttunlov:toolchain/symbols";
import { prerenderRoutesToFileSystem } from "ttunlov:webapp/prerender";
import { defineRouter } from "ttunlov:webapp/router";
import { defineView } from "ttunlov:webapp/svelte";
import { defineConstantFile } from "ttunlov:webapp/vfs";

import ApiReferenceIndex from "../components/ApiReferenceIndex.svelte";
import ApiReferenceModule from "../components/ApiReferenceModule.svelte";
import {
  buildHighlightStylesheetCSS,
  buildSearchIndexEntries,
  groupModulesBySection,
  moduleOutputRelativePath,
  renderIndexMarkdown,
  renderModuleMarkdown,
  rootRelativePrefix,
} from "../shared/api-reference-layout.ts";
import {
  discoverFilesByLanguage,
  ensureDirectory,
  ensureParentDirectory,
} from "../shared/files.ts";

function isSkippedSourceFilePath(filePath: string): boolean {
  const normalized = filePath.replaceAll("\\", "/");
  return /\.(?:test|spec)\.(?:ts|tsx|mts|js|jsx|mjs)$/u.test(normalized);
}

const NAMED_REEXPORT_PATTERN =
  /^export\s+(?:type\s+)?\{\s*([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*\}\s+from\s+"([^"]+)"$/u;
const WILDCARD_REEXPORT_PATTERN = /^export\s+\*\s+from\s+"([^"]+)"$/u;
const SOURCE_EXTENSION_PATTERN = /\.(?:ts|tsx|mts|js|jsx|mjs)$/u;

const SYMBOL_KIND_ORDER: Readonly<Record<SymbolKind, number>> = {
  component: 0,
  variable: 1,
  "type-alias": 2,
  enum: 3,
  interface: 4,
  class: 5,
  function: 6,
  "re-export": 7,
};

interface ExtractedModuleEntry {
  readonly moduleDoc: ModuleSymbols;
  readonly sourceFilePath: string;
}

function normalizeRelativeModulePath(importerPath: string, specifier: string): string | null {
  const segments = importerPath.split("/");
  segments.pop();
  for (const part of specifier.split("/")) {
    if (part === "" || part === ".") {
      continue;
    }
    if (part === "..") {
      if (segments.length === 0) {
        return null;
      }
      segments.pop();
      continue;
    }
    segments.push(part);
  }
  return segments.join("/");
}

function buildModuleLookup(
  entries: readonly ExtractedModuleEntry[],
): Map<string, ExtractedModuleEntry> {
  const lookup = new Map<string, ExtractedModuleEntry>();
  for (const entry of entries) {
    lookup.set(entry.moduleDoc.path, entry);
    lookup.set(entry.sourceFilePath, entry);
    const withoutExtension = entry.sourceFilePath.replace(SOURCE_EXTENSION_PATTERN, "");
    if (withoutExtension !== entry.sourceFilePath && !lookup.has(withoutExtension)) {
      lookup.set(withoutExtension, entry);
    }
    if (entry.sourceFilePath.startsWith("stdlib/") && entry.sourceFilePath.endsWith(".ts")) {
      const virtualSpecifier = `ttunlov:${entry.sourceFilePath.slice("stdlib/".length, -".ts".length)}`;
      if (!lookup.has(virtualSpecifier)) {
        lookup.set(virtualSpecifier, entry);
      }
    }
  }
  return lookup;
}

function findTargetModule(
  lookup: ReadonlyMap<string, ExtractedModuleEntry>,
  importerSourcePath: string,
  specifier: string,
): ExtractedModuleEntry | undefined {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const normalized = normalizeRelativeModulePath(importerSourcePath, specifier);
    if (normalized === null) {
      return undefined;
    }
    const candidates = [
      normalized,
      `${normalized}.ts`,
      `${normalized}.tsx`,
      `${normalized}.mts`,
      `${normalized}.js`,
      normalized.replace(SOURCE_EXTENSION_PATTERN, ""),
    ];
    for (const candidate of candidates) {
      const found = lookup.get(candidate);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
  return lookup.get(specifier);
}

function cloneResolvedSymbol(
  target: ExtractedSymbol,
  exportedName: string,
  isReExportInternal: boolean,
): ExtractedSymbol {
  const docs = isReExportInternal
    ? { ...target.docs, isInternal: true }
    : target.docs.isInternal === true
      ? { ...target.docs, isInternal: false }
      : target.docs;
  return {
    ...target,
    name: exportedName,
    docs,
  };
}

function resolveNamedReExport(
  lookup: ReadonlyMap<string, ExtractedModuleEntry>,
  importerSourcePath: string,
  reExportSymbol: ExtractedSymbol,
  visited: Set<string>,
): readonly ExtractedSymbol[] {
  const namedMatch = NAMED_REEXPORT_PATTERN.exec(reExportSymbol.signature.trim());
  if (namedMatch !== null) {
    const localName = namedMatch[1] ?? "";
    const exportedName = namedMatch[2] ?? localName;
    const specifier = namedMatch[3] ?? "";
    const targetEntry = findTargetModule(lookup, importerSourcePath, specifier);
    if (targetEntry === undefined) {
      return [reExportSymbol];
    }
    const visitKey = `${targetEntry.sourceFilePath}#${localName}`;
    if (visited.has(visitKey)) {
      return [reExportSymbol];
    }
    const matches = targetEntry.moduleDoc.symbols.filter((symbol) => symbol.name === localName);
    if (matches.length === 0) {
      return [reExportSymbol];
    }
    visited.add(visitKey);
    const resolved: ExtractedSymbol[] = [];
    for (const match of matches) {
      if (match.kind === "re-export") {
        for (const chained of resolveNamedReExport(
          lookup,
          targetEntry.sourceFilePath,
          match,
          visited,
        )) {
          resolved.push(
            cloneResolvedSymbol(chained, exportedName, reExportSymbol.docs.isInternal === true),
          );
        }
      } else {
        resolved.push(
          cloneResolvedSymbol(match, exportedName, reExportSymbol.docs.isInternal === true),
        );
      }
    }
    visited.delete(visitKey);
    return resolved;
  }

  const wildcardMatch = WILDCARD_REEXPORT_PATTERN.exec(reExportSymbol.signature.trim());
  if (wildcardMatch !== null) {
    const specifier = wildcardMatch[1] ?? "";
    const targetEntry = findTargetModule(lookup, importerSourcePath, specifier);
    if (targetEntry === undefined) {
      return [reExportSymbol];
    }
    const visitKey = `${targetEntry.sourceFilePath}#*`;
    if (visited.has(visitKey)) {
      return [];
    }
    visited.add(visitKey);
    const expanded: ExtractedSymbol[] = [];
    for (const targetSymbol of targetEntry.moduleDoc.symbols) {
      if (targetSymbol.docs.isInternal === true) {
        continue;
      }
      if (targetSymbol.kind === "re-export") {
        expanded.push(
          ...resolveNamedReExport(lookup, targetEntry.sourceFilePath, targetSymbol, visited),
        );
      } else {
        expanded.push(
          cloneResolvedSymbol(
            targetSymbol,
            targetSymbol.name,
            reExportSymbol.docs.isInternal === true,
          ),
        );
      }
    }
    visited.delete(visitKey);
    return expanded;
  }

  return [reExportSymbol];
}

function resolveModuleReExports(entries: readonly ExtractedModuleEntry[]): ModuleSymbols[] {
  const lookup = buildModuleLookup(entries);
  return entries.map((entry) => {
    const hasReExport = entry.moduleDoc.symbols.some((symbol) => symbol.kind === "re-export");
    if (!hasReExport) {
      return entry.moduleDoc;
    }
    const resolvedSymbols: ExtractedSymbol[] = [];
    const seenKeys = new Set<string>();
    for (const symbol of entry.moduleDoc.symbols) {
      const expanded =
        symbol.kind === "re-export"
          ? resolveNamedReExport(lookup, entry.sourceFilePath, symbol, new Set<string>())
          : [symbol];
      for (const item of expanded) {
        const dedupeKey = `${item.kind}:${item.name}`;
        if (seenKeys.has(dedupeKey)) {
          continue;
        }
        seenKeys.add(dedupeKey);
        resolvedSymbols.push(item);
      }
    }
    resolvedSymbols.sort((left, right) => {
      const kindDelta = SYMBOL_KIND_ORDER[left.kind] - SYMBOL_KIND_ORDER[right.kind];
      if (kindDelta !== 0) {
        return kindDelta;
      }
      return left.name.localeCompare(right.name);
    });
    return { ...entry.moduleDoc, symbols: resolvedSymbols };
  });
}

function filterPublicSymbol(symbol: ExtractedSymbol): ExtractedSymbol {
  if (symbol.members === undefined) {
    return symbol;
  }
  return {
    ...symbol,
    members: symbol.members.filter((member) => member.docs.isInternal !== true),
  };
}

function filterPublicModules(modules: readonly ModuleSymbols[]): ModuleSymbols[] {
  const publicModules: ModuleSymbols[] = [];
  for (const moduleDoc of modules) {
    if (moduleDoc.isInternal === true) {
      continue;
    }
    const publicSymbols = moduleDoc.symbols
      .filter((symbol) => symbol.docs.isInternal !== true)
      .map((symbol) => filterPublicSymbol(symbol));
    if (moduleDoc.symbols.length > 0 && publicSymbols.length === 0) {
      continue;
    }
    publicModules.push({ ...moduleDoc, symbols: publicSymbols });
  }
  return publicModules;
}

async function extractModules(
  paths: readonly string[],
  workingDirectory: string,
): Promise<ModuleSymbols[]> {
  const discoveredFiles = await discoverFilesByLanguage(paths, isSymbolLanguage, workingDirectory);
  const activeFiles = discoveredFiles.filter(({ filePath }) => !isSkippedSourceFilePath(filePath));
  const extractedBatches = await Promise.all(
    activeFiles.map(async ({ filePath, language }) => {
      const relativePath = relative(workingDirectory, filePath).replaceAll("\\", "/");
      const sourceText = await LOGICAL_FILE_SYSTEM.readText(filePath);
      const modules = await extract(sourceText, language, {
        modulePath: relativePath,
        isDeclaration: filePath.endsWith(".d.ts"),
      });
      return modules.map((moduleDoc) => ({ moduleDoc, sourceFilePath: relativePath }));
    }),
  );
  const rawEntries: ExtractedModuleEntry[] = extractedBatches.flat();
  const resolvedModules = resolveModuleReExports(rawEntries);
  return filterPublicModules(resolvedModules).toSorted((left, right) =>
    left.path.localeCompare(right.path),
  );
}

export const apiReferenceCommand = createCommand({
  name: "api-reference",
  description: "Generate API reference documentation for TypeScript and Svelte 5 files",
  arguments: {
    paths: variadic({
      valueName: "PATHS",
      description: "Files, directories, or globs (default: current directory)",
    }),
  },
  options: {
    outputFormat: choiceOption(["html", "markdown", "json"] as const, {
      default: "html",
      description: "Output format (default: html)",
    }),
    outputDirectory: stringOption({
      valueName: "PATH",
      description: "Output directory for html or markdown (default: api-reference)",
      conflictsWith: ["outputFile"],
    }),
    outputFile: stringOption({
      valueName: "PATH",
      description: "Output file for json (default: api-reference.json)",
      conflictsWith: ["outputDirectory"],
    }),
  },
  async run({ arguments: parsedArguments, logger, options }) {
    const styler = createStyler();
    const workingDirectory = getWorkingDirectory();
    const formatKind = options.outputFormat;
    if (formatKind === "json" && options.outputDirectory !== undefined) {
      logger.error("--output-directory cannot be used with --output-format json");
      exit(2);
    }
    if (formatKind !== "json" && options.outputFile !== undefined) {
      logger.error(`--output-file cannot be used with --output-format ${formatKind}`);
      exit(2);
    }

    const modules = await extractModules(parsedArguments.paths, workingDirectory);
    const totalSymbols = modules.reduce((sum, moduleDoc) => sum + moduleDoc.symbols.length, 0);
    const statsLabel = styler.dim(
      `(${String(modules.length)} module(s), ${String(totalSymbols)} symbol(s))`,
    );

    if (formatKind === "json") {
      const destination = options.outputFile ?? "api-reference.json";
      await ensureParentDirectory(destination);
      const payload = { schema_version: 1, generated_by: "ttunlov", modules };
      await LOGICAL_FILE_SYSTEM.writeText(destination, `${JSON.stringify(payload, null, 2)}\n`);
      logger.info(
        `${styler.bold(styler.green("✓"))} Wrote API reference ${statsLabel} to ${styler.cyan(destination)}`,
      );
      return;
    }

    const outputDirectory = options.outputDirectory ?? "api-reference";
    await ensureDirectory(outputDirectory);

    if (formatKind === "markdown") {
      const markdownRoutes = defineRouter(
        defineConstantFile("/index.md", { content: renderIndexMarkdown(modules) }),
        ...modules.map((moduleDoc) =>
          defineConstantFile(`/${moduleOutputRelativePath(moduleDoc.path, "md")}`, {
            content: renderModuleMarkdown(moduleDoc),
          }),
        ),
      );
      await prerenderRoutesToFileSystem(markdownRoutes, {
        fileSystem: LOGICAL_FILE_SYSTEM,
        outputDirectory,
        prerenderAll: true,
      });
      logger.info(
        `${styler.bold(styler.green("✓"))} Wrote Markdown API reference ${statsLabel} to ${styler.cyan(outputDirectory)}`,
      );
      return;
    }

    const searchIndexJSON = JSON.stringify(buildSearchIndexEntries(modules));
    const searchScriptBody = await readEmbeddedText("api-reference-search.js");
    const sections = groupModulesBySection(modules);

    const htmlRoutes = defineRouter(
      defineConstantFile("/assets/highlight.css", { content: buildHighlightStylesheetCSS() }),
      defineConstantFile("/assets/search.js", {
        content: `const TTUNLOV_SEARCH_INDEX = ${searchIndexJSON};\n${searchScriptBody}`,
      }),
      defineView("/", ApiReferenceIndex, { load: () => ({ sections }) }),
      ...modules.map((moduleDoc) => {
        const relativeHTMLPath = moduleOutputRelativePath(moduleDoc.path, "html");
        const rootPrefix = rootRelativePrefix(relativeHTMLPath);
        return defineView(`/${relativeHTMLPath}`, ApiReferenceModule, {
          load: () => ({ moduleDoc, sections, rootPrefix }),
        });
      }),
    );

    await prerenderRoutesToFileSystem(htmlRoutes, {
      fileSystem: LOGICAL_FILE_SYSTEM,
      outputDirectory,
      prerenderAll: true,
    });
    logger.info(
      `${styler.bold(styler.green("✓"))} Wrote HTML API reference ${statsLabel} to ${styler.cyan(outputDirectory)}`,
    );
  },
});
