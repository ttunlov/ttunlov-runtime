/**
 * Server- and build-only internal helpers shared across `ttunlov:webapp/ssr`,
 * `ttunlov:webapp/spa`, and `ttunlov:webapp/mpa` (kept separate from
 * `ttunlov:webapp/_internal/shared` so browser-safe modules never pull in toolchain
 * dependencies).
 *
 * @module
 * @internal
 */

import type { HTTPServer } from "ttunlov:net/http";
import type { BrowserBundleResult } from "ttunlov:toolchain/bundling";
import type { RebuildWatchSession } from "ttunlov:toolchain/hot-reload";
import type { ProjectDirectories } from "ttunlov:toolchain/pathing";
import type { Route } from "ttunlov:webapp/router";
import type {
  DisposableWebApp,
  WebApp,
  WebAppNotFoundHandler,
  WebAppServeOptions,
  WebAppServer,
} from "ttunlov:webapp/server";
import type { ComponentInput } from "ttunlov:webapp/svelte";
import { serve } from "ttunlov:net/http";
import { IS_RELEASE } from "ttunlov:platform/build";
import { createBundler } from "ttunlov:toolchain/bundling";
import { watchRebuild } from "ttunlov:toolchain/hot-reload";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";
import { createLiveReloadMiddleware, defineLiveReloadChannel } from "ttunlov:webapp/hot-reload";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { defineRouter } from "ttunlov:webapp/router";

const PRECOMPILED_BUNDLE_SYMBOL = Symbol.for("ttunlov.webapp.precompiledBundle");
const PRECOMPILED_ENTRY_PATH_SYMBOL = Symbol.for("ttunlov.webapp.precompiledEntryPath");
const PRECOMPILED_PROJECT_ROOT_SYMBOL = Symbol.for("ttunlov.webapp.precompiledProjectRoot");

interface PrecompiledBrowserBundle extends BrowserBundleResult {
  readonly [PRECOMPILED_BUNDLE_SYMBOL]: true;
  readonly [PRECOMPILED_ENTRY_PATH_SYMBOL]: string;
  readonly [PRECOMPILED_PROJECT_ROOT_SYMBOL]: string;
}

function isPrecompiledBrowserBundle(value: unknown): value is PrecompiledBrowserBundle {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<symbol, unknown>)[PRECOMPILED_BUNDLE_SYMBOL] === true
  );
}

/** Common bundle-or-entrypoint options shared by `createSPAWebApp`, `serveSPAWebApp`, `exportSPAWebApp`, `createMPAWebApp`, `serveMPAWebApp`, and `exportMPAWebApp`. */
export interface BrowserBundleSourceOptions {
  readonly bundle?: BrowserBundleResult;
  readonly entry?: URL;
  readonly minify?: boolean;
  readonly project?: ProjectDirectories;
  readonly publicPath?: string;
  readonly sourceMap?: boolean;
}

/** Wraps a `WebApp` and optional cleanup callback into an idempotent `DisposableWebApp`. */
export function createDisposableWebApp(app: WebApp, cleanup?: () => void): DisposableWebApp {
  let isDisposed = false;
  return {
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      cleanup?.();
    },
    get disposed(): boolean {
      return isDisposed;
    },
    fetch: app.fetch,
    match: app.match,
    router: app.router,
  };
}

/** Resolves a prebuilt `BrowserBundleResult` or compile-time embedded `options.entry`. */
export function resolveBrowserBundle(
  options: BrowserBundleSourceOptions,
  callerName: string,
): Promise<BrowserBundleResult> {
  if (options.bundle !== undefined) {
    return Promise.resolve(options.bundle);
  }
  if (options.entry === undefined) {
    return Promise.reject(
      new TypeError(`${callerName}() requires either options.bundle or options.entry`),
    );
  }
  if (isPrecompiledBrowserBundle(options.entry)) {
    return Promise.resolve(options.entry);
  }
  return Promise.reject(
    new TypeError(
      `${callerName}() option "entry" requires a static local new URL("<specifier>", import.meta.url) compiled by ttunlov (or pass a prebuilt options.bundle)`,
    ),
  );
}

