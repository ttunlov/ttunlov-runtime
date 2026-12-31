import type { ModuleSymbols, SymbolKind } from "ttunlov:toolchain/symbols";

import {
  compareAlphabetically,
  moduleOutputRelativePath,
  SYMBOL_KIND_DISPLAY_ORDER,
  symbolAnchors,
  symbolKindSingularLabel,
} from "./grouping.ts";

export interface SearchIndexEntry {
  readonly href: string;
  readonly kind: string;
  readonly module: string;
  readonly name: string;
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
