/**
 * Browser-safe Svelte 5 SPA and hybrid-MPA client
 * bootstrapping and app context (`mountApp`, `hydrateApp`, `getAppContext`,
 * `readHydrationData`) consuming isomorphic `ttunlov:webapp/svelte` routes.
 *
 * @module ttunlov:webapp/client
 */

import type { Fork } from "svelte";
import "svelte/internal/flags/async";
import { fork, getContext, hydrate, mount, unmount } from "svelte";
import { get, set, state as svelteState } from "svelte/internal/client";

import type { AsyncDisposable } from "ttunlov:shared/types";
import type {
  MatchedViewRoute,
  PreloadStrategy,
  RenderedRouteEntry,
} from "ttunlov:webapp/_client/links";
import type { RouteItem } from "ttunlov:webapp/router";
import type { ComponentInput, RouteContext, ViewComponent, ViewRoute } from "ttunlov:webapp/svelte";
import {
  attachAppInteractions,
  createNavigateHandler,
  createRouteEntryCache,
  createRoutePreloader,
  matchViewRoute,
  renderMatchedView,
} from "ttunlov:webapp/_client/links";
import {
  createBrowserRouteContext,
  createRootRouterComponent,
  mountInitialLocation,
  resolveBrowserEnvironment,
} from "ttunlov:webapp/_client/root";
import {
  extractRouteParameters,
  normalizeBasePath,
  ROUTE_CONTEXT_KEY,
} from "ttunlov:webapp/_internal/shared";
import { defineRouter } from "ttunlov:webapp/router";
import { isViewRoute } from "ttunlov:webapp/svelte";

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
  /** Reactive flag that is `true` while a client-side navigation is loading chunks or async view data. */
  readonly loading: boolean;
  /** Programmatically navigates to a same-origin URL using the History API. */
  readonly navigate: (target: string | URL, options?: NavigationOptions) => Promise<void>;
  /**
   * Speculatively warms the lazy `layouts` and `view` chunks and async view
   * data for the route matching `target`. Idempotent and deduplicated per
   * matched route; resolves immediately when `target` is cross-origin, outside
   * `basePath`, or unmatched.
   */
  readonly preload: (target: string | URL) => Promise<void>;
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

interface RouteSnapshot {
  readonly match: RouteContext["match"];
  readonly parameters: Readonly<Record<string, string>>;
  readonly url: URL;
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Symbol.for() produces a cross-bundle singleton typed as a unique symbol
const APP_CONTEXT_KEY: unique symbol = Symbol.for(
  "ttunlov.webapp.client.appContext",
) as unknown as typeof APP_CONTEXT_KEY;
const DEFAULT_HYDRATION_SCRIPT_ID = "__ttunlov_hydration__";

interface PendingFork {
  readonly fork: Fork;
  readonly href: string;
}

function createClientAppHandle(state: {
  readonly getActiveURL: () => URL;
  readonly isLoading: () => boolean;
  readonly navigate: (target: string | URL, options?: NavigationOptions) => Promise<void>;
  readonly preload: (target: string | URL) => Promise<void>;
}): ClientApp {
  return {
    get currentURL() {
      return state.getActiveURL();
    },
    get loading() {
      return state.isLoading();
    },
    navigate: state.navigate,
    preload: state.preload,
  };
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
    get loading() {
      return state.clientApp.loading;
    },
    navigate: state.clientApp.navigate,
    preload: state.clientApp.preload,
  };
}

function wrapHydrationRootComments(target: Element): void {
  const ownerDocument = (
    target as { readonly ownerDocument?: { createComment(data: string): Comment } | null }
  ).ownerDocument;
  if (
    ownerDocument === null ||
    ownerDocument === undefined ||
    typeof ownerDocument.createComment !== "function" ||
    typeof target.insertBefore !== "function" ||
    typeof target.append !== "function"
  ) {
    return;
  }
  target.insertBefore(ownerDocument.createComment("["), target.firstChild);
  target.append(ownerDocument.createComment("]"));
}

