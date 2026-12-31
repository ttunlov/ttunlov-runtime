import * as EMBEDDED_FILE_SYSTEM from "ttunlov:io/embedded";
import { defineRouter } from "ttunlov:webapp/router";
import { defineLayout, defineView } from "ttunlov:webapp/svelte";
import { defineStaticDirectory } from "ttunlov:webapp/vfs";

import Layout from "./components/Layout.svelte";

export default defineRouter(
  defineStaticDirectory("/static", { fileSystem: EMBEDDED_FILE_SYSTEM }),
  defineLayout(
    Layout,
    defineView("/", () => import("./views/HomeView.svelte")),
    defineView("/posts/:slug", () => import("./views/PostView.svelte")),
  ),
);
