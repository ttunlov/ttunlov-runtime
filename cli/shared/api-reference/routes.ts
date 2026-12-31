import type { ModuleSymbols } from "ttunlov:toolchain/symbols";
import type { Router } from "ttunlov:webapp/router";
import type { PrerenderEntries } from "ttunlov:webapp/ssg";
import { defineRouter } from "ttunlov:webapp/router";
import { defineConstantFile } from "ttunlov:webapp/vfs";

import { moduleOutputRelativePath } from "./grouping.ts";
import { buildHighlightStylesheetCSS } from "./highlighting.ts";
import { renderIndexMarkdown, renderModuleMarkdown } from "./markdown.ts";
import API_REFERENCE_ROUTER from "./router.ts";
import { moduleOutputSlug } from "./rpc-target.ts";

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

export function buildHTMLApiReferenceRoutes(): Router {
  return defineRouter(
    defineConstantFile("/assets/highlight.css", {
      content: buildHighlightStylesheetCSS(),
    }),
    ...API_REFERENCE_ROUTER,
  );
}

export function buildHTMLApiReferenceEntries(
  modules: readonly ModuleSymbols[],
): Readonly<Record<string, PrerenderEntries>> {
  return {
    "/:modulePath(.+).html": () =>
      modules.map((moduleDoc) => ({
        modulePath: moduleOutputSlug(moduleDoc.path),
      })),
  };
}
