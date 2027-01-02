/** Jinja2 environment lifecycle, compiled template handles, and one-shot rendering helpers.
 *
 * @module ttunlov:text/_jinja2/environment
 * @internal
 */
import type { Disposable } from "ttunlov:shared/types";
import {
  createEnvironmentState,
  renderCompiledTemplate,
  renderTemplateByName,
  renderTemplateString,
} from "ttunlov:text/_jinja2/evaluator";
import { compileTemplate } from "ttunlov:text/_jinja2/parser";
import { SINGLE_TEMPLATE_NAME } from "ttunlov:text/_jinja2/types";

/**
 * Custom function callable from Jinja2 template expressions.
 *
 * @example
 * ```ts
 * import type { Jinja2Function } from "ttunlov:text/jinja2";
 *
 * const add: Jinja2Function = (left, right) => Number(left) + Number(right);
 * ```
 */
export type Jinja2Function = (...args: readonly unknown[]) => unknown;

/**
 * Custom filter usable with the Jinja2 pipe operator (`|`).
 *
 * @example
 * ```ts
 * import type { Jinja2Filter } from "ttunlov:text/jinja2";
 *
 * const shout: Jinja2Filter = (input) => String(input).toUpperCase();
 * ```
 */
export type Jinja2Filter = (value: unknown, ...args: readonly unknown[]) => unknown;

/**
 * Configuration dictionary accepted by `createTemplate()` and `render()`.
 *
 * @example
 * ```ts
 * import type { Jinja2TemplateOptions } from "ttunlov:text/jinja2";
 *
 * const options: Jinja2TemplateOptions = { autoEscape: true };
 * ```
 */
export interface Jinja2TemplateOptions {
  /**
   * Enable HTML auto-escaping for rendered expressions.
   *
   * @default `false`
   */
  readonly autoEscape?: boolean;
  /**
   * Custom filters usable with the `|` pipe operator.
   *
   * @default `{}`
   */
  readonly filters?: Readonly<Record<string, Jinja2Filter>>;
  /**
   * Custom functions callable in template expressions.
   *
   * @default `{}`
   */
  readonly functions?: Readonly<Record<string, Jinja2Function>>;
}

/**
 * Configuration dictionary accepted by `createEnvironment()`.
 *
 * @example
 * ```ts
 * import type { Jinja2EnvironmentOptions } from "ttunlov:text/jinja2";
 *
 * const options: Jinja2EnvironmentOptions = {
 *   autoEscape: true,
 *   templates: { "greeting.html": "<p>Hello {{ name }}</p>" },
 * };
 * ```
 */
export interface Jinja2EnvironmentOptions extends Jinja2TemplateOptions {
  /**
   * Initial named templates keyed by template name.
   *
   * @default `{}`
   */
  readonly templates?: Readonly<Record<string, string>>;
}

/**
 * Reusable Jinja2 template environment supporting named templates,
 * `{% extends %}`, `{% include %}`, and custom functions and filters.
 *
 * @example
 * ```ts
 * import type { Jinja2Environment } from "ttunlov:text/jinja2";
 * import { createEnvironment } from "ttunlov:text/jinja2";
 *
 * using environment: Jinja2Environment = createEnvironment({ autoEscape: true });
 * environment.setTemplate("hello.txt", "Hello {{ name }}!");
 * console.log(environment.render("hello.txt", { name: "Ada" }));
 * ```
 */
