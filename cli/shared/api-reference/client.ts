import { hydrateApp } from "ttunlov:webapp/client";

import API_REFERENCE_ROUTER from "./router.ts";

interface BrowserDocumentLike {
  querySelector(selector: string): Element | null;
}

const browserDocument = (globalThis as { readonly document?: BrowserDocumentLike }).document;
const target = browserDocument?.querySelector("#app") ?? null;
if (target !== null) {
  const basePath = new URL("./", import.meta.url).pathname;
  await hydrateApp({
    basePath,
    routes: API_REFERENCE_ROUTER,
    target,
  });
}
