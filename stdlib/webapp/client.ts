/**
 * `ttunlov:webapp/client`: Browser-safe Svelte 5 SPA and hybrid-MPA client
 * bootstrapping and app context (`mountApp`, `hydrateApp`, `getAppContext`,
 * `readHydrationData`) consuming isomorphic `ttunlov:webapp/svelte` routes.
 *
 * @module
 */

import { getContext, hydrate, mount, unmount } from "svelte";
import { SvelteMap } from "svelte/reactivity";

import type { AsyncDisposable } from "ttunlov:shared/types";
import type { MatchedViewRoute, PreloadStrategy } from "ttunlov:webapp/_client/links";
import type { RouteItem } from "ttunlov:webapp/router";
import type { ComponentInput, RouteContext, ViewComponent, ViewRoute } from "ttunlov:webapp/svelte";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";
import {
  attachPreloadListeners,
  createRoutePreloader,
  matchViewRoute,
  shouldInterceptAnchorClick,
} from "ttunlov:webapp/_client/links";
import {
  extractRouteParameters,
  normalizeBasePath,
  ROUTE_CONTEXT_KEY,
} from "ttunlov:webapp/_internal/shared";
import { defineRouter } from "ttunlov:webapp/router";
import { isViewRoute, resolveComponentInput } from "ttunlov:webapp/svelte";

export type { PreloadStrategy } from "ttunlov:webapp/_client/links";

/**
 * Active browser application controls exposed via `getAppContext()` inside
 * Svelte 5 views and layouts mounted by `mountApp()` or `hydrateApp()`.
 *
 * @example
 * ```ts
 * import type { ClientApp } from "ttunlov:webapp/client";
 *
 * async function goHome(app: ClientApp): Promise<void> {
 *   await app.navigate("/");
 * }
 * console.log(typeof goHome);
 * ```
 */
export interface ClientApp {
  /** Current active `URL`. */
  readonly currentURL: URL;
  /** Programmatically navigates to a same-origin URL using the History API. */
  navigate(target: string | URL, options?: NavigationOptions): Promise<void>;
  /**
   * Speculatively warms the lazy `layouts` and `view` chunks for the route
   * matching `target`. Idempotent and deduplicated per matched route; resolves
   * immediately when `target` is cross-origin, outside `basePath`, or unmatched.
   */
  preload(target: string | URL): Promise<void>;
}

/**
 * Configuration options accepted by `hydrateApp()`.
 *
 * @example
 * ```ts
 * import type { HydrateAppOptions } from "ttunlov:webapp/client";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * function createOptions(target: Element): HydrateAppOptions {
 *   return {
 *     routes: [defineView("/", () => import("./HomeView.svelte"))],
 *     target,
 *   };
 * }
 * console.log(typeof createOptions);
 * ```
 */
export interface HydrateAppOptions extends MountAppOptions {
  /**
   * Play intro transitions during initial hydration.
   *
   * @default `false`
   */
  readonly intro?: boolean;
  /**
   * Attempt recovery if server HTML mismatches client expectations.
   *
   * @default `true`
   */
  readonly recover?: boolean;
}

/**
 * Configuration options accepted by `mountApp()`.
 *
 * @example
 * ```ts
 * import type { MountAppOptions } from "ttunlov:webapp/client";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * function createOptions(target: Element): MountAppOptions {
 *   return {
 *     routes: [defineView("/", () => import("./HomeView.svelte"))],
 *     target,
 *   };
 * }
 * console.log(typeof createOptions);
 * ```
 */
export interface MountAppOptions {
  /**
   * Optional base pathname prefix where the application is mounted.
   *
   * @default `"/"`
   */
  readonly basePath?: string;
  /** Optional Svelte 5 component rendered when no `ViewRoute` matches the active URL. */
  readonly notFound?: ComponentInput;
  /**
   * Default speculative preloading strategy for same-origin `<a href>` links
   * targeting lazy `defineView()` / `defineLayout()` routes.
   *
   * @default `"hover"`
   */
  readonly preload?: PreloadStrategy;
  /** Isomorphic `ttunlov:webapp/svelte` routes (`defineView`, `defineLayout`, `defineBoundary`, `defineGroup`). */
  readonly routes: readonly RouteItem[];
  /**
   * Intercept same-origin `<a href>` clicks for client-side History API navigation.
   *
   * @default `true`
   */
  readonly shouldInterceptLinks?: boolean;
  /** DOM container element to mount the application into. */
  readonly target: Element;
}