export interface Jinja2Environment extends Disposable {
  /** Whether HTML auto-escaping is enabled for this environment. */
  readonly autoEscape: boolean;
  /** `true` after this environment has been disposed. */
  readonly disposed: boolean;
  /** Evaluates to `"Jinja2Environment"`. */
  readonly [Symbol.toStringTag]: string;
  /**
   * Removes a named template from this environment.
   *
   * @param name Registered template name.
   * @returns `true` if a template was removed, otherwise `false`.
   */
  readonly deleteTemplate: (name: string) => boolean;
  /**
   * Returns `true` if a template with `name` is registered in this environment.
   *
   * @param name Template name to check.
   * @returns `true` when the template exists.
   */
  readonly hasTemplate: (name: string) => boolean;
  /**
   * Renders a registered named template with `context`.
   *
   * @param name Registered template name.
   * @param context Optional template variable mapping.
   * @returns Rendered output string.
   */
  readonly render: (name: string, context?: Readonly<Record<string, unknown>>) => string;
  /**
   * Renders an inline template string using this environment's templates, functions, and filters.
   *
   * @param source Inline template source string.
   * @param context Optional template variable mapping.
   * @returns Rendered output string.
   */
  readonly renderString: (source: string, context?: Readonly<Record<string, unknown>>) => string;
  /**
   * Registers or replaces a custom filter usable with `| name` in templates.
   *
   * @param name Filter identifier.
   * @param handler Filter callback function.
   */
  readonly setFilter: (name: string, handler: Jinja2Filter) => void;
  /**
   * Registers or replaces a custom function callable from templates.
   *
   * @param name Function identifier.
   * @param handler Function callback.
   */
  readonly setFunction: (name: string, handler: Jinja2Function) => void;
  /**
   * Adds or replaces a named template in this environment.
   *
   * @param name Template name.
   * @param source Template source string.
   */
  readonly setTemplate: (name: string, source: string) => void;
  /** Releases this environment and its compiled templates and callbacks. */
  readonly [Symbol.dispose]: () => void;
}

/**
 * Compiled, reusable single-source Jinja2 template.
 *
 * @example
 * ```ts
 * import type { Jinja2Template } from "ttunlov:text/jinja2";
 * import { createTemplate } from "ttunlov:text/jinja2";
 *
 * using template: Jinja2Template = createTemplate("Hello {{ name }}!");
 * console.log(template.render({ name: "Ada" }));
 * ```
 */
export interface Jinja2Template extends Disposable {
  /** Whether HTML auto-escaping is enabled for this template. */
  readonly autoEscape: boolean;
  /** `true` after this template has been disposed. */
  readonly disposed: boolean;
  /** Original template source string. */
  readonly source: string;
  /** Evaluates to `"Jinja2Template"`. */
  readonly [Symbol.toStringTag]: string;
  /**
   * Renders the compiled template with `context`.
   *
   * @param context Optional template variable mapping.
   * @returns Rendered output string.
   */
  readonly render: (context?: Readonly<Record<string, unknown>>) => string;
  /** Releases the compiled template and its registered callbacks. */
  readonly [Symbol.dispose]: () => void;
}

/**
 * Creates a reusable `Jinja2Environment` with optional initial templates, HTML
 * auto-escaping, and custom functions and filters.
 *
 * @param options Optional environment configuration dictionary.
 * @returns Disposable `Jinja2Environment` handle.
 * @throws `SyntaxError` When any template in `options.templates` contains invalid Jinja2 syntax.
 * @throws `TypeError` When any initial template source is not a string or any handler is not a function.
 *
 * @example
 * ```ts
 * import { createEnvironment } from "ttunlov:text/jinja2";
 *
 * using env = createEnvironment({
 *   autoEscape: true,
 *   templates: {
 *     "base.html": "<h1>{% block title %}{% endblock %}</h1>{% block body %}{% endblock %}",
 *     "page.html":
 *       '{% extends "base.html" %}{% block title %}{{ title | slugify }}{% endblock %}{% block body %}{{ add(2, 3) }}{% endblock %}',
 *   },
 *   filters: {
 *     slugify(value) {
 *       return String(value).toLowerCase().replace(/\s+/g, "-");
 *     },
 *   },
 *   functions: {
 *     add(a, b) {
 *       return Number(a) + Number(b);
 *     },
 *   },
 * });
 *
 * console.log(env.render("page.html", { title: "Hello World" }));
 * ```
 */
