import { exportMPAWebApp } from "ttunlov:webapp/mpa";

import ROUTER from "./src/router.ts";
import { listPosts } from "./src/rpc/posts.ts";

const report = await exportMPAWebApp({
  entries: {
    "/posts/:slug": () => listPosts().map((post) => ({ slug: post.slug })),
  },
  entry: new URL("./src/client.ts", import.meta.url),
  outputDirectory: "dist",
  routes: ROUTER,
});

console.log(`Exported ${report.files.length} files to dist`);
