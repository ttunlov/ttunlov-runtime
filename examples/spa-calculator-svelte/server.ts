import { serveSPAWebApp } from "ttunlov:webapp/spa";

const SERVER = await serveSPAWebApp({
  entry: new URL("./src/client.ts", import.meta.url),
  hostname: "127.0.0.1",
  port: 3000,
  title: "Calculator",
});

console.log(`Calculator SPA listening on http://${SERVER.hostname}:${SERVER.port}`);
