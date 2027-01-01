/**
 * `ttunlov:webapp/hot-reload`: Browser live-reload SSE channel and HTML script
 * injection middleware (`createLiveReloadMiddleware`, `defineLiveReloadChannel`,
 * `renderLiveReloadScript`, `withLiveReload`) driven by
 * `ttunlov:platform/hot-reload`.
 *
 * @module
 */

import type { Middleware } from "ttunlov:webapp/middleware";
import type { EndpointCallback, Route } from "ttunlov:webapp/router";
import { encodeText as encodeHTMLEntities } from "ttunlov:encoding/entities";
import { uuidv7 } from "ttunlov:identifiers/uuid";
import { onHotReload } from "ttunlov:platform/hot-reload";
import { runWithHotReloadScope } from "ttunlov:webapp/_internal/scopes";
import { createHTMLTransformMiddleware } from "ttunlov:webapp/_internal/shared";
import { defineStreamChannel } from "ttunlov:webapp/router";
import { getCSPNonce } from "ttunlov:webapp/security";

/**
 * Configuration options for `createLiveReloadMiddleware()`.
 *
 * @example
 * ```ts
 * import type { LiveReloadMiddlewareOptions } from "ttunlov:webapp/hot-reload";
 *
 * const options: LiveReloadMiddlewareOptions = {
 *   reloadPath: "/__ttunlov_reload",
 * };
 * console.log(options.reloadPath);
 * ```
 */
export interface LiveReloadMiddlewareOptions {
  /**
   * SSE endpoint pathname to connect `EventSource` to.
   *
   * @default `"/__ttunlov_reload"`
   */
  readonly reloadPath?: string;
}

/**
 * Configuration options for `renderLiveReloadScript()`.
 *
 * @example
 * ```ts
 * import type { LiveReloadScriptOptions } from "ttunlov:webapp/hot-reload";
 *
 * const options: LiveReloadScriptOptions = {
 *   nonce: "nonce-123",
 *   reloadPath: "/__ttunlov_reload",
 * };
 * console.log(options.reloadPath);
 * ```
 */
export interface LiveReloadScriptOptions {
  /** Optional Content-Security-Policy nonce stamped onto the `<script>` tag. */
  readonly nonce?: string;
  /**
   * SSE endpoint pathname to connect `EventSource` to.
   *
   * @default `"/__ttunlov_reload"`
   */
  readonly reloadPath?: string;
}

const DEFAULT_RELOAD_PATH = "/__ttunlov_reload";
const SERVER_INSTANCE_ID = uuidv7();

function injectScriptIntoHTML(html: string, scriptTag: string): string {
  if (/<\/body>/iu.test(html)) {
    return html.replace(/<\/body>/iu, `${scriptTag}</body>`);
  }
  if (/<\/head>/iu.test(html)) {
    return html.replace(/<\/head>/iu, `${scriptTag}</head>`);
  }
  return `${html}${scriptTag}`;
}

/**
 * Creates endpoint middleware that injects the live-reload
 * `<script type="module">` tag into HTML responses
 * (`Content-Type: text/html`), stamping any active CSP nonce from
 * `createCSPMiddleware()`.
 *
 * @param options Optional `reloadPath` (default `"/__ttunlov_reload"`).
 * @returns Composable endpoint middleware.
 *
 * @example
 * ```ts
 * import { createLiveReloadMiddleware, defineLiveReloadChannel } from "ttunlov:webapp/hot-reload";
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineRouter } from "ttunlov:webapp/router";
 * import { withSSR } from "ttunlov:webapp/ssr";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * const router = defineRouter(
 *   defineLiveReloadChannel("/__dev_reload"),
 *   useMiddleware(
 *     [createLiveReloadMiddleware({ reloadPath: "/__dev_reload" })],
 *     withSSR(defineView("/", () => import("./HomeView.svelte"))),
 *   ),
 * );
 * console.log(router.length);
 * ```
 */
export function createLiveReloadMiddleware(
  options: LiveReloadMiddlewareOptions = {},
): Middleware<EndpointCallback> {
  const reloadPath = options.reloadPath ?? DEFAULT_RELOAD_PATH;

  return createHTMLTransformMiddleware(
    (html) => {
      const activeNonce = getCSPNonce();
      const scriptTag = renderLiveReloadScript({
        ...(activeNonce === undefined ? {} : { nonce: activeNonce }),
        reloadPath,
      });
      return injectScriptIntoHTML(html, scriptTag);
    },
    { wrapExecution: runWithHotReloadScope },
  );
}

/**
 * Defines a Server-Sent Events (`text/event-stream`) route that notifies
 * connected browser tabs whenever the server reloads (via a fresh UUIDv7
 * `instanceID`) or whenever `ttunlov:platform/hot-reload`'s `onHotReload()`
 * emits a CSS or reload update.
 *
 * @param path SSE endpoint pathname (default `"/__ttunlov_reload"`).
 * @returns Compiled `Route` entry.
 *
 * @example
 * ```ts
 * import { defineLiveReloadChannel, withLiveReload } from "ttunlov:webapp/hot-reload";
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 *
 * const router = defineRouter(
 *   defineLiveReloadChannel(),
 *   useMiddleware(
 *     [withLiveReload],
 *     defineEndpoint("/", () => new Response("<h1>Hello</h1>", { headers: { "Content-Type": "text/html" } })),
 *   ),
 * );
 * console.log(router.length);
 * ```
 */
