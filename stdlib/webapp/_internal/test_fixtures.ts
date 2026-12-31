/**
 * Shared test fixture builders for `stdlib/webapp/*.test.ts`.
 *
 * @module
 * @internal
 */

import type { BrowserBundleResult } from "ttunlov:toolchain/bundling";
import { encodeText } from "ttunlov:encoding/utf8";

export interface TestBundleOptions {
  readonly bodyText?: string;
  readonly cssBody?: string;
  readonly cssHash?: string;
  readonly includeSharedChunk?: boolean;
  readonly jsHash?: string;
}

export function createTestBrowserBundle(options: TestBundleOptions = {}): BrowserBundleResult {
  const {
    bodyText = "app",
    cssBody,
    cssHash = "87654321",
    includeSharedChunk = true,
    jsHash = "12345678",
  } = options;

  const assets = [
    {
      bytes: encodeText(`console.log("${bodyText}");`),
      contentType: "text/javascript; charset=utf-8",
      filePath: `chunks/app-${jsHash}.js`,
      isEntry: true,
      isSourceMap: false,
    },
    ...(includeSharedChunk
      ? [
          {
            bytes: encodeText('export const shared = "ok";'),
            contentType: "text/javascript; charset=utf-8",
            filePath: "chunks/shared-abcdef01.js",
            isEntry: false,
            isSourceMap: false,
          },
        ]
      : []),
    {
      bytes: encodeText(cssBody ?? `body { content: "${cssHash}"; }`),
      contentType: "text/css; charset=utf-8",
      filePath: `assets/app-${cssHash}.css`,
      isEntry: false,
      isSourceMap: false,
    },
  ];

  return {
    assets,
    entries: {
      app: {
        preloadPaths: includeSharedChunk ? ["/chunks/shared-abcdef01.js"] : [],
        scriptPath: `/chunks/app-${jsHash}.js`,
        stylePaths: [`/assets/app-${cssHash}.css`],
      },
    },
    inputFiles: ["src/client.ts"],
  };
}
