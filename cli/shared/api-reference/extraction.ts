import type { ExtractedSymbol, ModuleSymbols } from "ttunlov:toolchain/symbols";
import * as LOGICAL_FILE_SYSTEM from "ttunlov:io/filesystem";
import { dirname, join, normalize, relative } from "ttunlov:platform/path";
import { extract, isSymbolLanguage } from "ttunlov:toolchain/symbols";

import { discoverFilesByLanguage } from "../files.ts";
import { SYMBOL_KIND_DISPLAY_ORDER } from "./grouping.ts";

const NAMED_REEXPORT_PATTERN =
  /^export\s+(?:type\s+)?\{\s*([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*\}\s+from\s+"([^"]+)"$/u;
const WILDCARD_REEXPORT_PATTERN = /^export\s+\*\s+from\s+"([^"]+)"$/u;
const SOURCE_EXTENSION_PATTERN = /\.(?:ts|tsx|mts|js|jsx|mjs)$/u;

export interface ExtractedModuleEntry {
  readonly moduleDoc: ModuleSymbols;
  readonly sourceFilePath: string;
}

export function isSkippedSourceFilePath(filePath: string): boolean {
  const normalized = filePath.replaceAll("\\", "/");
  return /\.(?:test|spec)\.(?:ts|tsx|mts|js|jsx|mjs)$/u.test(normalized);
}

function normalizeRelativeModulePath(importerPath: string, specifier: string): string | null {
  const normalized = normalize(join(dirname(importerPath), specifier)).replaceAll("\\", "/");
  return normalized === ".." || normalized.startsWith("../") ? null : normalized;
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

function expandTargetSymbols(
  lookup: ReadonlyMap<string, ExtractedModuleEntry>,
  targetEntry: ExtractedModuleEntry,
  candidates: readonly ExtractedSymbol[],
  exportedName: string | undefined,
  isReExportInternal: boolean,
  visited: Set<string>,
): ExtractedSymbol[] {
  const expanded: ExtractedSymbol[] = [];
  for (const candidate of candidates) {
    if (candidate.kind === "re-export") {
      const chainedSymbols = resolveNamedReExport(
        lookup,
        targetEntry.sourceFilePath,
        candidate,
        visited,
      );
      for (const chained of chainedSymbols) {
        expanded.push(
          exportedName === undefined
            ? chained
            : cloneResolvedSymbol(chained, exportedName, isReExportInternal),
        );
      }
    } else {
      expanded.push(
        cloneResolvedSymbol(candidate, exportedName ?? candidate.name, isReExportInternal),
      );
    }
  }
  return expanded;
}

function resolveNamedReExport(
  lookup: ReadonlyMap<string, ExtractedModuleEntry>,
  importerSourcePath: string,
  reExportSymbol: ExtractedSymbol,
  visited: Set<string>,
): readonly ExtractedSymbol[] {
  const signature = reExportSymbol.signature.trim();
  const isReExportInternal = reExportSymbol.docs.isInternal === true;

  const namedMatch = NAMED_REEXPORT_PATTERN.exec(signature);
  if (namedMatch !== null) {
    const localName = namedMatch[1] ?? "";
    const exportedName = namedMatch[2] ?? localName;
    const targetEntry = findTargetModule(lookup, importerSourcePath, namedMatch[3] ?? "");
    if (targetEntry === undefined) {
      return [reExportSymbol];
    }
    const visitKey = `${targetEntry.sourceFilePath}#${localName}`;
    const matches = targetEntry.moduleDoc.symbols.filter((symbol) => symbol.name === localName);
    if (visited.has(visitKey) || matches.length === 0) {
      return [reExportSymbol];
    }
    visited.add(visitKey);
    const resolved = expandTargetSymbols(
      lookup,
      targetEntry,
      matches,
      exportedName,
      isReExportInternal,
      visited,
    );
    visited.delete(visitKey);
    return resolved;
  }

  const wildcardMatch = WILDCARD_REEXPORT_PATTERN.exec(signature);
  if (wildcardMatch !== null) {
    const targetEntry = findTargetModule(lookup, importerSourcePath, wildcardMatch[1] ?? "");
    if (targetEntry === undefined) {
      return [reExportSymbol];
    }
    const visitKey = `${targetEntry.sourceFilePath}#*`;
    if (visited.has(visitKey)) {
      return [];
    }
    visited.add(visitKey);
    const publicTargets = targetEntry.moduleDoc.symbols.filter(
      (symbol) => symbol.docs.isInternal !== true,
    );
    const expanded = expandTargetSymbols(
      lookup,
      targetEntry,
      publicTargets,
      undefined,
      isReExportInternal,
      visited,
    );
    visited.delete(visitKey);
    return expanded;
  }

  return [reExportSymbol];
}

export function resolveModuleReExports(entries: readonly ExtractedModuleEntry[]): ModuleSymbols[] {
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
      const kindDelta =
        SYMBOL_KIND_DISPLAY_ORDER.indexOf(left.kind) -
        SYMBOL_KIND_DISPLAY_ORDER.indexOf(right.kind);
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

export function filterPublicModules(modules: readonly ModuleSymbols[]): ModuleSymbols[] {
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

export async function extractApiReferenceModules(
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