export function defineLiveReloadChannel(path: string = DEFAULT_RELOAD_PATH): Route {
  return defineStreamChannel(path, (_context, controls) => {
    controls.push({
      data: {
        generation: 0,
        instanceID: SERVER_INSTANCE_ID,
      },
      event: "connected",
    });

    const subscription = onHotReload((event) => {
      if (event.type === "css") {
        controls.push({
          data: { paths: event.paths, stylesheets: event.stylesheets },
          event: "css",
        });
      } else if (event.type === "error") {
        controls.push({
          data: { message: event.message },
          event: "error",
        });
      } else {
        controls.push({
          data: { instanceID: SERVER_INSTANCE_ID, paths: event.paths },
          event: "reload",
        });
      }
    });

    return () => {
      subscription[Symbol.dispose]();
    };
  });
}

/**
 * Renders the inline `<script type="module">` snippet that connects to the
 * live-reload SSE endpoint, swaps stylesheets in place on CSS-only updates,
 * and reloads on server unit restarts or `"reload"` events.
 *
 * @param options Optional `reloadPath` and CSP `nonce`.
 * @returns Inline `<script type="module">` HTML string.
 *
 * @example
 * ```ts
 * import { renderLiveReloadScript } from "ttunlov:webapp/hot-reload";
 *
 * const scriptTag = renderLiveReloadScript({ nonce: "abc123" });
 * console.log(scriptTag.includes("EventSource"));
 * ```
 */
export function renderLiveReloadScript(options: LiveReloadScriptOptions = {}): string {
  const reloadPath = options.reloadPath ?? DEFAULT_RELOAD_PATH;
  const nonceAttribute =
    options.nonce === undefined ? "" : ` nonce="${encodeHTMLEntities(options.nonce)}"`;
  const serializedPath = JSON.stringify(reloadPath);

  const clientCode = [
    'globalThis[Symbol.for("ttunlov.webapp.hotReload")] = true;',
    `const source = new EventSource(${serializedPath});`,
    "let activeInstanceID = null;",
    'const overlayID = "__ttunlov_reload_overlay";',
    "const clearOverlay = () => { document.getElementById(overlayID)?.remove(); };",
    "const showOverlay = (message) => {",
    "  clearOverlay();",
    '  const box = document.createElement("pre");',
    "  box.id = overlayID;",
    '  box.style.cssText = "position:fixed;inset:1rem;z-index:2147483647;margin:0;padding:1.25rem;overflow:auto;background:#18181b;color:#fecaca;border:1px solid #ef4444;border-radius:0.5rem;font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap;";',
    '  box.textContent = "Build error:\\n\\n" + String(message);',
    "  document.body?.append(box);",
    "};",
    'source.addEventListener("connected", (event) => {',
    "  const payload = JSON.parse(event.data);",
    "  if (activeInstanceID !== null && payload.instanceID !== activeInstanceID) {",
    "    location.reload();",
    "    return;",
    "  }",
    "  activeInstanceID = payload.instanceID;",
    "});",
    'source.addEventListener("reload", () => { clearOverlay(); location.reload(); });',
    'source.addEventListener("css", (event) => {',
    "  clearOverlay();",
    "  const payload = JSON.parse(event.data);",
    "  if (Array.isArray(payload.stylesheets)) {",
    '    const styleID = "__ttunlov_hot_css";',
    "    let styleTag = document.getElementById(styleID);",
    "    if (!(styleTag instanceof HTMLStyleElement)) {",
    '      styleTag = document.createElement("style");',
    "      styleTag.id = styleID;",
    "      document.head.append(styleTag);",
    "    }",
    '    styleTag.textContent = payload.stylesheets.join("\\n");',
    "  }",
    "});",
    'source.addEventListener("error", (event) => {',
    '  if (typeof event.data === "string") {',
    "    const payload = JSON.parse(event.data);",
    "    showOverlay(payload.message ?? event.data);",
    "  }",
    "});",
  ].join("\n");

  return `<script type="module"${nonceAttribute}>\n${clientCode}\n</script>`;
}

/**
 * Endpoint middleware injecting the default live-reload `<script type="module">`
 * tag (connecting to `"/__ttunlov_reload"`) into HTML responses, stamping any
 * active CSP nonce from `createCSPMiddleware()`.
 *
 * @example
 * ```ts
 * import { defineLiveReloadChannel, withLiveReload } from "ttunlov:webapp/hot-reload";
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineRouter } from "ttunlov:webapp/router";
 * import { withSSR } from "ttunlov:webapp/ssr";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * const router = defineRouter(
 *   defineLiveReloadChannel(),
 *   useMiddleware([withLiveReload], withSSR(defineView("/", () => import("./HomeView.svelte")))),
 * );
 * console.log(router.length);
 * ```
 */
export const withLiveReload: Middleware<EndpointCallback> = createLiveReloadMiddleware();
