/**
 * Unit tests for isomorphic `ttunlov:webapp/svelte` route descriptors.
 */
import type { ViewComponent } from "ttunlov:webapp/svelte";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { defineEndpoint, defineGroup } from "ttunlov:webapp/router";
import {
  defineBoundary,
  defineLayout,
  defineView,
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
});
