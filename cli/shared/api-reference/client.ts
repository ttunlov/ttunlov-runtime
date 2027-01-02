import { hydrateApp } from "ttunlov:webapp/client";

import API_REFERENCE_ROUTER from "./router.ts";

declare const document:
  | {
      querySelector(selector: string): Element | null;
    }
  | undefined;

const target = typeof document === "undefined" ? null : document.querySelector("#app");
if (target !== null) {
  const basePath = new URL("./", import.meta.url).pathname;
  await hydrateApp({
    basePath,
    routes: API_REFERENCE_ROUTER,
    target,
  });
}
