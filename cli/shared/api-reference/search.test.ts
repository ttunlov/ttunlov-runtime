import type { ExtractedSymbol, ModuleSymbols } from "ttunlov:toolchain/symbols";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { SYMBOL_KINDS } from "ttunlov:toolchain/symbols";

import { buildSearchIndexEntries } from "./search.ts";

function createSymbol(name: string, kind: ExtractedSymbol["kind"]): ExtractedSymbol {
  return {
    name,
    kind,
    signature: `export ${name}`,
    source: { file: "src/example.ts", line: 1, column: 1 },
    docs: {},
  };
}

describe("api-reference/search", () => {
  test("builds sorted search index entries with deduplicated anchors", () => {
    const modules: readonly ModuleSymbols[] = [
      {
        path: "src/b.ts",
        symbols: [
          createSymbol("beta", SYMBOL_KINDS.function),
          createSymbol("alpha", SYMBOL_KINDS.function),
        ],
      },
      {
        path: "ttunlov:core",
        symbols: [
          createSymbol("alpha", SYMBOL_KINDS.function),
          createSymbol("Widget", SYMBOL_KINDS.component),
          createSymbol("Widget", SYMBOL_KINDS.component),
        ],
      },
    ];

    expect(buildSearchIndexEntries(modules)).toEqual([
      {
        name: "Widget",
        kind: "component",
        module: "ttunlov:core",
        href: "ttunlov/core.html#widget",
      },
      {
        name: "Widget",
        kind: "component",
        module: "ttunlov:core",
        href: "ttunlov/core.html#widget-2",
      },
      { name: "alpha", kind: "function", module: "src/b.ts", href: "src/b.html#alpha" },
      { name: "alpha", kind: "function", module: "ttunlov:core", href: "ttunlov/core.html#alpha" },
      { name: "beta", kind: "function", module: "src/b.ts", href: "src/b.html#beta" },
    ]);
  });
});