/**
 * Live handle returned by `mountApp()` and `hydrateApp()`. Dispose with
 * `await using` or `await handle[Symbol.asyncDispose]()` to unmount the active
 * Svelte tree and remove browser event listeners.
 *
 * @example
 * ```ts
 * import type { MountedApp } from "ttunlov:webapp/client";
 *
 * async function navigateHome(app: MountedApp): Promise<void> {
 *   await app.navigate("/");
 * }
 * console.log(typeof navigateHome);
 * ```
 */
export type MountedApp = ClientApp & AsyncDisposable;

/**
 * Navigation options accepted by `ClientApp.navigate()` and
 * `MountedApp.navigate()`.
 *
 * @example
 * ```ts
 * import type { NavigationOptions } from "ttunlov:webapp/client";
 *
 * const options: NavigationOptions = { replace: true };
 * console.log(options.replace);
 * ```
 */
export interface NavigationOptions {
  /**
   * Use `history.replaceState()` instead of `history.pushState()`.
   *
   * @default `false`
   */
  readonly replace?: boolean;
  /** Optional state value stored on the History entry. */
  readonly state?: unknown;
}

interface BrowserHistoryLike {
  pushState(data: unknown, unused: string, url?: string | URL | null): void;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

interface BrowserLocationLike {
  readonly href: string;
}

interface BrowserWindowEnvironment {
  readonly document?: EventTarget;
  readonly history: BrowserHistoryLike;
  readonly location: BrowserLocationLike;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

interface RouteSnapshot {
  readonly match: URLPatternResult | null;
  readonly parameters: Readonly<Record<string, string>>;
  readonly url: URL;
}

type ClientComponentFunction = (anchor: unknown, props: Record<string, unknown>) => unknown;

const APP_CONTEXT_KEY: unique symbol = Symbol.for(
  "ttunlov.webapp.client.appContext",
) as unknown as typeof APP_CONTEXT_KEY;
const DEFAULT_HYDRATION_SCRIPT_ID = "__ttunlov_hydration__";

function resolveBrowserEnvironment(): BrowserWindowEnvironment {
  const candidate = globalThis as unknown as Partial<BrowserWindowEnvironment>;
  if (
    candidate.location === undefined ||
    typeof candidate.location.href !== "string" ||
    candidate.history === undefined ||
    typeof candidate.history.pushState !== "function" ||
    typeof candidate.history.replaceState !== "function" ||
    typeof candidate.addEventListener !== "function" ||
    typeof candidate.removeEventListener !== "function"
  ) {
    throw new UnsupportedPlatformError(
      "mountApp() and hydrateApp() require a browser environment with window.location and window.history",
    );
  }
  return candidate as BrowserWindowEnvironment;
}

function createClientChildrenSnippet(
  childFunction: ClientComponentFunction,
  childProps: Record<string, unknown>,
): (childAnchor: unknown) => void {
  return (childAnchor: unknown): void => {
    childFunction(childAnchor, childProps);
  };
}

function wrapWithClientLayout(
  layoutComponent: ViewComponent,
  childComponent: ViewComponent,
  childProps: Record<string, unknown>,
): ViewComponent {
  const layoutFunction = layoutComponent as unknown as ClientComponentFunction;
  const childFunction = childComponent as unknown as ClientComponentFunction;
  const children = createClientChildrenSnippet(childFunction, childProps);
  const composed: ClientComponentFunction = (anchor, props) => {
    return layoutFunction(anchor, { ...props, children });
  };
  return composed as unknown as ViewComponent;
}

function composeClientLayouts(
  leaf: ViewComponent,
  layouts: readonly (ViewComponent | null)[],
  leafProps: Record<string, unknown>,
): { readonly component: ViewComponent; readonly props: Record<string, unknown> } {
  let composed = leaf;
  let currentProps = leafProps;
  for (let index = layouts.length - 1; index >= 0; index -= 1) {
    const layout = layouts[index];
    if (layout !== undefined && layout !== null) {
      composed = wrapWithClientLayout(layout, composed, currentProps);
      currentProps = {};
    }
  }
  return { component: composed, props: currentProps };
}

interface MountRenderController {
  readonly notFound: ComponentInput | undefined;
  isCurrent(token: number): boolean;
  mountComponent(
    component: ViewComponent,
    props: Record<string, unknown>,
    routeContextEntries?: ReadonlyMap<unknown, unknown>,
  ): void;
  unmountActive(): Promise<void>;
}

async function renderMatchedView(
  matched: MatchedViewRoute | null,
  destinationURL: URL,
  token: number,
  controller: MountRenderController,
): Promise<void> {
  if (matched === null) {
    await controller.unmountActive();
    if (!controller.isCurrent(token) || controller.notFound === undefined) {
      return;
    }
    const resolvedNotFound = await resolveComponentInput(controller.notFound);
    if (!controller.isCurrent(token) || resolvedNotFound === null) {
      return;
    }
    controller.mountComponent(resolvedNotFound, { url: destinationURL });
    return;
  }

  const { boundaries, context: routeContextEntries, layouts, view } = matched.route;
  try {
    const [resolvedView, resolvedLayouts] = await Promise.all([
      resolveComponentInput(view),
      Promise.all(layouts.map((layout) => resolveComponentInput(layout))),
    ]);
    if (!controller.isCurrent(token)) {
      return;
    }
    await controller.unmountActive();
    if (!controller.isCurrent(token) || resolvedView === null) {
      return;
    }
    const composed = composeClientLayouts(resolvedView, resolvedLayouts, {});
    controller.mountComponent(composed.component, composed.props, routeContextEntries);
  } catch (thrownError: unknown) {
    if (!controller.isCurrent(token)) {
      return;
    }
    const innermostBoundary = boundaries.at(-1);
    if (innermostBoundary === undefined) {
      throw thrownError;
    }
    const resolvedBoundary = await resolveComponentInput(innermostBoundary);
    if (!controller.isCurrent(token) || resolvedBoundary === null) {
      if (resolvedBoundary === null) {
        throw thrownError;
      }
      return;
    }
    await controller.unmountActive();
    if (!controller.isCurrent(token)) {
      return;
    }
    controller.mountComponent(resolvedBoundary, { error: thrownError }, routeContextEntries);
  }
}

function attachBrowserListeners(
  browser: BrowserWindowEnvironment,
  clickTarget: EventTarget | null,
  getActiveURL: () => URL,
  basePath: string,
  onPopLocation: (url: URL) => void,
  onNavigateLink: (url: URL) => void,
): () => void {
  const onPopState = (): void => {
    onPopLocation(new URL(browser.location.href));
  };
  const onDocumentClick = (event: Event): void => {
    const destination = shouldInterceptAnchorClick(event as MouseEvent, getActiveURL(), basePath);
    if (destination === null) {
      return;
    }
    event.preventDefault();
    onNavigateLink(destination);
  };

  browser.addEventListener("popstate", onPopState);
  if (clickTarget !== null) {
    clickTarget.addEventListener("click", onDocumentClick);
  }
  return () => {
    browser.removeEventListener("popstate", onPopState);
    if (clickTarget !== null) {
      clickTarget.removeEventListener("click", onDocumentClick);
    }
  };
}

function resolveNavigationDestination(
  target: string | URL,
  browserLocationHref: string,
  activeOrigin: string,
): URL {
  const destination =
    target instanceof URL ? new URL(target.href) : new URL(target, browserLocationHref);
  if (destination.origin !== activeOrigin) {
    throw new RangeError(
      `Cannot client-navigate to cross-origin URL "${destination.href}" from "${activeOrigin}"`,
    );
  }
  return destination;
}

function createBrowserRouteContext(readSnapshot: () => RouteSnapshot): RouteContext {
  return {
    get match() {
      return readSnapshot().match;
    },
    get parameters() {
      return readSnapshot().parameters;
    },
    get url() {
      return readSnapshot().url;
    },
  };
}

function createClientAppHandle(state: {
  readonly getActiveURL: () => URL;
  readonly navigate: (target: string | URL, options?: NavigationOptions) => Promise<void>;
  readonly preload: (target: string | URL) => Promise<void>;
}): ClientApp {
  return {
    get currentURL() {
      return state.getActiveURL();
    },
    navigate: state.navigate,
    preload: state.preload,
  };
}

function updateHistoryEntry(
  browser: BrowserWindowEnvironment,
  destination: URL,
  navigationOptions: NavigationOptions,
): void {
  if (navigationOptions.replace === true) {
    browser.history.replaceState(navigationOptions.state ?? null, "", destination.href);
  } else {
    browser.history.pushState(navigationOptions.state ?? null, "", destination.href);
  }
}

function createMountedAppHandle(state: {
  readonly clientApp: ClientApp;
  readonly dispose: () => Promise<void>;
  readonly isDisposed: () => boolean;
}): MountedApp {
  return {
    [Symbol.asyncDispose]: state.dispose,
    get currentURL() {
      return state.clientApp.currentURL;
    },
    get disposed() {
      return state.isDisposed();
    },
    navigate: state.clientApp.navigate,
    preload: state.clientApp.preload,
  };
}

function mountWithContexts(
  component: ViewComponent,
  props: Record<string, unknown>,
  target: Element,
  routeContext: RouteContext,
  clientApp: ClientApp,
  routeContextEntries?: ReadonlyMap<unknown, unknown>,
  hydrationOptions?: { readonly intro?: boolean; readonly recover?: boolean },
): Record<string, unknown> {
  const entries: [unknown, unknown][] = [
    ...(routeContextEntries === undefined ? [] : routeContextEntries),
    [ROUTE_CONTEXT_KEY, routeContext],
    [APP_CONTEXT_KEY, clientApp],
  ];
  const context = new Map<unknown, unknown>(entries);
  if (hydrationOptions !== undefined) {
    return hydrate(component as unknown as Parameters<typeof hydrate>[0], {
      context,
      ...(hydrationOptions.intro === undefined ? {} : { intro: hydrationOptions.intro }),
      props,
      ...(hydrationOptions.recover === undefined ? {} : { recover: hydrationOptions.recover }),
      target,
    });
  }
  return mount(component as unknown as Parameters<typeof mount>[0], {
    context,
    props,
    target,
  });
}

function createReactiveSnapshotStore(initialURL: URL): {
  readonly read: () => RouteSnapshot;
  readonly update: (matched: MatchedViewRoute | null, url: URL) => void;
} {
  const store = new SvelteMap<"snapshot", RouteSnapshot>([
    ["snapshot", { match: null, parameters: {}, url: initialURL }],
  ]);
  return {
    read: () => store.get("snapshot") ?? { match: null, parameters: {}, url: initialURL },
    update(matched, url) {
      store.set("snapshot", {
        match: matched?.match ?? null,
        parameters: extractRouteParameters(matched?.match ?? null),
        url,
      });
    },
  };
}

function attachAppInteractions(state: {
  readonly basePath: string;
  readonly browser: BrowserWindowEnvironment;
  readonly defaultPreload: PreloadStrategy;
  readonly getActiveURL: () => URL;
  readonly onNavigateLink: (url: URL) => void;
  readonly onPopLocation: (url: URL) => void;
  readonly onPreload: (url: URL) => void;
  readonly shouldInterceptLinks: boolean;
  readonly target: Element;
}): { readonly detach: () => void; readonly scanViewport: () => void } {
  const interactionRoot = state.shouldInterceptLinks
    ? (state.browser.document ?? state.target)
    : null;
  const detachNav = attachBrowserListeners(
    state.browser,
    interactionRoot,
    state.getActiveURL,
    state.basePath,
    state.onPopLocation,
    state.onNavigateLink,
  );
  const preloadListeners = attachPreloadListeners({
    basePath: state.basePath,
    defaultStrategy: state.defaultPreload,
    getActiveURL: state.getActiveURL,
    onPreload: state.onPreload,
    root: interactionRoot,
    target: state.target,
  });
  return {
    detach: () => {
      detachNav();
      preloadListeners.detach();
    },
    scanViewport: preloadListeners.scanViewport,
  };
}

function createMountSlot(
  target: Element,
  initialHydration?: { readonly intro?: boolean; readonly recover?: boolean },
): {
  readonly mount: (
    component: ViewComponent,
    props: Record<string, unknown>,
    routeContext: RouteContext,
    clientApp: ClientApp,
    contextEntries?: ReadonlyMap<unknown, unknown>,
  ) => void;
  readonly unmountActive: () => Promise<void>;
} {
  let hasHydratedInitial = initialHydration === undefined;
  let mountedInstance: Record<string, unknown> | null = null;
  return {
    mount(component, props, routeContext, clientApp, contextEntries) {
      const hydration = hasHydratedInitial ? undefined : initialHydration;
      hasHydratedInitial = true;
      mountedInstance = mountWithContexts(
        component,
        props,
        target,
        routeContext,
        clientApp,
        contextEntries,
        hydration,
      );
    },
    async unmountActive() {
      if (mountedInstance !== null) {
        const previous = mountedInstance;
        mountedInstance = null;
        await unmount(previous);
      }
    },
  };
}

async function bootBrowserApp(
  options: MountAppOptions,
  initialHydration?: { readonly intro?: boolean; readonly recover?: boolean },
): Promise<MountedApp> {
  const browser = resolveBrowserEnvironment();
  const basePath = normalizeBasePath(options.basePath);
  const viewRoutes: readonly ViewRoute[] = defineRouter(...options.routes).filter((route) =>
    isViewRoute(route),
  );

  let isDisposed = false;
  let navigationSequence = 0;
  let activeURL = new URL(browser.location.href);
  const snapshots = createReactiveSnapshotStore(activeURL);
  const mountSlot = createMountSlot(options.target, initialHydration);

  const renderLocation = async (destinationURL: URL): Promise<void> => {
    if (isDisposed) {
      return;
    }
    const token = navigationSequence + 1;
    navigationSequence = token;
    activeURL = destinationURL;

    const matched = matchViewRoute(viewRoutes, destinationURL, basePath);
    snapshots.update(matched, destinationURL);
    await renderMatchedView(matched, destinationURL, token, {
      isCurrent: (currentToken) => !isDisposed && currentToken === navigationSequence,
      mountComponent: (component, props, contextEntries) => {
        mountSlot.mount(component, props, routeContext, clientApp, contextEntries);
      },
      notFound: options.notFound,
      unmountActive: mountSlot.unmountActive,
    });
    interactions.scanViewport();
  };

  const navigate = async (
    target: string | URL,
    navigationOptions: NavigationOptions = {},
  ): Promise<void> => {
    if (isDisposed) {
      return;
    }
    const destination = resolveNavigationDestination(
      target,
      browser.location.href,
      activeURL.origin,
    );
    updateHistoryEntry(browser, destination, navigationOptions);
    await renderLocation(destination);
  };

  const preloadRoute = createRoutePreloader(viewRoutes, basePath, () => activeURL);
  const preload = (target: string | URL): Promise<void> =>
    isDisposed ? Promise.resolve() : preloadRoute(target);

  const routeContext = createBrowserRouteContext(snapshots.read);
  const clientApp = createClientAppHandle({
    getActiveURL: () => activeURL,
    navigate,
    preload,
  });
  const interactions = attachAppInteractions({
    basePath,
    browser,
    defaultPreload: options.preload ?? "hover",
    getActiveURL: () => activeURL,
    onNavigateLink: (url) => void navigate(url),
    onPopLocation: (url) => void renderLocation(url),
    onPreload: (url) => void preload(url).catch(() => {}),
    shouldInterceptLinks: options.shouldInterceptLinks ?? true,
    target: options.target,
  });

  try {
    await renderLocation(activeURL);
  } catch (thrownError: unknown) {
    interactions.detach();
    throw thrownError;
  }

  return createMountedAppHandle({
    clientApp,
    dispose: async () => {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      navigationSequence += 1;
      interactions.detach();
      await mountSlot.unmountActive();
    },
    isDisposed: () => isDisposed,
  });
}

/**
 * Reads the active `ClientApp` handle from Svelte context inside a component
 * mounted by `mountApp()` or `hydrateApp()`. Returns `undefined` during
 * server-side rendering (where no browser app is mounted).
 *
 * @returns Active `ClientApp` handle, or `undefined` during SSR.
 *
 * @example
 * ```ts
 * import { getAppContext } from "ttunlov:webapp/client";
 *
 * function createHomeNavigator(): () => void {
 *   const app = getAppContext();
 *   return () => {
 *     void app?.navigate("/");
 *   };
 * }
 * console.log(typeof createHomeNavigator);
 * ```
 */
export function getAppContext(): ClientApp | undefined {
  return getContext<ClientApp | undefined>(APP_CONTEXT_KEY);
}

/**
 * Hydrates a server-rendered Svelte 5 route inside `options.target` using
 * Svelte 5 `hydrate()`, then handles subsequent same-origin navigations
 * client-side via History API (when `shouldInterceptLinks` is `true`) or lets
 * links perform standard MPA navigations (when `false`).
 *
 * @param options Target container element, routes, optional `basePath`, `notFound`, `intro`, `recover`, and link interception toggle.
 * @returns Live `MountedApp` handle implementing `AsyncDisposable`.
 * @throws `UnsupportedPlatformError` When called outside a browser environment with `location` and `history`.
 *
 * @example
 * ```ts
 * import { hydrateApp } from "ttunlov:webapp/client";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * async function boot(target: Element): Promise<void> {
 *   await hydrateApp({
 *     routes: [defineView("/", () => import("./HomeView.svelte"))],
 *     target,
 *   });
 * }
 * console.log(typeof boot);
 * ```
 */
export function hydrateApp(options: HydrateAppOptions): Promise<MountedApp> {
  return bootBrowserApp(options, {
    ...(options.intro === undefined ? {} : { intro: options.intro }),
    ...(options.recover === undefined ? {} : { recover: options.recover }),
  });
}

/**
 * Mounts a Svelte 5 browser application into `options.target` using isomorphic
 * `ttunlov:webapp/svelte` routes, History API navigation, and reactive
 * `getRouteContext()` / `getAppContext()` state.
 *
 * @param options Target container element, routes, optional `basePath`, `notFound`, and link interception toggle.
 * @returns Live `MountedApp` handle implementing `AsyncDisposable`.
 * @throws `UnsupportedPlatformError` When called outside a browser environment with `location` and `history`.
 *
 * @example
 * ```ts
 * import { mountApp } from "ttunlov:webapp/client";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * async function boot(target: Element): Promise<void> {
 *   await mountApp({
 *     routes: [defineView("/", () => import("./HomeView.svelte"))],
 *     target,
 *   });
 * }
 * console.log(typeof boot);
 * ```
 */
export function mountApp(options: MountAppOptions): Promise<MountedApp> {
  return bootBrowserApp(options);
}

/**
 * Reads and parses the embedded JSON hydration `<script>` payload emitted by
 * `withMPA()` or `injectHydrationIntoHTML()`, returning `undefined` when no
 * matching element exists or outside a browser DOM environment.
 *
 * @param scriptID Element ID of the hydration `<script type="application/json">` tag (default `"__ttunlov_hydration__"`).
 * @returns Parsed hydration payload, or `undefined` when absent.
 *
 * @example
 * ```ts
 * import { readHydrationData } from "ttunlov:webapp/client";
 *
 * const initial = readHydrationData<{ readonly user: string }>();
 * console.log(initial?.user);
 * ```
 */
export function readHydrationData<Data = unknown>(
  scriptID: string = DEFAULT_HYDRATION_SCRIPT_ID,
): Data | undefined {
  const globalDocument = (
    globalThis as {
      readonly document?: {
        querySelector(selector: string): { readonly textContent: string | null } | null;
      };
    }
  ).document;
  if (globalDocument === undefined || typeof globalDocument.querySelector !== "function") {
    return undefined;
  }
  const element = globalDocument.querySelector(`script[id=${JSON.stringify(scriptID)}]`);
  const rawText = element?.textContent;
  if (rawText === null || rawText === undefined || rawText.trim().length === 0) {
    return undefined;
  }
  return JSON.parse(rawText) as Data;
}
