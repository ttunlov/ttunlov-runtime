import { defineRouter } from "ttunlov:webapp/router";
import { defineRPCEndpoint } from "ttunlov:webapp/rpc";
import { defineLayout, defineView } from "ttunlov:webapp/svelte";

import ApiReferenceLayout from "../../components/ApiReferenceLayout.svelte";

export default defineRouter(
  defineRPCEndpoint("/rpc", () => import("./rpc-target.ts")),
  defineLayout(
    ApiReferenceLayout,
    defineView("/", () => import("../../components/ApiReferenceIndex.svelte")),
    defineView("/:modulePath(.+).html", () => import("../../components/ApiReferenceModule.svelte")),
  ),
);
