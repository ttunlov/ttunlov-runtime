import { UnsupportedPlatformError } from "ttunlov:shared/errors";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { getAppContext, hydrateApp, mountApp, readHydrationData } from "ttunlov:webapp/client";
import { defineLayout, defineView } from "ttunlov:webapp/svelte";

interface MockListenerMap {
  readonly listeners: Readonly<
    ReadonlyMap<string, Readonly<ReadonlySet<(event: Readonly<Event>) => void>>>
  >;
  readonly addEventListener: (type: string, listener: (event: Readonly<Event>) => void) => void;
  readonly dispatch: (type: string, event: Readonly<Record<string, unknown>>) => void;
  readonly removeEventListener: (type: string, listener: (event: Readonly<Event>) => void) => void;
}

function createMockEventTarget(): MockListenerMap {
  const listeners = new Map<string, Set<(event: Readonly<Event>) => void>>();
  return {
    addEventListener(type, listener) {
      let bucket = listeners.get(type);
      if (bucket === undefined) {
        bucket = new Set();
        listeners.set(type, bucket);
      }
      bucket.add(listener);
    },
    dispatch(type, event) {
      const bucket = listeners.get(type);
      if (bucket === undefined) {
        return;
      }
      for (const listener of bucket) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- mock Event stub for non-DOM test environment
        listener({ type, ...event } as unknown as Readonly<Event>);
      }
    },
    listeners,
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
  };
}

function createMockElement(properties: Readonly<Record<string, unknown>> = {}): Element {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- mock Element stub for non-DOM test environment
  return properties as unknown as Element;
}

function createMockAnchor(
  href: string,
  options: {
    readonly dataset?: Readonly<Record<string, string>>;
    readonly parentElement?: { readonly dataset?: Readonly<Record<string, string>> };
  } = {},
): Element {
  const attributes = new Map<string, string>([["href", href]]);
  return createMockElement({
    dataset: options.dataset ?? {},
    getAttribute: (name: string) => attributes.get(name) ?? null,
    hasAttribute: (name: string) => attributes.has(name),
    parentElement: options.parentElement ?? null,
    tagName: "A",
  });
}

async function withMockBrowserEnvironment(
  initialHref: string,
  run: (documentTarget: MockListenerMap) => Promise<void>,
): Promise<void> {
  const root = globalThis as Record<string, unknown>;
  const previousLocation = root["location"];
  const previousHistory = root["history"];
  const previousAddEventListener = root["addEventListener"];
  const previousRemoveEventListener = root["removeEventListener"];
  const previousDocument = root["document"];

  const windowTarget = createMockEventTarget();
  const documentTarget = createMockEventTarget();
  let currentHref = initialHref;

  root["location"] = {
    get href(): string {
      return currentHref;
    },
  };
  root["history"] = {
    pushState(_data: unknown, _unused: string, url?: string | URL | null): void {
      if (url !== undefined && url !== null) {
        currentHref = typeof url === "string" ? url : url.href;
      }
    },
    replaceState(_data: unknown, _unused: string, url?: string | URL | null): void {
      if (url !== undefined && url !== null) {
        currentHref = typeof url === "string" ? url : url.href;
      }
    },
  };
  root["addEventListener"] = windowTarget.addEventListener;
  root["removeEventListener"] = windowTarget.removeEventListener;
  root["document"] = documentTarget;

  try {
    await run(documentTarget);
  } finally {
    root["location"] = previousLocation;
    root["history"] = previousHistory;
    root["addEventListener"] = previousAddEventListener;
    root["removeEventListener"] = previousRemoveEventListener;
    root["document"] = previousDocument;
  }
}

