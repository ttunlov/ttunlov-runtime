/**
 * Internal Svelte 5 root router component for `ttunlov:webapp/client` that
 * preserves shared layout instances across client-side route transitions.
 *
 * @module ttunlov:webapp/_client/root
 * @internal
 */

import type { RouteContext, ViewComponent } from "ttunlov:webapp/svelte";
import { setContext } from "svelte";
import { pop, push, component as svelteComponent } from "svelte/internal/client";

import type { BrowserWindowEnvironment, RenderedRouteEntry } from "ttunlov:webapp/_client/links";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

type ClientComponentFunction = (
  anchor: unknown,
  props: Readonly<Record<string, unknown>>,
) => unknown;

function renderComponentWithContext(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mounts Svelte component into caller-owned DOM anchor Node in place
  anchor: Node,
  component: ViewComponent,
  props: Readonly<Record<string, unknown>>,
  contextEntries: Readonly<ReadonlyMap<unknown, unknown>> | undefined,
): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Svelte 5 compiled client components are invoked directly with (anchor, props)
  const componentFunction = component as unknown as ClientComponentFunction;
  if (contextEntries === undefined || contextEntries.size === 0) {
    componentFunction(anchor, props);
    return;
  }
  push(props, true);
  try {
    for (const [key, value] of contextEntries) {
      setContext(key, value);
    }
    componentFunction(anchor, props);
  } finally {
    pop();
  }
}

function renderRouteLevel(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Svelte component() reconciles DOM sibling nodes anchored at Node in place
  anchor: Node,
  readActiveEntry: () => RenderedRouteEntry | null,
  depth: number,
): void {
  svelteComponent(
    anchor,
    () => {
      const entry = readActiveEntry();
      if (entry === null) {
        return null;
      }
      return entry.layouts[depth] ?? entry.view;
    },
    (branchAnchor, activeComponent) => {
      if (activeComponent === null) {
        return;
      }
      const entry = readActiveEntry();
      if (entry === null) {
        return;
      }
      const contextEntries = depth === 0 ? entry.contextEntries : undefined;
      if (depth < entry.layouts.length) {
        // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Svelte children snippet mounts into child DOM anchor Node in place
        const children = (childAnchor: Node): void => {
          renderRouteLevel(childAnchor, readActiveEntry, depth + 1);
        };
        renderComponentWithContext(branchAnchor, activeComponent, { children }, contextEntries);
        return;
      }
      renderComponentWithContext(branchAnchor, activeComponent, entry.props, contextEntries);
    },
  );
}

/** Creates a reactive root router component that preserves shared layouts across route transitions. */
export function createRootRouterComponent(
  readActiveEntry: () => RenderedRouteEntry | null,
): ViewComponent {
  const RootRouter: ClientComponentFunction = (anchor) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Svelte 5 internal client passes a DOM anchor Node
    renderRouteLevel(anchor as Node, readActiveEntry, 0);
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- exposes the internal RootRouter function as a ViewComponent
  return RootRouter as unknown as ViewComponent;
}

/** Validates and returns the browser `window` environment required by `mountApp()` / `hydrateApp()`. */
export function resolveBrowserEnvironment(): BrowserWindowEnvironment {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- runtime guards below verify location, history, and listener methods on globalThis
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- all required BrowserWindowEnvironment fields were verified above
  return candidate as BrowserWindowEnvironment;
}

/** Creates a reactive `RouteContext` view backed by a snapshot reader. */
export function createBrowserRouteContext(
  readSnapshot: () => {
    readonly match: RouteContext["match"];
    readonly parameters: Readonly<Record<string, string>>;
    readonly url: URL;
  },
): RouteContext {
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

/** Performs initial route render and detaches interaction listeners if it throws. */
export async function mountInitialLocation(
  renderLocation: (destinationURL: URL, trackLoading?: boolean) => Promise<boolean>,
  initialURL: URL,
  interactions: { readonly detach: () => void },
): Promise<void> {
  try {
    await renderLocation(initialURL, false);
  } catch (thrownError: unknown) {
    interactions.detach();
    throw thrownError;
  }
}
