/**
 * `URL` parsing, serialization, object URLs (`createObjectURL()`, `revokeObjectURL()`), and `URLSearchParams`.
 *
 * @module globalThis/url
 * @category Globals
 */

/**
 * Parses, validates, mutates, and serializes URLs, and mints/revokes in-memory
 * `blob:` URLs for `Blob` and `File` instances.
 *
 * @example
 * ```ts
 * const endpoint = new URL("/v1/items?page=1", "https://api.example.com");
 * endpoint.searchParams.append("tag", "native");
 * endpoint.searchParams.set("limit", "25");
 * console.log(endpoint.href);
 *
 * const assetBlob = new Blob(["body { color: #ffffff; }"], { type: "text/css" });
 * const blobURL = URL.createObjectURL(assetBlob);
 * console.log(`Minted asset URL: ${blobURL}`);
 * URL.revokeObjectURL(blobURL);
 * ```
 */
declare class URL {
  /** Fragment identifier including leading `#` (or `""`). */
  hash: string;
  /** Hostname and optional `:port`. */
  host: string;
  /** Domain or IP address without port. */
  hostname: string;
  /**
   * Full serialized URL string.
   * Assigning a new string re-parses the entire URL.
   *
   * @throws `TypeError` When assigned a string that is not a valid URL.
   */
  href: string;
  /** Serialized origin (`scheme://host[:port]`, or `"null"` for opaque origins). */
  readonly origin: string;
  /** Percent-encoded password component. */
  password: string;
  /** Path component starting with `/` for hierarchical URLs. */
  pathname: string;
  /** Port string (empty when omitted or equal to the scheme default). */
  port: string;
  /** Scheme with trailing `:` (e.g., `"https:"`). */
  protocol: string;
  /** Query string including leading `?` (or `""`). */
  search: string;
  /** Live `URLSearchParams` view synchronized with `search`. */
  readonly searchParams: URLSearchParams;
  /** Percent-encoded username component. */
  username: string;

  /**
   * Creates a new `URL` instance by parsing `url`, optionally resolving relative URLs against `base`.
   *
   * @param url Absolute URL string, or relative URL resolved against `base`.
   * @param base Base URL used when `url` is relative.
   * @throws `TypeError` When `url` or `base` is not a valid URL.
   */
  constructor(url: string | URL, base?: string | URL);

  /**
   * Checks whether `url` (optionally resolved against `base`) can be parsed as a valid URL.
   *
   * @param url Absolute URL string, or relative URL resolved against `base`.
   * @param base Base URL used when `url` is relative.
   * @returns `true` if `url` is valid, otherwise `false`.
   */
  static canParse(url: string | URL, base?: string | URL): boolean;
  /**
   * Registers `blob` (`Blob` or `File`) in memory and returns a unique `blob:ttunlov/<uuid>` URL string.
   * Always release unused URLs with `URL.revokeObjectURL()` to avoid retaining backing data.
   *
   * @param blob `Blob` or `File` to expose via a `blob:` URL.
   * @returns Unique `blob:` URL string.
   * @throws `TypeError` When `blob` is not a `Blob`.
   */
  static createObjectURL(blob: Blob): string;
  /**
   * Parses `url` (optionally resolved against `base`) and returns a `URL` instance, or `null` if invalid.
   *
   * @param url Absolute URL string, or relative URL resolved against `base`.
   * @param base Base URL used when `url` is relative.
   * @returns A new `URL` instance, or `null` if parsing fails.
   */
  static parse(url: string | URL, base?: string | URL): URL | null;
  /**
   * Releases a `blob:` URL previously created with `URL.createObjectURL()`.
   * Revoking an unknown or already-revoked URL is a safe no-op.
   *
   * @param url The `blob:` URL string to revoke.
   */
  static revokeObjectURL(url: string): void;
  /**
   * Returns `this.href` for `JSON.stringify()` serialization.
   *
   * @returns Serialized URL string.
   */
  toJSON(): string;
  /**
   * Returns `this.href`.
   *
   * @returns Serialized URL string.
   */
  toString(): string;
}

/**
 * Ordered collection of query-string name/value pairs using
 * `application/x-www-form-urlencoded` serialization.
 *
 * @example
 * ```ts
 * const params = new URLSearchParams({ z: "last", a: "first" });
 * params.append("a", "second");
 * params.sort();
 *
 * console.log(`Count: ${params.size}`);
 * console.log(`Serialized: ${params.toString()}`);
 * console.log(`All 'a' values: ${params.getAll("a").join(", ")}`);
 * ```
 */
declare class URLSearchParams {
  /** Total number of query parameter entries (including duplicate keys). */
  readonly size: number;

  /**
   * Creates a new `URLSearchParams` instance.
   *
   * @param init Query string (with or without leading `?`), tuple list, record, or existing `URLSearchParams`.
   * @throws `TypeError` When a tuple entry does not have length `2`.
   */
  constructor(init?: string[][] | Record<string, string> | string | URLSearchParams);

  /**
   * Appends a new `[name, value]` pair without removing existing entries for `name`.
   *
   * @param name Parameter name.
   * @param value Parameter value.
   */
  append(name: string, value: string): void;
  /**
   * Deletes all entries matching `name` (or only entries matching both `name` and `value` when `value` is provided).
   *
   * @param name Parameter name to remove.
   * @param value Optional parameter value filter.
   */
  delete(name: string, value?: string): void;
  /**
   * Returns an iterator over `[name, value]` pairs in insertion order.
   *
   * @returns Iterator of `[name, value]` pairs.
   */
  entries(): IterableIterator<[string, string]>;
  /**
   * Invokes `callback` once per entry in insertion order.
   *
   * @param callback Function called with `(value, key, parent)` for each entry.
   * @param thisArg Value to use as `this` when executing `callback`.
   */
  forEach(
    callback: (value: string, key: string, parent: URLSearchParams) => void,
    thisArg?: unknown,
  ): void;
  /**
   * Returns the first value associated with `name`, or `null` if absent.
   *
   * @param name Parameter name to look up.
   * @returns First matching value, or `null`.
   */
  get(name: string): string | null;
  /**
   * Returns all values associated with `name` in insertion order.
   *
   * @param name Parameter name to look up.
   * @returns Array of matching values.
   */
  getAll(name: string): string[];
  /**
   * Returns `true` if `name` exists (and matches `value` when `value` is provided).
   *
   * @param name Parameter name to check.
   * @param value Optional parameter value filter.
   * @returns `true` if a matching entry exists.
   */
  has(name: string, value?: string): boolean;
  /**
   * Returns an iterator over all parameter names.
   *
   * @returns Iterator of parameter names.
   */
  keys(): IterableIterator<string>;
  /**
   * Replaces all existing entries for `name` with a single `[name, value]` entry.
   *
   * @param name Parameter name.
   * @param value Replacement value.
   */
  set(name: string, value: string): void;
  /**
   * Sorts all entries in-place by key code units, preserving relative order among duplicate keys.
   */
  sort(): void;
  /**
   * Serializes all entries into a percent-encoded query string without a leading `?`.
   *
   * @returns Serialized query string.
   */
  toString(): string;
  /**
   * Returns an iterator over all parameter values.
   *
   * @returns Iterator of parameter values.
   */
  values(): IterableIterator<string>;
  /**
   * Alias for `entries()`.
   *
   * @returns Iterator of `[name, value]` pairs.
   */
  [Symbol.iterator](): IterableIterator<[string, string]>;
}
