import type { ModuleSymbols } from "ttunlov:toolchain/symbols";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { SYMBOL_KINDS } from "ttunlov:toolchain/symbols";
import { createWebApp } from "ttunlov:webapp/server";

import { getApiReferenceContext } from "./context.ts";
import { buildHTMLApiReferenceRoutes, buildMarkdownApiReferenceRoutes } from "./routes.ts";

describe("api-reference/routes and context", () => {
  test("getApiReferenceContext throws outside a Svelte component context", () => {
    assertThrows(() => getApiReferenceContext(), Error);
  });

  test("builds Markdown and HTML routes that render index, module pages, and assets via Svelte context", async () => {
    const modules: readonly ModuleSymbols[] = [
      {
        path: "ttunlov:demo/math",
        summary: "`ttunlov:demo/math`: Math helpers.",
        symbols: [
          {
            name: "add",
            kind: SYMBOL_KINDS.function,
            signature: "export function add(left: number, right: number): number",
            source: { file: "stdlib/demo/math.ts", line: 3, column: 1 },
            docs: { summary: "Adds two numbers." },
          },
        ],
      },
    ];

    // Markdown routes
    const markdownApp = createWebApp({ router: buildMarkdownApiReferenceRoutes(modules) });
    const indexMd = await markdownApp.fetch("https://docs.example.test/index.md");
    expect(indexMd.status).toBe(200);
    expect(await indexMd.text()).toContain("ttunlov:demo/math");

    const moduleMd = await markdownApp.fetch("https://docs.example.test/ttunlov/demo/math.md");
    expect(moduleMd.status).toBe(200);
    expect(await moduleMd.text()).toContain("### `add`");

    // HTML routes (passing inline search script to stay independent of embedded bundle in unit tests)
    const htmlRoutes = await buildHTMLApiReferenceRoutes(modules, "// search script");
    const htmlApp = createWebApp({ router: htmlRoutes });

    const indexHTML = await htmlApp.fetch("https://docs.example.test/");
    expect(indexHTML.status).toBe(200);
    const indexText = await indexHTML.text();
    expect(indexText).toContain("API Reference");
    expect(indexText).toContain("ttunlov:demo/math");

    const moduleHTML = await htmlApp.fetch("https://docs.example.test/ttunlov/demo/math.html");
    expect(moduleHTML.status).toBe(200);
    const moduleText = await moduleHTML.text();
    expect(moduleText).toContain("ttunlov:demo/math");
    expect(moduleText).toContain("Adds two numbers.");

    const searchJS = await htmlApp.fetch("https://docs.example.test/assets/search.js");
    expect(searchJS.status).toBe(200);
    const searchText = await searchJS.text();
    expect(searchText).toContain("TTUNLOV_SEARCH_INDEX");
    expect(searchText).toContain("// search script");

    const highlightCSS = await htmlApp.fetch("https://docs.example.test/assets/highlight.css");
    expect(highlightCSS.status).toBe(200);
    expect(await highlightCSS.text()).toContain(".hl-");
  });
});
