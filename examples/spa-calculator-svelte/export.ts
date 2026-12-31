import { exportSPAWebApp } from "ttunlov:webapp/spa";

const report = await exportSPAWebApp({
  entry: new URL("./src/client.ts", import.meta.url),
  outputDirectory: "dist",
  title: "Calculator",
});

console.log(`Exported ${report.files.length} files to dist`);
