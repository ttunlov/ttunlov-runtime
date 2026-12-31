import { serveMPAWebApp } from "ttunlov:webapp/mpa";

import ROUTER from "./src/router.ts";

const SERVER = await serveMPAWebApp({
  entry: new URL("./src/client.ts", import.meta.url),
  hostname: "127.0.0.1",
  port: 3000,
  routes: ROUTER,
});

console.log(`Hybrid MPA blog listening on http://${SERVER.hostname}:${SERVER.port}`);
