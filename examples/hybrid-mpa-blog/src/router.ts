import { defineRouter } from "ttunlov:webapp/router";
import { defineRPCEndpoint } from "ttunlov:webapp/rpc";
import { defineLayout, defineView } from "ttunlov:webapp/svelte";

import Layout from "./components/Layout.svelte";

export default defineRouter(
  defineRPCEndpoint("/rpc", () => import("./rpc/posts.ts")),
  defineLayout(
    Layout,
    defineView("/", () => import("./views/HomeView.svelte")),
    defineView("/posts/:slug", () => import("./views/PostView.svelte")),
  ),
);
