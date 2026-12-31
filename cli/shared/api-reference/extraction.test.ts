import type { ExtractedSymbol, ModuleSymbols } from "ttunlov:toolchain/symbols";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { MEMBER_KINDS, SYMBOL_KINDS } from "ttunlov:toolchain/symbols";

import type { ExtractedModuleEntry } from "./extraction.ts";
import {
  filterPublicModules,
  isSkippedSourceFilePath,
  resolveModuleReExports,
} from "./extraction.ts";

function createSymbol(
  overrides: Partial<ExtractedSymbol> & Pick<ExtractedSymbol, "name" | "kind">,
): ExtractedSymbol {
  return {
    signature: `export ${overrides.name}`,
    source: { file: "src/example.ts", line: 1, column: 1 },
    docs: {},
    ...overrides,
  };
}

describe("api-reference/extraction", () => {
  test("skips test and spec files while keeping regular source files", () => {
    expect(isSkippedSourceFilePath("stdlib/rpc/http.test.ts")).toBe(true);
    expect(isSkippedSourceFilePath("src\\math.spec.tsx")).toBe(true);
    expect(isSkippedSourceFilePath("stdlib/rpc/http.ts")).toBe(false);
    expect(isSkippedSourceFilePath("cli/components/ApiReferenceIndex.svelte")).toBe(false);
  });

  test("resolves named, aliased, wildcard, and virtual stdlib re-exports", () => {
    const entries: readonly ExtractedModuleEntry[] = [
      {
        sourceFilePath: "stdlib/demo/_internal.ts",
        moduleDoc: {
          path: "ttunlov:demo/_internal",
          isInternal: true,
          symbols: [
            createSymbol({
              name: "helper",
              kind: SYMBOL_KINDS.function,
              signature: "export function helper(): void",
              docs: { isInternal: true },
            }),
            createSymbol({
              name: "secret",
              kind: SYMBOL_KINDS.variable,
              docs: { isInternal: true },
            }),
          ],
        },
      },
      {
        sourceFilePath: "stdlib/demo/public.ts",
        moduleDoc: {
          path: "ttunlov:demo/public",
          symbols: [
            createSymbol({
              name: "renamedHelper",
              kind: SYMBOL_KINDS.reExport,
              signature: 'export { helper as renamedHelper } from "ttunlov:demo/_internal"',
            }),
            createSymbol({
              name: "*",
              kind: SYMBOL_KINDS.reExport,
              signature: 'export * from "./extra"',
            }),
          ],
        },
      },
      {
        sourceFilePath: "stdlib/demo/extra.ts",
        moduleDoc: {
          path: "ttunlov:demo/extra",
          symbols: [
            createSymbol({ name: "EXTRA_VALUE", kind: SYMBOL_KINDS.variable }),
            createSymbol({
              name: "hiddenExtra",
              kind: SYMBOL_KINDS.function,
              docs: { isInternal: true },
            }),
          ],
        },
      },
    ];

    const resolved = resolveModuleReExports(entries);
    const publicModule = resolved.find((entry) => entry.path === "ttunlov:demo/public");
    expect(publicModule?.symbols.map((symbol) => symbol.name)).toEqual([
      "EXTRA_VALUE",
      "renamedHelper",
    ]);
    expect(publicModule?.symbols.find((s) => s.name === "renamedHelper")?.docs.isInternal).toBe(
      false,
    );
  });

  test("filters internal modules, symbols, and members", () => {
    const modules: readonly ModuleSymbols[] = [
      {
        path: "src/internal.ts",
        isInternal: true,
        symbols: [createSymbol({ name: "a", kind: SYMBOL_KINDS.function })],
      },
      {
        path: "src/only-internal-symbols.ts",
        symbols: [
          createSymbol({ name: "hidden", kind: SYMBOL_KINDS.function, docs: { isInternal: true } }),
        ],
      },
      {
        path: "src/public.ts",
        symbols: [
          createSymbol({
            name: "Service",
            kind: SYMBOL_KINDS.interface,
            members: [
              { kind: MEMBER_KINDS.method, name: "run", signature: "run(): void", docs: {} },
              {
                kind: MEMBER_KINDS.method,
                name: "_internal",
                signature: "_internal(): void",
                docs: { isInternal: true },
              },
            ],
          }),
          createSymbol({
            name: "internalFn",
            kind: SYMBOL_KINDS.function,
            docs: { isInternal: true },
          }),
        ],
      },
    ];

    const filtered = filterPublicModules(modules);
    expect(filtered.map((entry) => entry.path)).toEqual(["src/public.ts"]);
    expect(filtered[0]?.symbols.map((symbol) => symbol.name)).toEqual(["Service"]);
    expect(filtered[0]?.symbols[0]?.members?.map((member) => member.name)).toEqual(["run"]);
  });
});
