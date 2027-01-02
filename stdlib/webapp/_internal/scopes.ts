/**
 * Server-only `AsyncContext` scopes shared across `ttunlov:webapp/*`
 * (`getActiveAppFetch`/`runWithAppFetch` for in-process RPC dispatch, and
 * `isHotReloadScopeActive`/`runWithHotReloadScope` for `isHotReloadEnabled()`).
 *
 * @module ttunlov:webapp/_internal/scopes
 * @internal
 */

/** Signature of an in-process Web Fetch dispatcher bound by `createWebApp` or `ttunlov:webapp/ssg`. */
export type AppFetchHandler = (
  input: RequestInfo | URL,
  init?: Readonly<Omit<RequestInit, "headers">> & {
    readonly headers?:
      | Headers
      | Readonly<Record<string, string>>
      | readonly (readonly [string, string])[];
  },
) => Promise<Response>;

/** Captured RPC HTTP response recorded during SSR or `exportMPAWebApp()`. */
export interface CapturedRPCEntry {
  readonly body: string;
  readonly contentType: string;
  readonly key: string;
}

/** Callback invoked whenever an in-process server RPC call produces a cacheable response. */
export type RPCCaptureCallback = (entry: CapturedRPCEntry) => void;

/** Export-wide collector bound during `exportMPAWebApp()` to emit static RPC JSON files. */
export interface StaticRPCExportScope {
  readonly format?: "directory" | "file" | undefined;
  readonly recordEntry: (entry: CapturedRPCEntry) => void;
  readonly staticBasePath: string;
}

const activeAppFetchVariable = /* #__PURE__ */ new AsyncContext.Variable<
  AppFetchHandler | undefined
>({
  defaultValue: undefined,
  name: "webappAppFetch",
});

const activeRPCCaptureVariable = /* #__PURE__ */ new AsyncContext.Variable<
  RPCCaptureCallback | undefined
>({
  defaultValue: undefined,
  name: "webappRPCCapture",
});

const activeStaticRPCExportVariable = /* #__PURE__ */ new AsyncContext.Variable<
  StaticRPCExportScope | undefined
>({
  defaultValue: undefined,
  name: "webappStaticRPCExport",
});

const hotReloadScopeVariable = /* #__PURE__ */ new AsyncContext.Variable<boolean>({
  defaultValue: false,
  name: "webappHotReload",
});

/** Returns the active in-process `fetch` dispatcher, if executing inside a `WebApp` or SSG render. */
export function getActiveAppFetch(): AppFetchHandler | undefined {
  return activeAppFetchVariable.get();
}

/** Returns the active per-page RPC capture callback, if executing inside an MPA SSR render. */
export function getActiveRPCCapture(): RPCCaptureCallback | undefined {
  return activeRPCCaptureVariable.get();
}

/** Returns the active static RPC export collector, if executing inside `exportMPAWebApp()`. */
export function getActiveStaticRPCExport(): StaticRPCExportScope | undefined {
  return activeStaticRPCExportVariable.get();
}

/** Returns `true` when executing inside a server-side `hotReload` middleware or dev route scope. */
export function isHotReloadScopeActive(): boolean {
  return hotReloadScopeVariable.get() === true;
}

/** Runs `callback` with `appFetch` bound as the active in-process `fetch` dispatcher. */
export function runWithAppFetch<Result>(appFetch: AppFetchHandler, callback: () => Result): Result {
  return activeAppFetchVariable.run(appFetch, callback);
}

/** Runs `callback` with `recorder` bound to capture in-process RPC responses during SSR. */
export function runWithRPCCapture<Result>(
  recorder: RPCCaptureCallback,
  callback: () => Result,
): Result {
  return activeRPCCaptureVariable.run(recorder, callback);
}

/** Runs `callback` with `exportScope` bound to collect all RPC responses during `exportMPAWebApp()`. */
export function runWithStaticRPCExport<Result>(
  exportScope: StaticRPCExportScope,
  callback: () => Result,
): Result {
  return activeStaticRPCExportVariable.run(exportScope, callback);
}

/** Runs `callback` inside an active server-side `hotReload` scope for `isHotReloadEnabled()`. */
export function runWithHotReloadScope<Result>(callback: () => Result): Result {
  return hotReloadScopeVariable.run(true, callback);
}