function mountRootWithContexts(
  rootComponent: ViewComponent,
  target: Element,
  routeContext: RouteContext,
  clientApp: ClientApp,
  hydrationOptions?: { readonly intro?: boolean; readonly recover?: boolean },
): Record<string, unknown> {
  const context = new Map<unknown, unknown>([
    [ROUTE_CONTEXT_KEY, routeContext],
    [APP_CONTEXT_KEY, clientApp],
  ]);
  if (hydrationOptions !== undefined) {
    wrapHydrationRootComments(target);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Svelte 5 root router component conforms to hydrate()'s Component parameter at runtime
    return hydrate(rootComponent as unknown as Parameters<typeof hydrate>[0], {
      context,
      ...(hydrationOptions.intro === undefined ? {} : { intro: hydrationOptions.intro }),
      props: {},
      ...(hydrationOptions.recover === undefined ? {} : { recover: hydrationOptions.recover }),
      target,
    });
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Svelte 5 root router component conforms to mount()'s Component parameter at runtime
  return mount(rootComponent as unknown as Parameters<typeof mount>[0], {
    context,
    props: {},
    target,
  });
}

function createReactiveSnapshotStore(initialURL: URL): {
  readonly read: () => RouteSnapshot;
  readonly update: (matched: MatchedViewRoute | null, url: URL) => void;
} {
  const snapshotSignal = svelteState<RouteSnapshot>({
    match: null,
    parameters: {},
    url: initialURL,
  });
  return {
    read: () => get(snapshotSignal),
    update(matched, url) {
      set(snapshotSignal, {
        match: matched?.match ?? null,
        parameters: extractRouteParameters(matched?.match ?? null),
        url,
      });
    },
  };
}

function createMountSlot(
  target: Element,
  initialHydration?: { readonly intro?: boolean; readonly recover?: boolean },
): {
  readonly isMounted: () => boolean;
  readonly render: (
    entry: RenderedRouteEntry | null,
    routeContext: RouteContext,
    clientApp: ClientApp,
  ) => void;
  readonly setEntry: (entry: RenderedRouteEntry | null) => void;
  readonly unmountActive: () => Promise<void>;
} {
  const activeEntrySignal = svelteState<RenderedRouteEntry | null>(null);
  const rootComponent = createRootRouterComponent(() => get(activeEntrySignal));
  let hasHydratedInitial = initialHydration === undefined;
  let mountedInstance: Record<string, unknown> | null = null;
  return {
    isMounted: () => mountedInstance !== null,
    render(entry, routeContext, clientApp) {
      set(activeEntrySignal, entry);
      if (mountedInstance === null && entry !== null) {
        const hydration = hasHydratedInitial ? undefined : initialHydration;
        hasHydratedInitial = true;
        mountedInstance = mountRootWithContexts(
          rootComponent,
          target,
          routeContext,
          clientApp,
          hydration,
        );
      }
    },
    setEntry(entry) {
      set(activeEntrySignal, entry);
    },
    async unmountActive() {
      set(activeEntrySignal, null);
      if (mountedInstance !== null) {
        const previous = mountedInstance;
        mountedInstance = null;
        await unmount(previous);
      }
    },
  };
}

function createSpeculativeForkController(state: {
  readonly getActiveURL: () => URL;
  readonly getSnapshotHref: () => string;
  readonly isDisposed: () => boolean;
  readonly isMounted: () => boolean;
  readonly isNavigating: () => boolean;
  readonly setEntry: (entry: RenderedRouteEntry | null) => void;
  readonly updateSnapshot: (matched: MatchedViewRoute | null, url: URL) => void;
}): {
  readonly commitIfReady: (destinationHref: string) => Promise<boolean>;
  readonly commitTransition: (
    matched: MatchedViewRoute | null,
    destination: URL,
    entry: RenderedRouteEntry | null,
  ) => Promise<boolean>;
  readonly discard: () => void;
  readonly speculate: (
    matched: MatchedViewRoute,
    destination: URL,
    entry: RenderedRouteEntry | null,
  ) => void;
} {
  let pendingFork: PendingFork | null = null;

  const discard = (): void => {
    if (pendingFork !== null) {
      const stale = pendingFork;
      pendingFork = null;
      stale.fork.discard();
    }
  };

  return {
    async commitIfReady(destinationHref: string): Promise<boolean> {
      if (pendingFork === null || pendingFork.href !== destinationHref) {
        return false;
      }
      const readyFork = pendingFork;
      pendingFork = null;
      try {
        await readyFork.fork.commit();
        return state.getSnapshotHref() === destinationHref;
      } catch {
        return false;
      }
    },
    async commitTransition(matched, destination, entry): Promise<boolean> {
      if (!state.isMounted()) {
        return false;
      }
      discard();
      try {
        const transitionFork = fork(() => {
          state.updateSnapshot(matched, destination);
          state.setEntry(entry);
        });
        await transitionFork.commit();
        return state.getSnapshotHref() === destination.href;
      } catch {
        return false;
      }
    },
    discard,
    speculate(matched, destination, entry) {
      if (
        state.isDisposed() ||
        state.isNavigating() ||
        entry === null ||
        !state.isMounted() ||
        destination.href === state.getActiveURL().href
      ) {
        return;
      }
      if (pendingFork !== null && pendingFork.href === destination.href) {
        return;
      }
      discard();
      try {
        const speculativeFork = fork(() => {
          state.updateSnapshot(matched, destination);
          state.setEntry(entry);
        });
        pendingFork = { fork: speculativeFork, href: destination.href };
      } catch {
        // Speculative fork is best-effort; navigation will still render normally.
      }
    },
  };
}

function syncNavigationScroll(destinationURL: URL): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- optional browser DOM globals for fragment/top scrolling
  const browserWindow = globalThis as {
    readonly document?: {
      getElementById?(id: string): { scrollIntoView?(): void } | null;
    };
    scrollTo?(x: number, y: number): void;
  };
  if (destinationURL.hash.length > 1) {
    let fragmentId = destinationURL.hash.slice(1);
    try {
      fragmentId = decodeURIComponent(fragmentId);
    } catch {
      // Keep raw hash fragment if it contains invalid percent-encoding.
    }
    const anchorTarget = browserWindow.document?.getElementById?.(fragmentId);
    if (anchorTarget !== null && anchorTarget !== undefined) {
      anchorTarget.scrollIntoView?.();
      return;
    }
  }
  browserWindow.scrollTo?.(0, 0);
}

