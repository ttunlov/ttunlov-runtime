import { mountApp } from "ttunlov:webapp/client";
import { defineView } from "ttunlov:webapp/svelte";

import App from "./App.svelte";

await mountApp({
  target: document.querySelector("#app"),
  routes: [defineView("/", App)],
});