function waitMilliseconds(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

describe("ttunlov:webapp/client", () => {
  test("getAppContext throws outside a Svelte component initialization scope", () => {
    expect(() => getAppContext()).toThrow();
  });

  test("mountApp and hydrateApp throw UnsupportedPlatformError outside a browser environment", async () => {
    const fakeTarget = createMockElement();
    await expect(
      mountApp({
        routes: [defineView("/", () => null)],
        target: fakeTarget,
      }),
    ).rejects.toThrow(UnsupportedPlatformError);

    await expect(
      hydrateApp({
        routes: [defineView("/", () => null)],
        target: fakeTarget,
      }),
    ).rejects.toThrow(UnsupportedPlatformError);
  });

  test("readHydrationData returns undefined when no browser document is present", () => {
    expect(readHydrationData()).toBeUndefined();
  });

  test("preload warms lazy layouts and views, deduplicates calls, and retries after failure", async () => {
    await withMockBrowserEnvironment("https://example.test/", async () => {
      let layoutLoads = 0;
      let settingsLoads = 0;
      let flakyLoads = 0;

      const routes = defineLayout(
        () => {
          layoutLoads += 1;
          return null;
        },
        defineView("/", () => null),
        defineView("/settings", () => {
          settingsLoads += 1;
          return null;
        }),
        defineView("/flaky", () => {
          flakyLoads += 1;
          if (flakyLoads === 1) {
            return Promise.reject(new Error("transient network error"));
          }
          return null;
        }),
      );

      await using app = await mountApp({
        preload: "off",
        routes,
        target: createMockElement(),
      });

      const initialLayoutLoads = layoutLoads;
      await Promise.all([app.preload("/settings"), app.preload("/settings")]);
      expect(settingsLoads).toBe(1);
      expect(layoutLoads).toBe(initialLayoutLoads + 1);

      // Cross-origin and unmatched URLs are no-ops.
      await app.preload("https://other.test/settings");
      await app.preload("/does-not-exist");
      expect(settingsLoads).toBe(1);

      // Failed preload is evicted so subsequent attempts retry.
      await expect(app.preload("/flaky")).rejects.toThrow("transient network error");
      await app.preload("/flaky");
      expect(flakyLoads).toBe(2);
    });
  });

  test("speculative link preloading respects hover, press, off, and data-ttunlov-preload overrides", async () => {
    await withMockBrowserEnvironment("https://example.test/", async (documentTarget) => {
      let docsLoads = 0;
      let reportsLoads = 0;
      let adminLoads = 0;

      const routes = [
        defineView("/", () => null),
        defineView("/docs", () => {
          docsLoads += 1;
          return null;
        }),
        defineView("/reports", () => {
          reportsLoads += 1;
          return null;
        }),
        defineView("/admin", () => {
          adminLoads += 1;
          return null;
        }),
      ];

      await using app = await mountApp({
        preload: "hover",
        routes,
        target: createMockElement(),
      });

      const docsAnchor = createMockAnchor("/docs");
      const reportsAnchor = createMockAnchor("/reports", {
        parentElement: { dataset: { ttunlovPreload: "press" } },
      });
      const adminAnchor = createMockAnchor("/admin", {
        dataset: { ttunlovPreload: "off" },
      });
      const reloadAnchor = createMockAnchor("/admin", {
        dataset: { ttunlovReload: "" },
      });

      // Touch pointerover does not trigger hover preloading; mouse pointerover is debounced and cancelled on pointerout.
      documentTarget.dispatch("pointerover", { pointerType: "touch", target: docsAnchor });
      expect(docsLoads).toBe(0);
      documentTarget.dispatch("pointerover", { pointerType: "mouse", target: docsAnchor });
      documentTarget.dispatch("pointerout", { pointerType: "mouse", target: docsAnchor });
      await waitMilliseconds(40);
      expect(docsLoads).toBe(0);
      documentTarget.dispatch("pointerover", { pointerType: "mouse", target: docsAnchor });
      expect(docsLoads).toBe(0);
      await waitMilliseconds(40);
      expect(docsLoads).toBe(1);

      // Inherited `press` ignores pointerover and warms on pointerdown.
      documentTarget.dispatch("pointerover", { pointerType: "mouse", target: reportsAnchor });
      expect(reportsLoads).toBe(0);
      documentTarget.dispatch("pointerdown", { pointerType: "mouse", target: reportsAnchor });
      expect(reportsLoads).toBe(1);

      // `off` and `data-ttunlov-reload` never preload.
      documentTarget.dispatch("pointerover", { pointerType: "mouse", target: adminAnchor });
      documentTarget.dispatch("pointerdown", { pointerType: "mouse", target: adminAnchor });
      documentTarget.dispatch("pointerover", { pointerType: "mouse", target: reloadAnchor });
      expect(adminLoads).toBe(0);

      await app[Symbol.asyncDispose]();
      expect(documentTarget.listeners.get("pointerover")?.size ?? 0).toBe(0);
      expect(documentTarget.listeners.get("pointerdown")?.size ?? 0).toBe(0);
    });
  });

  test("ClientApp.loading toggles true while navigating and resets to false once settled", async () => {
    await withMockBrowserEnvironment("https://example.test/", async () => {
      let releaseSlowRoute: (() => void) | undefined;
      const slowRouteGate = new Promise<void>((resolve) => {
        releaseSlowRoute = resolve;
      });

      const routes = [
        defineView("/", () => null),
        defineView("/slow", async () => {
          await slowRouteGate;
          return null;
        }),
      ];

      await using app = await mountApp({
        preload: "off",
        routes,
        target: createMockElement(),
      });

      expect(app.loading).toBe(false);
      const navigation = app.navigate("/slow");
      expect(app.loading).toBe(true);
      releaseSlowRoute?.();
      await navigation;
      expect(app.loading).toBe(false);
      expect(app.currentURL.pathname).toBe("/slow");
    });
  });
});