/** Resolves either a static `BrowserBundleResult` or a live `RebuildWatchSession` for `hotReload: true`. */
export async function resolveBrowserBundleSource(
  options: BrowserBundleSourceOptions & { readonly hotReload?: boolean },
  callerName: string,
): Promise<{
  readonly bundle?: BrowserBundleResult;
  readonly cleanup?: () => void;
  readonly session?: RebuildWatchSession<BrowserBundleResult>;
}> {
  const hotReload = options.hotReload ?? false;
  if (options.bundle !== undefined) {
    return { bundle: options.bundle };
  }
  if (options.entry === undefined) {
    throw new TypeError(`${callerName}() requires either options.bundle or options.entry`);
  }
  if (!isPrecompiledBrowserBundle(options.entry)) {
    throw new TypeError(
      `${callerName}() option "entry" requires a static local new URL("<specifier>", import.meta.url) compiled by ttunlov (or pass a prebuilt options.bundle)`,
    );
  }

  if (!IS_RELEASE && hotReload) {
    const entryPath = options.entry[PRECOMPILED_ENTRY_PATH_SYMBOL];
    const projectRoot = options.entry[PRECOMPILED_PROJECT_ROOT_SYMBOL];
    const project = options.project ?? createProjectDirectories(projectRoot);
    const bundler = createBundler({ project });
    const bundleOptions = {
      entries: { app: entryPath },
      minify: options.minify ?? false,
      ...(options.publicPath === undefined ? {} : { publicPath: options.publicPath }),
      sourceMap: options.sourceMap ?? true,
    };
    const session = await watchRebuild({
      project,
      rebuild: () => bundler.bundleBrowser(bundleOptions),
    });
    return {
      cleanup: () => {
        session[Symbol.dispose]();
      },
      session,
    };
  }

  return { bundle: options.entry };
}

/** Wraps `routes` with `defineLiveReloadChannel()` and `createLiveReloadMiddleware()`. */
export function wrapWithLiveReloadRoutes(
  routes: readonly Route[],
  reloadPath?: string,
): readonly Route[] {
  return defineRouter(
    defineLiveReloadChannel(reloadPath),
    useMiddleware(
      [createLiveReloadMiddleware(reloadPath === undefined ? {} : { reloadPath })],
      routes,
    ),
  );
}

/** Resolves `onNotFound` or adapts a Svelte `notFound` component via `renderNotFoundView`. */
export function resolveNotFoundHandler(
  onNotFound: WebAppNotFoundHandler | undefined,
  notFound: ComponentInput | undefined,
  renderNotFoundView: (component: ComponentInput, pathname: string) => Promise<Response>,
): WebAppNotFoundHandler | undefined {
  if (onNotFound !== undefined) {
    return onNotFound;
  }
  if (notFound === undefined) {
    return undefined;
  }
  return (request) => renderNotFoundView(notFound, new URL(request.url).pathname);
}

function isDisposableWebApp(app: WebApp): app is DisposableWebApp {
  return Symbol.dispose in app;
}

/**
 * Splits `HTTPServeOptions` fields (`hostname`, `port`, `tls`) from a combined
 * `Serve*WebAppOptions` object so the remaining properties can be forwarded to
 * the matching `create*WebApp()` factory.
 */
export function splitServeOptions<Options extends WebAppServeOptions>(
  options: Options,
): {
  readonly appOptions: Omit<Options, keyof WebAppServeOptions>;
  readonly serveOptions: WebAppServeOptions;
} {
  const { hostname, port, tls, ...appOptions } = options;
  return {
    appOptions,
    serveOptions: {
      ...(hostname === undefined ? {} : { hostname }),
      ...(port === undefined ? {} : { port }),
      ...(tls === undefined ? {} : { tls }),
    },
  };
}

/**
 * Binds an HTTP server to `app.fetch` via `ttunlov:net/http`'s `serve()` and
 * returns a `WebAppServer` whose `[Symbol.asyncDispose]()` stops the server
 * and disposes `app` (when `Disposable`). If `serve()` fails, `app` is
 * disposed before rethrowing.
 */
export async function bindWebAppServer<AppType extends WebApp>(
  app: AppType,
  serveOptions: WebAppServeOptions,
): Promise<WebAppServer<AppType>> {
  let httpServer: HTTPServer;
  try {
    httpServer = await serve({
      ...serveOptions,
      onRequest: app.fetch,
    });
  } catch (error: unknown) {
    if (isDisposableWebApp(app)) {
      app[Symbol.dispose]();
    }
    throw error;
  }

  let isDisposed = false;
  return {
    app,
    get disposed(): boolean {
      return isDisposed;
    },
    hostname: httpServer.hostname,
    onRequest: httpServer.onRequest,
    port: httpServer.port,
    ...(httpServer.tls === undefined ? {} : { tls: httpServer.tls }),
    async [Symbol.asyncDispose](): Promise<void> {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      try {
        await httpServer[Symbol.asyncDispose]();
      } finally {
        if (isDisposableWebApp(app)) {
          app[Symbol.dispose]();
        }
      }
    },
  };
}