function createLocationRenderer(state: {
  readonly basePath: string;
  readonly clientApp: () => ClientApp;
  readonly forks: ReturnType<typeof createSpeculativeForkController>;
  readonly isDisposed: () => boolean;
  readonly mountSlot: ReturnType<typeof createMountSlot>;
  readonly notFound: ComponentInput | undefined;
  readonly onCommitURL: (url: URL) => void;
  readonly onStartNavigation: () => number;
  readonly isCurrentNavigation: (token: number) => boolean;
  readonly routeContext: RouteContext;
  readonly routeEntries: ReturnType<typeof createRouteEntryCache>;
  readonly scanViewport: () => void;
  readonly setLoading: (value: boolean) => void;
  readonly snapshots: ReturnType<typeof createReactiveSnapshotStore>;
  readonly viewRoutes: readonly ViewRoute[];
}): (destinationURL: URL, trackLoading?: boolean) => Promise<boolean> {
  return async (destinationURL, trackLoading = true) => {
    if (state.isDisposed()) {
      return false;
    }
    const token = state.onStartNavigation();
    if (trackLoading) {
      state.setLoading(true);
    }
    try {
      if (await state.forks.commitIfReady(destinationURL.href)) {
        if (state.isCurrentNavigation(token)) {
          state.onCommitURL(destinationURL);
          if (trackLoading) {
            syncNavigationScroll(destinationURL);
          }
          state.scanViewport();
          return true;
        }
        return false;
      }
      if (!state.isCurrentNavigation(token)) {
        return false;
      }
      state.forks.discard();
      const matched = matchViewRoute(state.viewRoutes, destinationURL, state.basePath);
      await renderMatchedView(matched, destinationURL, token, {
        isCurrent: state.isCurrentNavigation,
        mountEntry: async (entry) => {
          if (await state.forks.commitTransition(matched, destinationURL, entry)) {
            return;
          }
          if (!state.isCurrentNavigation(token)) {
            return;
          }
          state.snapshots.update(matched, destinationURL);
          state.mountSlot.render(entry, state.routeContext, state.clientApp());
        },
        notFound: state.notFound,
        resolveRouteEntry: state.routeEntries.resolve,
      });
      if (state.isCurrentNavigation(token)) {
        state.onCommitURL(destinationURL);
        if (trackLoading) {
          syncNavigationScroll(destinationURL);
        }
        state.scanViewport();
        return true;
      }
      return false;
    } finally {
      if (trackLoading && state.isCurrentNavigation(token)) {
        state.setLoading(false);
      }
    }
  };
}

function createPreloadController(state: {
  readonly basePath: string;
  readonly forks: ReturnType<typeof createSpeculativeForkController>;
  readonly getActiveURL: () => URL;
  readonly isDisposed: () => boolean;
  readonly routeEntries: ReturnType<typeof createRouteEntryCache>;
  readonly viewRoutes: readonly ViewRoute[];
}): { readonly clear: () => void; readonly preload: (target: string | URL) => Promise<void> } {
  let latestPreloadHref: string | null = null;
  const preloadRoute = createRoutePreloader(
    state.viewRoutes,
    state.basePath,
    state.getActiveURL,
    state.routeEntries.resolve,
    (matched, destination, entry) => {
      if (latestPreloadHref === destination.href) {
        state.forks.speculate(matched, destination, entry);
      }
    },
  );
  return {
    clear() {
      latestPreloadHref = null;
    },
    preload(target) {
      if (state.isDisposed()) {
        return Promise.resolve();
      }
      try {
        latestPreloadHref = (target instanceof URL ? target : new URL(target, state.getActiveURL()))
          .href;
      } catch {
        return Promise.resolve();
      }
      return preloadRoute(target);
    },
  };
}

