/**
 * `ttunlov:webapp/jinja2`: First-class Jinja2 HTML template routing and
 * rendering (`createTemplateEnvironmentMiddleware`, `defineTemplate`,
 * `getTemplateEnvironment`, `renderTemplate`) with automatic HTML
 * auto-escaping, CSP nonce injection, and `ttunlov:webapp/ssg` /
 * `ttunlov:webapp/mpa` compatibility.
 *
 * @module
 */

import type { Jinja2Environment, Jinja2Template } from "ttunlov:text/jinja2";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { RequestContext } from "ttunlov:webapp/request";
import type { Route } from "ttunlov:webapp/router";
import { HTTP_METHOD } from "ttunlov:net/_http/types";
import { render as renderJinja2 } from "ttunlov:text/jinja2";
import { createUTF8HTMLResponse } from "ttunlov:webapp/_internal/shared";
import { defineEndpoint } from "ttunlov:webapp/router";
import { getCSPNonce } from "ttunlov:webapp/security";

/**
 * HTTP response options accepted by `renderTemplate()` and `defineTemplate()`.
 *
 * @example
 * ```ts
 * import type { RenderTemplateOptions } from "ttunlov:webapp/jinja2";
 *
 * const options: RenderTemplateOptions = {
 *   headers: { "Cache-Control": "no-store" },
 *   status: 200,
 * };
 * console.log(options.status);
 * ```
 */
export interface RenderTemplateOptions {
  /** Additional HTTP response headers merged onto the rendered HTML response. */
  readonly headers?:
    | Headers
    | Readonly<Record<string, string>>
    | readonly (readonly [string, string])[];
  /**
   * HTTP status code for the rendered response.
   *
   * @default `200`
   */
  readonly status?: number;
}

/**
 * Per-request callback resolving template context variables for
 * `defineTemplate()`.
 *
 * @example
 * ```ts
 * import type { TemplateDataResolver } from "ttunlov:webapp/jinja2";
 *
 * const loadUser: TemplateDataResolver<"/users/:id"> = ({ parameters }) => ({
 *   userID: parameters.id,
 * });
 * console.log(typeof loadUser);
 * ```
 */
export type TemplateDataResolver<Path extends string = string> = (
  context: RequestContext<Path>,
) => Promise<Readonly<Record<string, unknown>>> | Readonly<Record<string, unknown>>;

/**
 * Jinja2 template source accepted by `renderTemplate()` and `defineTemplate()`:
 * either a compiled `Jinja2Template`, a template name registered in the active
 * `Jinja2Environment`, or an inline Jinja2 template string.
 *
 * @example
 * ```ts
 * import type { TemplateInput } from "ttunlov:webapp/jinja2";
 *
 * const source: TemplateInput = "<h1>Hello {{ name }}</h1>";
 * console.log(source);
 * ```
 */
export type TemplateInput = string | Jinja2Template;

const templateEnvironmentVariable = new AsyncContext.Variable<Jinja2Environment | undefined>({
  defaultValue: undefined,
  name: "jinja2TemplateEnvironment",
});

function renderTemplateHTML(
  template: TemplateInput,
  data: Readonly<Record<string, unknown>>,
): string {
  const activeNonce = getCSPNonce();
  const mergedData: Record<string, unknown> =
    activeNonce === undefined || "cspNonce" in data
      ? { ...data }
      : { cspNonce: activeNonce, ...data };

  if (typeof template !== "string") {
    return template.render(mergedData);
  }

  const activeEnvironment = templateEnvironmentVariable.get();
  if (activeEnvironment !== undefined && activeEnvironment.hasTemplate(template)) {
    return activeEnvironment.render(template, mergedData);
  }

  return renderJinja2(template, mergedData, { autoEscape: true });
}

/**
 * Creates endpoint middleware that binds a reusable `Jinja2Environment` into
 * `AsyncContext` (accessible via `getTemplateEnvironment()`), enabling
 * `defineTemplate()` and `renderTemplate()` to resolve named templates with
 * `{% extends %}` and `{% include %}`.
 *
 * @param environment Reusable `Jinja2Environment` created via `createEnvironment()`.
 * @returns Composable endpoint middleware.
 *
 * @example
 * ```ts
 * import { createEnvironment } from "ttunlov:text/jinja2";
 * import { createTemplateEnvironmentMiddleware, defineTemplate } from "ttunlov:webapp/jinja2";
 * import { createWebApp } from "ttunlov:webapp/server";
 *
 * using templates = createEnvironment({
 *   autoEscape: true,
 *   templates: { "home.html": "<h1>{{ title }}</h1>" },
 * });
 * const app = createWebApp({
 *   middleware: [createTemplateEnvironmentMiddleware(templates)],
 *   router: [defineTemplate("/", "home.html", { title: "Home" })],
 * });
 * console.log(typeof app.fetch);
 * ```
 */
