/**
 * Unit tests for isomorphic `ttunlov:webapp/svelte` route descriptors.
 */
import type { ViewComponent } from "ttunlov:webapp/svelte";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { defineEndpoint, defineGroup } from "ttunlov:webapp/router";
import {
  defineBoundary,
  defineContext,
  defineLayout,
  defineView,
  getRouteContext,
  isViewRoute,
  resolveComponentInput,
} from "ttunlov:webapp/svelte";

describe("ttunlov:webapp/svelte", () => {
  test("defineView, defineLayout, and defineBoundary build browser-safe ViewRoute chains", () => {
    const OuterLayout = ((
      _renderer: unknown,
      _props: unknown,
    ): void => {}) as unknown as ViewComponent;
    const InnerLayout = ((
      _renderer: unknown,
      _props: unknown,
    ): void => {}) as unknown as ViewComponent;
    const ErrorBoundary = ((
      _renderer: unknown,
      _props: unknown,
    ): void => {}) as unknown as ViewComponent;
    const PageView = ((
      _renderer: unknown,
      _props: unknown,
    ): void => {}) as unknown as ViewComponent;

    const routes = defineBoundary(
      ErrorBoundary,
      defineLayout(
        OuterLayout,
        defineGroup(
          "/pages",
          defineLayout(() => InnerLayout, defineView("/hello", PageView, { lang: "es" })),
        ),
        defineEndpoint("/api/ping", () => new Response("pong")),
      ),
    );

    expect(routes).toHaveLength(2);
    const viewRoute = routes[0];
    const endpointRoute = routes[1];
    expect(viewRoute !== undefined && isViewRoute(viewRoute)).toBe(true);
    expect(endpointRoute !== undefined && isViewRoute(endpointRoute)).toBe(false);

    if (viewRoute !== undefined && isViewRoute(viewRoute)) {
      expect(viewRoute.path).toBe("/pages/hello");
      expect(viewRoute.lang).toBe("es");
      expect(viewRoute.layouts).toHaveLength(2);
      expect(viewRoute.boundaries).toEqual([ErrorBoundary]);
    }
  });

  test("resolveComponentInput unwraps direct, module, and lazy components", async () => {
    const SampleView = ((
      _renderer: unknown,
      _props: unknown,
    ): void => {}) as unknown as ViewComponent;

    expect(await resolveComponentInput(SampleView)).toBe(SampleView);
    expect(await resolveComponentInput({ default: SampleView })).toBe(SampleView);
    expect(await resolveComponentInput(() => Promise.resolve({ default: SampleView }))).toBe(
      SampleView,
    );
    expect(await resolveComponentInput(() => null)).toBeNull();
    await assertRejects(
      () => resolveComponentInput((() => ({ notDefault: true })) as unknown as ViewComponent),
      TypeError,
    );
  });

  test("defineContext attaches Svelte context entries with innermost precedence", () => {
    const PageView = ((
      _renderer: unknown,
      _props: unknown,
    ): void => {}) as unknown as ViewComponent;
    const THEME_KEY = Symbol("theme");
    const LOCALE_KEY = Symbol("locale");

    const routes = defineContext(
      THEME_KEY,
      "light",
      defineContext(
        LOCALE_KEY,
        "en",
        defineContext(THEME_KEY, "dark", defineView("/docs", PageView)),
      ),
      defineEndpoint("/health", () => new Response("ok")),
    );

    const viewRoute = routes[0];
    expect(viewRoute !== undefined && isViewRoute(viewRoute)).toBe(true);
    if (viewRoute !== undefined && isViewRoute(viewRoute)) {
      expect(viewRoute.context.get(THEME_KEY)).toBe("dark");
      expect(viewRoute.context.get(LOCALE_KEY)).toBe("en");
    }
  });

  test("getRouteContext throws outside a rendered or mounted Svelte component tree", () => {
    expect(() => getRouteContext()).toThrow();
  });
});