function createInitialBrowserSetup(
  options: MountAppOptions,
  initialHydration?: { readonly intro?: boolean; readonly recover?: boolean },
) {
  const browser = resolveBrowserEnvironment();
  const basePath = normalizeBasePath(options.basePath);
  const viewRoutes: readonly ViewRoute[] = defineRouter(...options.routes).filter((route) =>
    isViewRoute(route),
  );
  const initialURL = new URL(browser.location.href);
  const snapshots = createReactiveSnapshotStore(initialURL);
  return {
    basePath,
    browser,
    initialURL,
    loadingSignal: svelteState(false),
    mountSlot: createMountSlot(options.target, initialHydration),
    routeContext: createBrowserRouteContext(snapshots.read),
    routeEntries: createRouteEntryCache(),
    snapshots,
    viewRoutes,
  };
}

async function bootBrowserApp(
  options: MountAppOptions,
  initialHydration?: { readonly intro?: boolean; readonly recover?: boolean },
): Promise<MountedApp> {
  const setup = createInitialBrowserSetup(options, initialHydration);
  let isDisposed = false;
  let navigationSequence = 0;
  let activeURL = setup.initialURL;
  const getActiveURL = (): URL => activeURL;
  const checkDisposed = (): boolean => isDisposed;
  const isLoading = (): boolean => get(setup.loadingSignal);
  const forks = createSpeculativeForkController({
    getActiveURL,
    getSnapshotHref: () => setup.snapshots.read().url.href,
    isDisposed: checkDisposed,
    isMounted: setup.mountSlot.isMounted,
    isNavigating: isLoading,
    setEntry: setup.mountSlot.setEntry,
    updateSnapshot: setup.snapshots.update,
  });
  const preloader = createPreloadController({
    basePath: setup.basePath,
    forks,
    getActiveURL,
    isDisposed: checkDisposed,
    routeEntries: setup.routeEntries,
    viewRoutes: setup.viewRoutes,
  });
  const renderLocation = createLocationRenderer({
    basePath: setup.basePath,
    clientApp: () => clientApp,
    forks,
    isCurrentNavigation: (token) => !isDisposed && token === navigationSequence,
    isDisposed: checkDisposed,
    mountSlot: setup.mountSlot,
    notFound: options.notFound,
    onCommitURL: (url) => {
      activeURL = url;
    },
    onStartNavigation: () => {
      navigationSequence += 1;
      preloader.clear();
      return navigationSequence;
    },
    routeContext: setup.routeContext,
    routeEntries: setup.routeEntries,
    scanViewport: () => {
      interactions.scanViewport();
    },
    setLoading: (value) => {
      set(setup.loadingSignal, value);
    },
    snapshots: setup.snapshots,
    viewRoutes: setup.viewRoutes,
  });
  const navigate = createNavigateHandler(
    setup.browser,
    checkDisposed,
    () => activeURL.origin,
    renderLocation,
  );
  const clientApp = createClientAppHandle({
    getActiveURL,
    isLoading,
    navigate,
    preload: preloader.preload,
  });
  const interactions = attachAppInteractions({
    basePath: setup.basePath,
    browser: setup.browser,
    defaultPreload: options.preload ?? "hover",
    getActiveURL,
    onNavigateLink: (url) => void navigate(url),
    onPopLocation: (url) => void renderLocation(url),
    onPreload: (url) => void clientApp.preload(url).catch(() => {}),
    shouldInterceptLinks: options.shouldInterceptLinks ?? true,
    target: options.target,
  });

  await mountInitialLocation(renderLocation, activeURL, interactions);

  return createMountedAppHandle({
    clientApp,
    dispose: async () => {
      if (!isDisposed) {
        isDisposed = true;
        navigationSequence += 1;
        forks.discard();
        interactions.detach();
        await setup.mountSlot.unmountActive();
      }
    },
    isDisposed: checkDisposed,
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- optional browser document global for hydration script lookup
  const globalScope = globalThis as {
    readonly document?: {
      querySelector(selector: string): { readonly textContent: string | null } | null;
    };
  };
  const globalDocument = globalScope.document;
  if (globalDocument === undefined || typeof globalDocument.querySelector !== "function") {
    return undefined;
  }
  const element = globalDocument.querySelector(`script[id=${JSON.stringify(scriptID)}]`);
  const rawText = element?.textContent;
  if (rawText === null || rawText === undefined || rawText.trim().length === 0) {
    return undefined;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- caller specifies expected JSON shape of serialized hydration payload
  return JSON.parse(rawText) as Data;
}
