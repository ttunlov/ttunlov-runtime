/**
 * Server-only `AsyncContext` scopes shared across `ttunlov:webapp/*`
 * (`getActiveAppFetch`/`runWithAppFetch` for in-process RPC dispatch, and
 * `isHotReloadScopeActive`/`runWithHotReloadScope` for `isHotReloadEnabled()`).
 *
 * @module
 * @internal
 */

/** Signature of an in-process Web Fetch dispatcher bound by `createWebApp` or `ttunlov:webapp/ssg`. */
export type AppFetchHandler = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const activeAppFetchVariable = /* #__PURE__ */ new AsyncContext.Variable<
  AppFetchHandler | undefined
>({
  defaultValue: undefined,
  name: "webappAppFetch",
});

const hotReloadScopeVariable = /* #__PURE__ */ new AsyncContext.Variable<boolean>({
  defaultValue: false,
  name: "webappHotReload",
});

/** Returns the active in-process `fetch` dispatcher, if executing inside a `WebApp` or SSG render. */
export function getActiveAppFetch(): AppFetchHandler | undefined {
  return activeAppFetchVariable.get();
}

/** Returns `true` when executing inside a server-side `hotReload` middleware or dev route scope. */
export function isHotReloadScopeActive(): boolean {
  return hotReloadScopeVariable.get() === true;
}

/** Runs `callback` with `appFetch` bound as the active in-process `fetch` dispatcher. */
export function runWithAppFetch<Result>(appFetch: AppFetchHandler, callback: () => Result): Result {
  return activeAppFetchVariable.run(appFetch, callback);
}

/** Runs `callback` inside an active server-side `hotReload` scope for `isHotReloadEnabled()`. */
export function runWithHotReloadScope<Result>(callback: () => Result): Result {
  return hotReloadScopeVariable.run(true, callback);
}
