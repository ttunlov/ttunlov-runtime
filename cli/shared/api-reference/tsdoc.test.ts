import type { ModuleSymbols } from "ttunlov:toolchain/symbols";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { SYMBOL_KINDS } from "ttunlov:toolchain/symbols";

import { createSymbol } from "./test_fixtures.ts";
import { createTSDocLinkContext, createTSDocLinkIndex, resolveTSDocInlineTags } from "./tsdoc.ts";

describe("api-reference/tsdoc", () => {
  const modules: readonly ModuleSymbols[] = [
    {
      path: "ttunlov:crypto/key-derivation",
      symbols: [
        createSymbol({ name: "HKDFOptions", kind: SYMBOL_KINDS.interface }),
        createSymbol({ name: "deriveHKDF", kind: SYMBOL_KINDS.function }),
        createSymbol({ name: "SharedName", kind: SYMBOL_KINDS.typeAlias }),
      ],
    },
    {
      path: "ttunlov:crypto/digest",
      symbols: [
        createSymbol({ name: "DigestAlgorithm", kind: SYMBOL_KINDS.typeAlias }),
        createSymbol({ name: "SharedName", kind: SYMBOL_KINDS.typeAlias }),
      ],
    },
  ];

  test("resolves same-module, cross-module, qualified, URL, and fallback inline links", () => {
    const htmlIndex = createTSDocLinkIndex(modules, "html");
    const context = createTSDocLinkContext(htmlIndex, "ttunlov:crypto/key-derivation");

    expect(resolveTSDocInlineTags("Parameters for {@link deriveHKDF}.", context)).toBe(
      "Parameters for [`deriveHKDF`](#derivehkdf).",
    );
    expect(
      resolveTSDocInlineTags("Uses {@link DigestAlgorithm} and {@link HKDFOptions.hash}.", context),
    ).toBe(
      "Uses [`DigestAlgorithm`](../../ttunlov/crypto/digest.html#digestalgorithm) and [`HKDFOptions.hash`](#hkdfoptions).",
    );
    expect(
      resolveTSDocInlineTags(
        "See {@link ttunlov:crypto/digest#SharedName | digest SharedName} and {@link https://example.test | RFC}.",
        context,
      ),
    ).toBe(
      "See [digest SharedName](../../ttunlov/crypto/digest.html#sharedname) and [RFC](https://example.test).",
    );
    expect(
      resolveTSDocInlineTags(
        "Uses {@linkcode deriveHKDF | custom} and {@linkplain HKDFOptions} and {@link Missing}.",
        context,
      ),
    ).toBe("Uses [`custom`](#derivehkdf) and [HKDFOptions](#hkdfoptions) and `Missing`.");
  });

  test("preserves inline code spans and fenced code blocks verbatim", () => {
    const mdIndex = createTSDocLinkIndex(modules, "md");
    const context = createTSDocLinkContext(mdIndex, "ttunlov:crypto/key-derivation");

    const input = [
      "Literal `{@link deriveHKDF}` stays raw, while {@link DigestAlgorithm} resolves.",
      "```ts",
      "// {@link deriveHKDF} inside code fence",
      "```",
    ].join("\n");

    expect(resolveTSDocInlineTags(input, context)).toBe(
      [
        "Literal `{@link deriveHKDF}` stays raw, while [`DigestAlgorithm`](../../ttunlov/crypto/digest.md#digestalgorithm) resolves.",
        "```ts",
        "// {@link deriveHKDF} inside code fence",
        "```",
      ].join("\n"),
    );
  });
});
