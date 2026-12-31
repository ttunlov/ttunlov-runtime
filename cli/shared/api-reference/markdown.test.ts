import type { ModuleSymbols } from "ttunlov:toolchain/symbols";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { MEMBER_KINDS, SYMBOL_KINDS } from "ttunlov:toolchain/symbols";

import { renderIndexMarkdown, renderModuleMarkdown } from "./markdown.ts";

describe("api-reference/markdown", () => {
  test("renders index and module markdown including metadata and empty states", () => {
    expect(renderIndexMarkdown([])).toContain("No exported symbols were found.");

    const emptyModuleMarkdown = renderModuleMarkdown({
      path: "src/empty.ts",
      symbols: [],
      supports: ["linux"],
      summary: "`src/empty.ts`: Empty module.",
    });
    expect(emptyModuleMarkdown).toContain("**Supports:** `linux`");
    expect(emptyModuleMarkdown).toContain("Empty module.");
    expect(emptyModuleMarkdown).toContain("_No exported symbols._");

    const documentedModule: ModuleSymbols = {
      path: "ttunlov:demo",
      supports: ["linux"],
      summary: "`ttunlov:demo`: Demo module.\n\nSecond paragraph.",
      symbols: [
        {
          name: "greet",
          kind: SYMBOL_KINDS.function,
          isAsync: true,
          isDefaultExport: true,
          deprecated: "Use greetUser instead",
          signature: "export async function greet(name?: string): Promise<string>",
          source: { file: "src/demo.ts", line: 10, column: 1 },
          parameters: [
            {
              name: "name",
              isOptional: true,
              isRest: false,
              typeAnnotation: "string | undefined",
              description: "Target | caller\nname",
            },
          ],
          docs: {
            summary: "Greets a caller.",
            returns: "Greeting message.",
            throws: ["Error when empty"],
            examples: ["await greet('Ada')", "```ts\nawait greet('Grace')\n```"],
            see: ["`greetUser`"],
            supports: ["linux", "macos"],
          },
          members: [
            {
              kind: MEMBER_KINDS.method,
              name: "format",
              signature: "format(): string",
              docs: { summary: "Formats text" },
            },
          ],
        },
      ],
    };

    const indexMarkdown = renderIndexMarkdown([documentedModule]);
    expect(indexMarkdown).toContain("## ttunlov Standard Library");
    expect(indexMarkdown).toContain("[`ttunlov:demo`](./ttunlov/demo.md) (linux) — Demo module.");

    const moduleMarkdown = renderModuleMarkdown(documentedModule);
    expect(moduleMarkdown).toContain("## Table of Contents");
    expect(moduleMarkdown).toContain("## Functions");
    expect(moduleMarkdown).toContain("`function` `default` `async` `linux` `macos`");
    expect(moduleMarkdown).toContain("> **Deprecated**: Use greetUser instead");
    expect(moduleMarkdown).toContain("#### Parameters");
    expect(moduleMarkdown).toContain("`name?` | `string \\| undefined` | Target \\| caller name");
    expect(moduleMarkdown).toContain("#### Returns");
    expect(moduleMarkdown).toContain("#### Throws");
    expect(moduleMarkdown).toContain("#### Members");
    expect(moduleMarkdown).toContain("##### Methods");
    expect(moduleMarkdown).toContain("#### Example");
    expect(moduleMarkdown).toContain("#### See Also");
  });
});
