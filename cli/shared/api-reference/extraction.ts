import type { ExtractedSymbol, ModuleSymbols } from "ttunlov:toolchain/symbols";
import * as LOGICAL_FILE_SYSTEM from "ttunlov:io/filesystem";
import { relative } from "ttunlov:platform/path";
import { extract, isSymbolLanguage, resolveReExports } from "ttunlov:toolchain/symbols";

import { discoverFilesByLanguage } from "../files.ts";

export interface ExtractedModuleEntry {
  readonly moduleDoc: ModuleSymbols;
  readonly sourceFilePath: string;
}

export function isSkippedSourceFilePath(filePath: string): boolean {
  const normalized = filePath.replaceAll("\\", "/");
  return /\.(?:test|spec)\.(?:ts|tsx|mts|js|jsx|mjs)$/u.test(normalized);
}

export function resolveModuleReExports(entries: readonly ExtractedModuleEntry[]): ModuleSymbols[] {
  return [
    ...resolveReExports(
      entries.map((entry) => ({
        moduleSymbols: entry.moduleDoc,
        sourceFilePath: entry.sourceFilePath,
      })),
    ),
  ];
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

function mergeDuplicateModules(modules: readonly ModuleSymbols[]): ModuleSymbols[] {
  const byPath = new Map<string, ModuleSymbols>();
  for (const moduleDoc of modules) {
    const existing = byPath.get(moduleDoc.path);
    if (existing === undefined) {
      byPath.set(moduleDoc.path, moduleDoc);
      continue;
    }
    const existingKeys = new Set(existing.symbols.map((symbol) => `${symbol.kind}:${symbol.name}`));
    const mergedSymbols = [...existing.symbols];
    for (const symbol of moduleDoc.symbols) {
      const key = `${symbol.kind}:${symbol.name}`;
      if (!existingKeys.has(key)) {
        existingKeys.add(key);
        mergedSymbols.push(symbol);
      }
    }
    const mergedCategory = existing.category ?? moduleDoc.category;
    const mergedSourceFile = existing.sourceFile ?? moduleDoc.sourceFile;
    const mergedSummary = existing.summary ?? moduleDoc.summary;
    const mergedRemarks = existing.remarks ?? moduleDoc.remarks;
    const mergedDeprecated = existing.deprecated ?? moduleDoc.deprecated;
    const mergedReleaseStage = existing.releaseStage ?? moduleDoc.releaseStage;
    const mergedSince = existing.since ?? moduleDoc.since;
    const mergedExamples = existing.examples ?? moduleDoc.examples;
    const mergedSee = existing.see ?? moduleDoc.see;
    const mergedSupports = existing.supports ?? moduleDoc.supports;
    byPath.set(moduleDoc.path, {
      ...existing,
      ...(mergedCategory === undefined ? {} : { category: mergedCategory }),
      ...(mergedSourceFile === undefined ? {} : { sourceFile: mergedSourceFile }),
      ...(mergedSummary === undefined ? {} : { summary: mergedSummary }),
      ...(mergedRemarks === undefined ? {} : { remarks: mergedRemarks }),
      ...(mergedDeprecated === undefined ? {} : { deprecated: mergedDeprecated }),
      ...(mergedReleaseStage === undefined ? {} : { releaseStage: mergedReleaseStage }),
      ...(mergedSince === undefined ? {} : { since: mergedSince }),
      ...(mergedExamples === undefined ? {} : { examples: mergedExamples }),
      ...(mergedSee === undefined ? {} : { see: mergedSee }),
      ...(mergedSupports === undefined ? {} : { supports: mergedSupports }),
      symbols: mergedSymbols,
    });
  }
  return [...byPath.values()];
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
      const modules = extract(sourceText, language, {
        modulePath: relativePath,
        isDeclaration: filePath.endsWith(".d.ts"),
      });
      return modules.map((moduleDoc) => ({ moduleDoc, sourceFilePath: relativePath }));
    }),
  );
  const rawEntries: ExtractedModuleEntry[] = extractedBatches.flat();
  const resolvedModules = resolveModuleReExports(rawEntries);
  return mergeDuplicateModules(filterPublicModules(resolvedModules)).toSorted((left, right) =>
    left.path.localeCompare(right.path),
  );
}
