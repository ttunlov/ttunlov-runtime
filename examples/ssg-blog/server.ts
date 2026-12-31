import { serveSSGWebApp } from "ttunlov:webapp/ssg";

import { listPosts } from "./src/posts.ts";
import ROUTER from "./src/router.ts";

const SERVER = await serveSSGWebApp({
  entries: {
    "/posts/:slug": () => listPosts().map((post) => ({ slug: post.slug })),
  },
  hostname: "127.0.0.1",
  port: 3000,
  prerenderAll: true,
  routes: ROUTER,
});

console.log(`SSG blog listening on http://${SERVER.hostname}:${SERVER.port}`);
