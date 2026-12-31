import type { ModuleSymbols } from "ttunlov:toolchain/symbols";
import type { Router } from "ttunlov:webapp/router";
import type { ViewComponent } from "ttunlov:webapp/svelte";
import { readText as readEmbeddedText } from "ttunlov:io/embedded";
import { defineRouter } from "ttunlov:webapp/router";
import { withSSR } from "ttunlov:webapp/ssr";
import { defineLayout, defineView } from "ttunlov:webapp/svelte";
import { defineConstantFile } from "ttunlov:webapp/vfs";

import ApiReferenceIndex from "../../components/ApiReferenceIndex.svelte";
import ApiReferenceModule from "../../components/ApiReferenceModule.svelte";
import { setApiReferenceContext } from "./context.ts";
import { groupModulesBySection, moduleOutputRelativePath } from "./grouping.ts";
import { buildHighlightStylesheetCSS } from "./highlighting.ts";
import { renderIndexMarkdown, renderModuleMarkdown } from "./markdown.ts";
import { buildSearchIndexEntries } from "./search.ts";

export function buildMarkdownApiReferenceRoutes(modules: readonly ModuleSymbols[]): Router {
  return defineRouter(
    defineConstantFile("/index.md", { content: renderIndexMarkdown(modules) }),
    ...modules.map((moduleDoc) =>
      defineConstantFile(`/${moduleOutputRelativePath(moduleDoc.path, "md")}`, {
        content: renderModuleMarkdown(moduleDoc),
      }),
    ),
  );
}

export async function buildHTMLApiReferenceRoutes(
  modules: readonly ModuleSymbols[],
  searchScriptSource?: string,
): Promise<Router> {
  const searchIndexJSON = JSON.stringify(buildSearchIndexEntries(modules));
  const searchScriptBody =
    searchScriptSource ?? (await readEmbeddedText("api-reference-search.js"));
  const sections = groupModulesBySection(modules);
  const modulesByPathname = new Map<string, ModuleSymbols>(
    modules.map((moduleDoc) => [`/${moduleOutputRelativePath(moduleDoc.path, "html")}`, moduleDoc]),
  );

  const ApiReferenceContextLayout = ((
    renderer: unknown,
    props: { readonly children?: (childRenderer: unknown) => void },
  ): void => {
    setApiReferenceContext({ modulesByPathname, sections });
    props.children?.(renderer);
  }) as unknown as ViewComponent;

  return defineRouter(
    defineConstantFile("/assets/highlight.css", {
      content: buildHighlightStylesheetCSS(),
    }),
    defineConstantFile("/assets/search.js", {
      content: `const TTUNLOV_SEARCH_INDEX = ${searchIndexJSON};\n${searchScriptBody}`,
    }),
    withSSR(
      defineLayout(
        ApiReferenceContextLayout,
        defineView("/", ApiReferenceIndex),
        ...modules.map((moduleDoc) =>
          defineView(`/${moduleOutputRelativePath(moduleDoc.path, "html")}`, ApiReferenceModule),
        ),
      ),
    ),
  );
}
