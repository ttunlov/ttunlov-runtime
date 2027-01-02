/**
 * `URLPattern` matching for URLs and URL components using globs, named parameters, and regular expressions.
 *
 * @module globalThis/urlpattern
 * @category Globals
 */

/** Union of inputs accepted by `URLPattern` constructor, `exec()`, and `test()`. */
type URLPatternInput = string | URLPatternInit;

/** Options for `new URLPattern()`. */
interface URLPatternOptions {
  /** When `true`, performs case-insensitive pattern matching. */
  readonly ignoreCase?: boolean;
}

/** Component-wise pattern dictionary accepted by `new URLPattern()` and `exec()` / `test()`. */
interface URLPatternInit {
  /** Base URL used to fill omitted components. */
  readonly baseURL?: string;
  /** Fragment pattern. */
  readonly hash?: string;
  /** Hostname pattern. */
  readonly hostname?: string;
  /** Password pattern. */
  readonly password?: string;
  /** Pathname pattern. */
  readonly pathname?: string;
  /** Port pattern. */
  readonly port?: string;
  /** Protocol pattern. */
  readonly protocol?: string;
  /** Search/query pattern. */
  readonly search?: string;
  /** Username pattern. */
  readonly username?: string;
}

/** Match result for an individual URL component inside `URLPatternResult`. */
interface URLPatternComponentResult {
  /**
   * Map of named or positional capture groups to their matched strings
   * (or `undefined` for unmatched optional groups).
   */
  readonly groups: Record<string, string | undefined>;
  /** Matched component substring from the input URL. */
  readonly input: string;
}

/** Structured match result returned by `URLPattern.prototype.exec()`. */
interface URLPatternResult {
  /** Fragment match result. */
  readonly hash: URLPatternComponentResult;
  /** Hostname match result. */
  readonly hostname: URLPatternComponentResult;
  /** Original inputs passed to `exec()`. */
  readonly inputs: URLPatternInput[];
  /** Password match result. */
  readonly password: URLPatternComponentResult;
  /** Pathname match result. */
  readonly pathname: URLPatternComponentResult;
  /** Port match result. */
  readonly port: URLPatternComponentResult;
  /** Protocol match result. */
  readonly protocol: URLPatternComponentResult;
  /** Search/query match result. */
  readonly search: URLPatternComponentResult;
  /** Username match result. */
  readonly username: URLPatternComponentResult;
}

/**
 * Compiles a URL pattern string or component dictionary into a matcher supporting `test()` and `exec()`.
 *
 * @example
 * ```ts
 * const route = new URLPattern({ pathname: "/v1/projects/:projectId/files/*" });
 *
 * const match = route.exec("https://example.com/v1/projects/alpha/files/docs/readme.md");
 * if (match !== null) {
 *   const projectId = match.pathname.groups["projectId"] ?? "unknown";
 *   const wildcard = match.pathname.groups["0"] ?? "";
 *   console.log(`Matched project=${projectId}, path=${wildcard}`);
 * }
 *
 * const caseInsensitive = new URLPattern({ pathname: "/health" }, { ignoreCase: true });
 * console.log(`Matches /HEALTH: ${caseInsensitive.test("https://example.com/HEALTH")}`);
 * ```
 */
declare class URLPattern {
  /** `true` if any component pattern contains an explicit regular expression group. */
  readonly hasRegExpGroups: boolean;
  /** Normalized pattern for the URL fragment component. */
  readonly hash: string;
  /** Normalized pattern for the hostname component. */
  readonly hostname: string;
  /** Normalized pattern for the password component. */
  readonly password: string;
  /** Normalized pattern for the pathname component. */
  readonly pathname: string;
  /** Normalized pattern for the port component. */
  readonly port: string;
  /** Normalized pattern for the protocol component. */
  readonly protocol: string;
  /** Normalized pattern for the query component. */
  readonly search: string;
  /** Normalized pattern for the username component. */
  readonly username: string;

  /**
   * Compiles a `URLPattern` from a pattern string or component dictionary, optional base URL, and options.
   *
   * @param input Pattern string (e.g., `"/users/:id"`) or `URLPatternInit` dictionary.
   * @param baseURL Base URL string used when `input` is a relative pattern string.
   * @param options Matching options such as `{ ignoreCase: true }`.
   * @throws `TypeError` When the pattern syntax or `baseURL` is invalid.
   */
  constructor(input?: URLPatternInput, baseURL?: string, options?: URLPatternOptions);
  /**
   * Compiles a `URLPattern` from a pattern string or component dictionary and options.
   *
   * @param input Pattern string (e.g., `"/users/:id"`) or `URLPatternInit` dictionary.
   * @param options Matching options such as `{ ignoreCase: true }`.
   * @throws `TypeError` When the pattern syntax is invalid.
   */
  constructor(input?: URLPatternInput, options?: URLPatternOptions);

  /**
   * Matches `input` against the compiled pattern and returns a `URLPatternResult` containing
   * captured groups, or `null` if it does not match.
   *
   * @param input URL string or component dictionary to match.
   * @param baseURL Base URL when `input` is a relative string.
   * @returns Matched `URLPatternResult`, or `null` if no match.
   * @throws `TypeError` When `baseURL` is invalid or `input` cannot be parsed as a pattern input.
   */
  exec(input?: URLPatternInput, baseURL?: string): URLPatternResult | null;
  /**
   * Returns `true` if `input` matches the pattern, or `false` otherwise.
   *
   * @param input URL string or component dictionary to test.
   * @param baseURL Base URL when `input` is a relative string.
   * @returns `true` if `input` matches, otherwise `false`.
   */
  test(input?: URLPatternInput, baseURL?: string): boolean;
}
