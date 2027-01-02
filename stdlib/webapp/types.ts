/**
 * Shared core types for `ttunlov:webapp/router` and
 * sibling `ttunlov:webapp/*` modules.
 *
 * @module ttunlov:webapp/types
 */

import type { Route } from "ttunlov:webapp/router";

type StripParameterSuffix<RawParameter extends string> =
  RawParameter extends `${infer ParameterName}(${string}`
    ? ParameterName
    : RawParameter extends `${infer ParameterName}.${string}`
      ? ParameterName
      : RawParameter extends `${infer ParameterName}${"+" | "*" | "?"}`
        ? ParameterName
        : RawParameter;

/**
 * Extracts `:parameter` segment names from a literal route pathname, `Route`,
 * or nested `RouteItem` tuple.
 *
 * @example
 * ```ts
 * import type { ExtractRouteParameters } from "ttunlov:webapp/types";
 *
 * type Params = ExtractRouteParameters<"/users/:userID/posts/:slug">;
 * // "userID" | "slug"
 * ```
 */
export type ExtractRouteParameters<InputRoute = string> =
  InferRoutePath<InputRoute> extends infer Path
    ? Path extends `${string}:${infer Parameter}/${infer Rest}`
      ? StripParameterSuffix<Parameter> | ExtractRouteParameters<`/${Rest}`>
      : Path extends `${string}:${infer Parameter}`
        ? StripParameterSuffix<Parameter>
        : never
    : never;

/**
 * Extracts the literal pathname string from a path literal, a `Route`, or a
 * nested `RouteItem` tuple.
 *
 * @example
 * ```ts
 * import type { Route } from "ttunlov:webapp/router";
 * import type { InferRoutePath } from "ttunlov:webapp/types";
 *
 * type Path = InferRoutePath<Route<"/users/:id">>;
 * // "/users/:id"
 * ```
 */
export type InferRoutePath<InputRoute> = InputRoute extends string
  ? InputRoute
  : InputRoute extends Route<infer Path>
    ? Path
    : InputRoute extends readonly (infer Item)[]
      ? InferRoutePath<Item>
      : never;

/**
 * Joins a prefix path and a child path at the type level, normalizing leading
 * and trailing slashes to a single leading `/`.
 *
 * @example
 * ```ts
 * import type { JoinPath } from "ttunlov:webapp/types";
 *
 * type FullPath = JoinPath<"/api/v1/", "/users/:id">; // "/api/v1/users/:id"
 * ```
 */
export type JoinPath<Prefix extends string, ChildPath extends string> =
  TrimSlashes<Prefix> extends ""
    ? TrimSlashes<ChildPath> extends ""
      ? "/"
      : `/${TrimSlashes<ChildPath>}`
    : TrimSlashes<ChildPath> extends ""
      ? `/${TrimSlashes<Prefix>}`
      : `/${TrimSlashes<Prefix>}/${TrimSlashes<ChildPath>}`;

/**
 * Maps every extracted `:parameter` name from `InputRoute` to a read-only
 * `string` record.
 *
 * @example
 * ```ts
 * import type { MapRouteParameters } from "ttunlov:webapp/types";
 *
 * type UserParams = MapRouteParameters<"/users/:id">;
 * // Readonly<{ id: string }>
 * ```
 */
export type MapRouteParameters<InputRoute = string> = Readonly<
  Record<ExtractRouteParameters<InputRoute>, string>
>;

/**
 * Recursively strips leading `/` characters from a string literal type.
 *
 * @example
 * ```ts
 * import type { StripLeadingSlashes } from "ttunlov:webapp/types";
 *
 * type Relative = StripLeadingSlashes<"///api/v1">; // "api/v1"
 * ```
 */
export type StripLeadingSlashes<Value extends string> = Value extends `/${infer Rest}`
  ? StripLeadingSlashes<Rest>
  : Value;

/**
 * Recursively strips trailing `/` characters from a string literal type.
 *
 * @example
 * ```ts
 * import type { StripTrailingSlashes } from "ttunlov:webapp/types";
 *
 * type Clean = StripTrailingSlashes<"/api/v1///">; // "/api/v1"
 * ```
 */
export type StripTrailingSlashes<Value extends string> = Value extends `${infer Rest}/`
  ? StripTrailingSlashes<Rest>
  : Value;

/**
 * Strips both leading and trailing `/` characters from a string literal type.
 *
 * @example
 * ```ts
 * import type { TrimSlashes } from "ttunlov:webapp/types";
 *
 * type Trimmed = TrimSlashes<"/api/v1/">; // "api/v1"
 * ```
 */
export type TrimSlashes<Value extends string> = StripLeadingSlashes<StripTrailingSlashes<Value>>;