export function createTemplateEnvironmentMiddleware(environment: Jinja2Environment): Middleware {
  return (callback) => {
    return (context) => {
      return templateEnvironmentVariable.run(environment, () => callback(context));
    };
  };
}

/**
 * Defines a `GET`/`HEAD` route that renders a Jinja2 template (compiled
 * `Jinja2Template`, named template in the active `Jinja2Environment`, or inline
 * template string) into an HTML `Response`.
 *
 * Automatically exposes `cspNonce` when `createCSPMiddleware` is active and
 * composes cleanly with `withSSG()`, `exportSSGWebApp()`, `withMPA()`, and
 * `withLiveReload`.
 *
 * @param path Pathname pattern (for example `"/posts/:slug"`).
 * @param template Compiled `Jinja2Template`, registered template name, or inline template string.
 * @param data Optional static template variables or per-request async resolver callback.
 * @param options Optional HTTP `status` and extra `headers`.
 * @returns Compiled `Route` entry.
 *
 * @example
 * ```ts
 * import { defineTemplate } from "ttunlov:webapp/jinja2";
 *
 * const route = defineTemplate(
 *   "/hello/:name",
 *   "<h1>Hello {{ name }}</h1>",
 *   ({ parameters }) => ({ name: parameters.name }),
 * );
 * console.log(route.path);
 * ```
 */
export function defineTemplate<const Path extends string>(
  path: Path,
  template: TemplateInput,
  data?: Readonly<Record<string, unknown>> | TemplateDataResolver<Path>,
  options: RenderTemplateOptions = {},
): Route<Path> {
  return defineEndpoint(path, async (context): Promise<Response | undefined> => {
    const method = context.request.method;
    if (method !== HTTP_METHOD.get && method !== HTTP_METHOD.head) {
      return undefined;
    }

    const resolvedData = typeof data === "function" ? await data(context) : (data ?? {});
    const html = renderTemplateHTML(template, resolvedData);
    return createUTF8HTMLResponse(html, {
      ...(options.headers === undefined ? {} : { headers: options.headers }),
      isHead: method === HTTP_METHOD.head,
      ...(options.status === undefined ? {} : { status: options.status }),
    });
  });
}

/**
 * Returns the active `Jinja2Environment` bound by
 * `createTemplateEnvironmentMiddleware()`, or `undefined` when none is active.
 *
 * @returns Active `Jinja2Environment`, or `undefined`.
 *
 * @example
 * ```ts
 * import { getTemplateEnvironment } from "ttunlov:webapp/jinja2";
 *
 * const environment = getTemplateEnvironment();
 * console.log(environment);
 * ```
 */
export function getTemplateEnvironment(): Jinja2Environment | undefined {
  return templateEnvironmentVariable.get();
}

/**
 * Renders a Jinja2 template (compiled `Jinja2Template`, named template in the
 * active `Jinja2Environment`, or inline template string with HTML
 * auto-escaping) into an HTML `Response`.
 *
 * Ideal for `createWebApp({ onNotFound, onError })` handlers and re-rendering
 * forms with validation errors on `POST` endpoints.
 *
 * @param template Compiled `Jinja2Template`, registered template name, or inline template string.
 * @param data Optional template context variables.
 * @param options Optional HTTP `status` and extra `headers`.
 * @returns Rendered HTML `Response`.
 *
 * @example
 * ```ts
 * import { renderTemplate } from "ttunlov:webapp/jinja2";
 *
 * const response = renderTemplate("<h1>{{ title }}</h1>", { title: "Not Found" }, { status: 404 });
 * console.log(response.status);
 * ```
 */
export function renderTemplate(
  template: TemplateInput,
  data: Readonly<Record<string, unknown>> = {},
  options: RenderTemplateOptions = {},
): Response {
  const html = renderTemplateHTML(template, data);
  return createUTF8HTMLResponse(html, {
    ...(options.headers === undefined ? {} : { headers: options.headers }),
    ...(options.status === undefined ? {} : { status: options.status }),
  });
}