export function createEnvironment(options?: Jinja2EnvironmentOptions): Jinja2Environment {
  const autoEscape = options?.autoEscape ?? false;
  const state = createEnvironmentState(autoEscape, options);
  let isDisposed = false;

  function ensureOpen(): void {
    if (isDisposed) {
      throw new TypeError("Jinja2Environment has been disposed");
    }
  }

  return {
    get [Symbol.toStringTag](): string {
      return "Jinja2Environment";
    },
    get autoEscape(): boolean {
      return autoEscape;
    },
    get disposed(): boolean {
      return isDisposed;
    },
    deleteTemplate(name: string): boolean {
      ensureOpen();
      return state.templates.delete(name);
    },
    hasTemplate(name: string): boolean {
      ensureOpen();
      return state.templates.has(name);
    },
    render(name: string, context?: Readonly<Record<string, unknown>>): string {
      ensureOpen();
      return renderTemplateByName(name, state, context);
    },
    renderString(source: string, context?: Readonly<Record<string, unknown>>): string {
      ensureOpen();
      return renderTemplateString(source, state, context);
    },
    setFilter(name: string, handler: Jinja2Filter): void {
      ensureOpen();
      if (typeof handler !== "function") {
        throw new TypeError(`Jinja2 filter '${name}' must be a function`);
      }
      state.filters.set(name, handler);
    },
    setFunction(name: string, handler: Jinja2Function): void {
      ensureOpen();
      if (typeof handler !== "function") {
        throw new TypeError(`Jinja2 function '${name}' must be a function`);
      }
      state.functions.set(name, handler);
    },
    setTemplate(name: string, source: string): void {
      ensureOpen();
      const templateName = name;
      const compiled = compileTemplate(source);
      state.templates.set(templateName, compiled);
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      state.templates.clear();
      state.functions.clear();
      state.filters.clear();
    },
  };
}

/**
 * Compiles a single-source Jinja2 template string into a reusable
 * `Jinja2Template` handle.
 *
 * Compiles and validates `source` upfront so repeated `render()` calls reuse
 * the compiled template without re-parsing.
 *
 * @param source Jinja2 template source string.
 * @param options Optional auto-escaping, functions, and filters.
 * @returns Disposable `Jinja2Template` handle.
 * @throws `SyntaxError` When `source` contains invalid Jinja2 syntax.
 * @throws `TypeError` When any custom function or filter handler is not a function.
 *
 * @example
 * ```ts
 * import { createTemplate } from "ttunlov:text/jinja2";
 *
 * using greeting = createTemplate("Hello {{ name | upper }}!", {
 *   autoEscape: true,
 * });
 *
 * console.log(greeting.render({ name: "Ada" }));
 * console.log(greeting.render({ name: "Grace" }));
 * ```
 */
export function createTemplate(source: string, options?: Jinja2TemplateOptions): Jinja2Template {
  const templateSource = source;
  const environment = createEnvironment({
    ...options,
    templates: {
      [SINGLE_TEMPLATE_NAME]: templateSource,
    },
  });

  return {
    get [Symbol.toStringTag](): string {
      return "Jinja2Template";
    },
    get autoEscape(): boolean {
      return environment.autoEscape;
    },
    get disposed(): boolean {
      return environment.disposed;
    },
    get source(): string {
      return templateSource;
    },
    render(context?: Readonly<Record<string, unknown>>): string {
      return environment.render(SINGLE_TEMPLATE_NAME, context);
    },
    [Symbol.dispose](): void {
      environment[Symbol.dispose]();
    },
  };
}

/**
 * Renders a Jinja2 template string in one call without creating a persistent
 * `Jinja2Template` or `Jinja2Environment`.
 *
 * @param source Jinja2 template source string.
 * @param context Optional template context object.
 * @param options Optional auto-escaping, functions, and filters.
 * @returns Rendered output string.
 * @throws `Error` When template evaluation or a custom function/filter fails.
 * @throws `SyntaxError` When `source` contains invalid Jinja2 syntax.
 * @throws `TypeError` When any custom function or filter handler is not a function.
 *
 * @example
 * ```ts
 * import { render } from "ttunlov:text/jinja2";
 *
 * const output = render(
 *   "Hello {{ name | shout }}!",
 *   { name: "world" },
 *   {
 *     filters: {
 *       shout(value) {
 *         return String(value).toUpperCase();
 *       },
 *     },
 *   },
 * );
 * console.log(output);
 * ```
 */
export function render(
  source: string,
  context?: Readonly<Record<string, unknown>>,
  options?: Jinja2TemplateOptions,
): string {
  const environmentState = createEnvironmentState(options?.autoEscape ?? false, options);
  const compiled = compileTemplate(source);
  return renderCompiledTemplate(compiled, environmentState, context ?? {});
}
