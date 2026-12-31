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

function resolveStdlibVirtualSpecifier(specifier: string): string | undefined {
  if (specifier.startsWith("ttunlov:")) {
    return `stdlib/${specifier.slice("ttunlov:".length)}.ts`;
  }
  return undefined;
}

export function resolveModuleReExports(entries: readonly ExtractedModuleEntry[]): ModuleSymbols[] {
  return [
    ...resolveReExports(
      entries.map((entry) => ({
        moduleSymbols: entry.moduleDoc,
        sourceFilePath: entry.sourceFilePath,
      })),
      { resolveSpecifier: resolveStdlibVirtualSpecifier },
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
