import { hydrateApp } from "ttunlov:webapp/client";

import ROUTER from "./router.ts";

await hydrateApp({
  target: document.querySelector("#app"),
  routes: ROUTER,
});
