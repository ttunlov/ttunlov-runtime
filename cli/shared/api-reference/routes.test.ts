import type { ModuleSymbols } from "ttunlov:toolchain/symbols";
import { createWritableMemoryFileSystem } from "ttunlov:io/memory";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { SYMBOL_KINDS } from "ttunlov:toolchain/symbols";
import { exportMPAWebApp } from "ttunlov:webapp/mpa";
import { createWebApp } from "ttunlov:webapp/server";

import {
  buildHTMLApiReferenceEntries,
  buildHTMLApiReferenceRoutes,
  buildMarkdownApiReferenceRoutes,
} from "./routes.ts";
import { getNavigation, runWithApiReferenceDataset } from "./rpc-target.ts";

describe("api-reference/routes and rpc-target", () => {
  test("getNavigation throws outside runWithApiReferenceDataset", () => {
    assertThrows(() => getNavigation(), Error);
  });

  test("builds Markdown and HTML MPA routes that render index, module pages, assets, and static RPC payloads", async () => {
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

    // HTML MPA export with captured static RPC payloads
    const memoryFS = createWritableMemoryFileSystem();
    const report = await runWithApiReferenceDataset(modules, () =>
      exportMPAWebApp({
        entries: buildHTMLApiReferenceEntries(modules),
        entry: new URL("./client.ts", import.meta.url),
        fileSystem: memoryFS,
        outputDirectory: "dist",
        routes: buildHTMLApiReferenceRoutes(),
      }),
    );

    const emittedPaths = report.files.map((entry) => entry.filePath);
    expect(emittedPaths).toContain("index.html");
    expect(emittedPaths).toContain("ttunlov/demo/math.html");
    expect(emittedPaths).toContain("assets/highlight.css");
    expect(emittedPaths.some((filePath) => filePath.startsWith("__ttunlov_rpc/"))).toBe(true);

    const indexText = await memoryFS.readText("dist/index.html");
    expect(indexText).toContain("API Reference");
    expect(indexText).toContain("ttunlov:demo/math");
    expect(indexText).toContain('id="__ttunlov_rpc__"');

    const moduleText = await memoryFS.readText("dist/ttunlov/demo/math.html");
    expect(moduleText).toContain("ttunlov:demo/math");
    expect(moduleText).toContain("Adds two numbers.");
    expect(moduleText).toContain('id="__ttunlov_rpc__"');

    const highlightCSS = await memoryFS.readText("dist/assets/highlight.css");
    expect(highlightCSS).toContain(".hl-");
  });
});
