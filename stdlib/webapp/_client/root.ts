/**
 * Internal Svelte 5 root router component for `ttunlov:webapp/client` that
 * preserves shared layout instances across client-side route transitions.
 *
 * @module
 * @internal
 */

import type { ViewComponent } from "ttunlov:webapp/svelte";
import { setContext } from "svelte";
import { pop, push, component as svelteComponent } from "svelte/internal/client";

import type { RenderedRouteEntry } from "ttunlov:webapp/_client/links";

type ClientComponentFunction = (anchor: unknown, props: Record<string, unknown>) => unknown;

function renderComponentWithContext(
  anchor: Node,
  component: ViewComponent,
  props: Record<string, unknown>,
  contextEntries: ReadonlyMap<unknown, unknown> | undefined,
): void {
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
    renderRouteLevel(anchor as Node, readActiveEntry, 0);
  };
  return RootRouter as unknown as ViewComponent;
}
