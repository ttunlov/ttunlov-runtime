import { exportSSGWebApp } from "ttunlov:webapp/ssg";

import { listPosts } from "./src/posts.ts";
import ROUTER from "./src/router.ts";

const report = await exportSSGWebApp({
  entries: {
    "/posts/:slug": () => listPosts().map((post) => ({ slug: post.slug })),
  },
  outputDirectory: "dist",
  routes: ROUTER,
});

console.log(`Exported ${report.files.length} files to dist`);
