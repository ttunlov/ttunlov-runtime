/** Implements the fetch `Headers` container and header pair conversion helpers.
 *
 * @module
 * @internal
 */

import type { HTTPHeaderPair } from "./types.ts";

/** Internal implementation of the global `Headers` class. */
export class HeadersImplementation {
  readonly headerEntries: [string, string][] = [];

  constructor(init?: HeadersInit) {
    if (init === undefined) {
      return;
    }
    if (init instanceof HeadersImplementation) {
      for (let index = 0; index < init.headerEntries.length; index += 1) {
        const pair = init.headerEntries[index];
        if (pair !== undefined) {
          this.append(pair[0], pair[1]);
        }
      }
      return;
    }
    if (Array.isArray(init)) {
      for (let index = 0; index < init.length; index += 1) {
        const tuple = init[index];
        if (tuple !== undefined) {
          this.append(String(tuple[0]), String(tuple[1]));
        }
      }
      return;
    }
    const recordEntries = Object.entries(init as Record<string, string>);
    for (let index = 0; index < recordEntries.length; index += 1) {
      const entry = recordEntries[index];
      if (entry !== undefined) {
        this.append(String(entry[0]), String(entry[1]));
      }
    }
  }

  #uniqueEntries(): [string, string][] {
    const snapshot: [string, string][] = [];
    const keysSeen = new Set<string>();
    for (let index = 0; index < this.headerEntries.length; index += 1) {
      const entry = this.headerEntries[index];
      if (entry !== undefined && !keysSeen.has(entry[0])) {
        keysSeen.add(entry[0]);
        const combined = this.get(entry[0]);
        if (combined !== null) {
          snapshot.push([entry[0], combined]);
        }
      }
    }
    return snapshot;
  }

  append(name: string, value: string): void {
    this.headerEntries.push([String(name).toLowerCase(), String(value)]);
  }

  delete(name: string): void {
    const lower = String(name).toLowerCase();
    for (let index = this.headerEntries.length - 1; index >= 0; index -= 1) {
      const entry = this.headerEntries[index];
      if (entry !== undefined && entry[0] === lower) {
        this.headerEntries.splice(index, 1);
      }
    }
  }

  entries(): IterableIterator<[string, string]> {
    return this.#uniqueEntries().values();
  }

  forEach(
    callbackfn: (value: string, key: string, parent: Headers) => void,
    thisArg?: unknown,
  ): void {
    const pairs = this.#uniqueEntries();
    for (let index = 0; index < pairs.length; index += 1) {
      const pair = pairs[index];
      if (pair !== undefined) {
        callbackfn.call(thisArg, pair[1], pair[0], this as unknown as Headers);
      }
    }
  }

  get(name: string): string | null {
    const lower = String(name).toLowerCase();
    const values: string[] = [];
    for (let index = 0; index < this.headerEntries.length; index += 1) {
      const entry = this.headerEntries[index];
      if (entry !== undefined && entry[0] === lower) {
        values.push(entry[1]);
      }
    }
    return values.length === 0 ? null : values.join(", ");
  }

  getSetCookie(): string[] {
    const cookies: string[] = [];
    for (let index = 0; index < this.headerEntries.length; index += 1) {
      const entry = this.headerEntries[index];
      if (entry !== undefined && entry[0] === "set-cookie") {
        cookies.push(entry[1]);
      }
    }
    return cookies;
  }

  has(name: string): boolean {
    const lower = String(name).toLowerCase();
    for (let index = 0; index < this.headerEntries.length; index += 1) {
      const entry = this.headerEntries[index];
      if (entry !== undefined && entry[0] === lower) {
        return true;
      }
    }
    return false;
  }

  keys(): IterableIterator<string> {
    return this.#uniqueEntries()
      .map((pair) => pair[0])
      .values();
  }

  set(name: string, value: string): void {
    this.delete(name);
    this.append(name, value);
  }

  values(): IterableIterator<string> {
    return this.#uniqueEntries()
      .map((pair) => pair[1])
      .values();
  }

  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.entries();
  }
}

/** Appends native header pairs onto a `HeadersImplementation` instance. */
export function appendHeaderPairs(
  headers: HeadersImplementation,
  pairs: readonly HTTPHeaderPair[],
): HeadersImplementation {
  for (let index = 0; index < pairs.length; index += 1) {
    const pair = pairs[index];
    if (pair !== undefined) {
      headers.append(pair.name, pair.value);
    }
  }
  return headers;
}

/** Converts a `HeadersImplementation` instance into native header pairs. */
export function headersToPairs(headers: HeadersImplementation): HTTPHeaderPair[] {
  const pairs: HTTPHeaderPair[] = [];
  for (let index = 0; index < headers.headerEntries.length; index += 1) {
    const entry = headers.headerEntries[index];
    if (entry !== undefined) {
      pairs.push({ name: entry[0], value: entry[1] });
    }
  }
  return pairs;
}

/** Returns the first matching header value case-insensitively or `null` when absent. */
export function findHeaderValue(
  headers: readonly HTTPHeaderPair[] | undefined,
  headerName: string,
): string | null {
  if (headers === undefined) {
    return null;
  }
  const lowerTarget = headerName.toLowerCase();
  for (let index = 0; index < headers.length; index += 1) {
    const pair = headers[index];
    if (pair !== undefined && pair.name.toLowerCase() === lowerTarget) {
      return pair.value;
    }
  }
  return null;
}
