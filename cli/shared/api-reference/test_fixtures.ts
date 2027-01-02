/**
 * Shared test fixture builders for `cli/shared/api-reference/*.test.ts`.
 *
 * @module
 */
import type { ExtractedSymbol } from "ttunlov:toolchain/symbols";

export function createSymbol(
  overrides: Readonly<Partial<ExtractedSymbol> & Pick<ExtractedSymbol, "name" | "kind">>,
): ExtractedSymbol {
  return {
    signature: `export ${overrides.name}`,
    source: { file: "src/example.ts", line: 1, column: 1 },
    docs: {},
    ...overrides,
  };
}
