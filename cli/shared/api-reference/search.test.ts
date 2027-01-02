import type { ModuleSymbols } from "ttunlov:toolchain/symbols";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { SYMBOL_KINDS } from "ttunlov:toolchain/symbols";

import { buildSearchIndexEntries } from "./search.ts";
import { createSymbol } from "./test_fixtures.ts";

describe("api-reference/search", () => {
  test("builds sorted search index entries with deduplicated anchors", () => {
    const modules: readonly ModuleSymbols[] = [
      {
        path: "src/b.ts",
        symbols: [
          createSymbol({ name: "beta", kind: SYMBOL_KINDS.function }),
          createSymbol({ name: "alpha", kind: SYMBOL_KINDS.function }),
        ],
      },
      {
        path: "ttunlov:core",
        symbols: [
          createSymbol({ name: "alpha", kind: SYMBOL_KINDS.function }),
          createSymbol({ name: "Widget", kind: SYMBOL_KINDS.component }),
          createSymbol({ name: "Widget", kind: SYMBOL_KINDS.component }),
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
