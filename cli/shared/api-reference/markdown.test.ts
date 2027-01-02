import type { ModuleSymbols } from "ttunlov:toolchain/symbols";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { MEMBER_KINDS, RELEASE_STAGES, SYMBOL_KINDS } from "ttunlov:toolchain/symbols";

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
    expect(indexMarkdown).toContain("## Modules");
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

  test("renders TSDoc module metadata, inline links, remarks, type parameters, and member metadata", () => {
    const moduleDoc: ModuleSymbols = {
      path: "ttunlov:crypto/key-derivation",
      sourceFile: "stdlib/crypto/key-derivation.ts",
      supports: ["native", "linux"],
      summary: "Derives keys via {@link deriveHKDF}.",
      remarks: "All routines run in native Rust.",
      deprecated: "Use {@link deriveHKDF} from the new module.",
      releaseStage: RELEASE_STAGES.beta,
      since: "0.2.0",
      examples: ["await deriveHKDF('secret')"],
      see: ["{@link HKDFOptions}"],
      symbols: [
        {
          name: "HKDFOptions",
          kind: SYMBOL_KINDS.interface,
          signature: "export interface HKDFOptions",
          source: { file: "stdlib/crypto/key-derivation.ts", line: 10, column: 1 },
          docs: {
            summary: "Parameters for {@link deriveHKDF}.",
            remarks: "Reusable across calls.",
            defaultValue: "`{ hash: 'SHA-256' }`",
            releaseStage: RELEASE_STAGES.experimental,
            since: "0.2.0",
          },
          members: [
            {
              kind: MEMBER_KINDS.prop,
              name: "isOpen",
              signature: "isOpen?: boolean",
              isBindable: true,
              docs: { summary: "Controls open state." },
            },
            {
              kind: MEMBER_KINDS.property,
              name: "hash",
              signature: "hash?: string",
              deprecated: "Use digest instead",
              docs: {
                summary: "Digest algorithm.",
                defaultValue: "`'SHA-256'`",
                returns: "Hash name.",
                throws: ["RangeError when unsupported"],
              },
            },
          ],
        },
        {
          name: "deriveHKDF",
          kind: SYMBOL_KINDS.function,
          isAsync: true,
          signature:
            "export async function deriveHKDF<Output>(options: HKDFOptions): Promise<Output>",
          source: { file: "stdlib/crypto/key-derivation.ts", line: 30, column: 1 },
          docs: {
            summary: "Derives key material using {@link HKDFOptions}.",
            typeParams: [{ name: "Output", description: "Output buffer type." }],
          },
        },
      ],
    };

    const markdown = renderModuleMarkdown(moduleDoc);
    expect(markdown).toContain("**Stage:** `beta`");
    expect(markdown).toContain("**Since:** `0.2.0`");
    expect(markdown).toContain(
      "> **Deprecated**: Use [`deriveHKDF`](#derivehkdf) from the new module.",
    );
    expect(markdown).toContain("## Remarks");
    expect(markdown).toContain("All routines run in native Rust.");
    expect(markdown).toContain("## Example");
    expect(markdown).toContain("## See Also");
    expect(markdown).toContain("- [`HKDFOptions`](#hkdfoptions)");
    expect(markdown).toContain("Parameters for [`deriveHKDF`](#derivehkdf).");
    expect(markdown).toContain("#### Remarks");
    expect(markdown).toContain("#### Default");
    expect(markdown).toContain("#### Type Parameters");
    expect(markdown).toContain("| `Output` | Output buffer type. |");
    expect(markdown).toContain("##### Props");
    expect(markdown).toContain("_bindable_");
    expect(markdown).toContain("_Deprecated: Use digest instead_");
    expect(markdown).toContain("Default: `'SHA-256'`");
    expect(markdown).toContain("Returns: Hash name.");
    expect(markdown).toContain("Throws: RangeError when unsupported");
  });
});
