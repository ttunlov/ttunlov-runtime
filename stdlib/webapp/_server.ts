/**
 * Server- and build-only internal helpers shared across `ttunlov:webapp/ssr`,
 * `ttunlov:webapp/spa`, and `ttunlov:webapp/mpa` (kept separate from
 * `ttunlov:webapp/_internal` so browser-safe modules never pull in toolchain
 * dependencies).
 *
 * @module
 * @internal
 */

import type { BrowserBundleResult } from "ttunlov:toolchain/bundling";
import type { RebuildWatchSession } from "ttunlov:toolchain/hot-reload";
import type { ProjectDirectories } from "ttunlov:toolchain/pathing";
import type { Route } from "ttunlov:webapp/router";
import type { DisposableWebApp, WebApp, WebAppNotFoundHandler } from "ttunlov:webapp/server";
import type { ComponentInput } from "ttunlov:webapp/svelte";
import { createBundler } from "ttunlov:toolchain/bundling";
import { watchRebuild } from "ttunlov:toolchain/hot-reload";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";
import { createLiveReloadMiddleware, defineLiveReloadChannel } from "ttunlov:webapp/hot-reload";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { defineRouter } from "ttunlov:webapp/router";

/** Common bundle-or-entrypoint options shared by `createSPAWebApp`, `exportSPA`, `createMPAWebApp`, and `exportMPA`. */
export interface BrowserBundleSourceOptions {
  readonly bundle?: BrowserBundleResult;
  readonly entry?: string;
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

/** Resolves a prebuilt `BrowserBundleResult` or bundles `options.entry` in one shot. */
export function resolveBrowserBundle(
  options: BrowserBundleSourceOptions,
  callerName: string,
  defaultMinify = true,
): Promise<BrowserBundleResult> {
  if (options.bundle !== undefined) {
    return Promise.resolve(options.bundle);
  }
  if (options.entry === undefined) {
    return Promise.reject(
      new TypeError(`${callerName}() requires either options.bundle or options.entry`),
    );
  }
  const project = options.project ?? createProjectDirectories(".");
  const bundler = createBundler({ project });
  return bundler.bundleBrowser({
    entries: { app: options.entry },
    minify: options.minify ?? defaultMinify,
    ...(options.publicPath === undefined ? {} : { publicPath: options.publicPath }),
    ...(options.sourceMap === undefined ? {} : { sourceMap: options.sourceMap }),
  });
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

  const project = options.project ?? createProjectDirectories(".");
  const bundler = createBundler({ project });
  const bundleOptions = {
    entries: { app: options.entry },
    minify: options.minify ?? !hotReload,
    ...(options.publicPath === undefined ? {} : { publicPath: options.publicPath }),
    sourceMap: options.sourceMap ?? hotReload,
  };

  if (hotReload) {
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

  return { bundle: await bundler.bundleBrowser(bundleOptions) };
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
