/* oxlint-disable max-lines */
/**
 * `URL` and `URLSearchParams` implementation backed by the native Rust
 * URL parser and Blob object-URL registry over JSON RPC.
 *
 * @module ttunlov:web/url
 * @internal
 */

import { decodePairs, encodePairs } from "ttunlov:encoding/form-urlencoded";

/** Native host bridge contract for URL and object-URL RPC calls. */
export interface WebURLNativeBridge {
  web_blob_call(op: string, payloadJSON: string): string;
  web_url_call(op: string, payloadJSON: string): string;
}

interface URLComponents {
  hash: string;
  host: string;
  hostname: string;
  href: string;
  origin: string;
  password: string;
  pathname: string;
  port: string;
  protocol: string;
  search: string;
  username: string;
}

interface CanParseResponse {
  ok: boolean;
}

interface CreateObjectURLResponse {
  url: string;
}

interface URLGlobalTarget {
  URL: unknown;
  URLSearchParams: unknown;
}

type URLSearchParamsInit =
  | string[][]
  | Record<string, string>
  | string
  | URLSearchParamsImplementation;

const QUERY_PAIR_LENGTH = 2;
const MUTABLE_URL_COMPONENT_FIELDS: readonly (keyof URLComponents)[] = [
  "href",
  "protocol",
  "username",
  "password",
  "host",
  "hostname",
  "port",
  "pathname",
  "search",
  "hash",
];

let activeURLChannel: __TtunlovHostChannel | null = null;
let activeURLBlobChannel: __TtunlovHostChannel | null = null;

function requireURLChannel(): __TtunlovHostChannel {
  if (activeURLChannel === null) {
    throw new TypeError("URL native bridge is not initialized");
  }
  return activeURLChannel;
}

function requireURLBlobChannel(): __TtunlovHostChannel {
  if (activeURLBlobChannel === null) {
    throw new TypeError("URL native bridge is not initialized");
  }
  return activeURLBlobChannel;
}

class URLSearchParamsImplementation {
  #isSyncing = false;
  entryList: __TtunlovEntryList<string>;
  onChangeCallback: ((serialized: string) => void) | null;

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL URLSearchParams constructor input
  constructor(init?: URLSearchParamsInit | null) {
    this.onChangeCallback = null;
    this.entryList = this.#createEntryList();
    if (init === undefined || init === null) {
      return;
    }
    if (init instanceof URLSearchParamsImplementation) {
      this.replaceEntries(init.entryList.snapshot());
      return;
    }
    if (Array.isArray(init)) {
      for (let entryIndex = 0; entryIndex < init.length; entryIndex += 1) {
        const pair = init[entryIndex];
        if (!Array.isArray(pair) || pair.length !== QUERY_PAIR_LENGTH) {
          throw new TypeError("URLSearchParams sequence element must have length 2");
        }
        this.entryList.append(String(pair[0]), String(pair[1]));
      }
      return;
    }
    if (typeof init === "object") {
      const record = init as Record<string, unknown>;
      const keys = Object.keys(record);
      for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
        const key = keys[keyIndex];
        if (key !== undefined) {
          this.entryList.append(key, String(record[key]));
        }
      }
      return;
    }
    this.replaceEntries(decodePairs(init));
  }

  append(name: string, value: string): void {
    this.entryList.append(name, value);
  }

  delete(name: string, value?: string): void {
    this.entryList.delete(name, value);
  }

  entries(): IterableIterator<[string, string]> {
    return this.entryList.entries();
  }

  forEach(
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL URLSearchParams.forEach callback
    callbackfn: (value: string, key: string, parent: URLSearchParamsImplementation) => void,
    thisArg?: unknown,
  ): void {
    this.entryList.forEach(callbackfn, thisArg, this);
  }

  get(name: string): string | null {
    return this.entryList.get(name);
  }

  getAll(name: string): string[] {
    return this.entryList.getAll(name);
  }

  has(name: string, value?: string): boolean {
    return this.entryList.has(name, value);
  }

  keys(): IterableIterator<string> {
    return this.entryList.keys();
  }

  #createEntryList(): __TtunlovEntryList<string> {
    return $ttunlov_create_entry_list<string>((): void => {
      if (!this.#isSyncing && typeof this.onChangeCallback === "function") {
        this.onChangeCallback(this.toString());
      }
    });
  }

  replaceEntries(pairs: readonly (readonly [string, string])[]): void {
    this.#isSyncing = true;
    try {
      this.entryList = this.#createEntryList();
      for (let pairIndex = 0; pairIndex < pairs.length; pairIndex += 1) {
        const pair = pairs[pairIndex];
        if (pair !== undefined) {
          this.entryList.append(pair[0], pair[1]);
        }
      }
    } finally {
      this.#isSyncing = false;
    }
  }

  set(name: string, value: string): void {
    this.entryList.set(name, value);
  }

  get size(): number {
    return this.entryList.size;
  }

  sort(): void {
    this.entryList.sort();
  }

  toString(): string {
    return encodePairs(this.entryList.snapshot());
  }

  values(): IterableIterator<string> {
    return this.entryList.values();
  }

  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.entries();
  }
}

class URLImplementation {
  components: URLComponents;
  searchParamsInstance: URLSearchParamsImplementation;

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL URL constructor input
  constructor(url: string | URLImplementation, base?: string | URLImplementation) {
    const payload: Record<string, unknown> = { input: String(url) };
    if (base !== undefined) {
      payload["base"] = String(base);
    }
    this.components = requireURLChannel().call<URLComponents>("parse", payload);
    this.searchParamsInstance = new URLSearchParamsImplementation(this.components.search);
    this.searchParamsInstance.onChangeCallback = (serialized: string): void => {
      this.components = requireURLChannel().call<URLComponents>("set", {
        href: this.components.href,
        field: "search",
        value: serialized,
      });
    };
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL URL.canParse input
  static canParse(url: string | URLImplementation, base?: string | URLImplementation): boolean {
    const payload: Record<string, unknown> = { input: String(url) };
    if (base !== undefined) {
      payload["base"] = String(base);
    }
    return requireURLChannel().call<CanParseResponse>("can_parse", payload).ok;
  }

  static createObjectURL(sourceObject: unknown): string {
    if (
      typeof sourceObject !== "object" ||
      sourceObject === null ||
      !("blobId" in sourceObject) ||
      typeof sourceObject.blobId !== "number"
    ) {
      throw new TypeError("URL.createObjectURL requires a Blob or File");
    }
    return requireURLBlobChannel().call<CreateObjectURLResponse>("create_object_url", {
      id: sourceObject.blobId,
    }).url;
  }

  get origin(): string {
    return this.components.origin;
  }

  static parse(
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL URL.parse input
    url: string | URLImplementation,
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL URL.parse input
    base?: string | URLImplementation,
  ): URLImplementation | null {
    try {
      return new URLImplementation(url, base);
    } catch {
      return null;
    }
  }

  static revokeObjectURL(url: string): void {
    requireURLBlobChannel().call("revoke_object_url", { url });
  }

  get searchParams(): URLSearchParamsImplementation {
    return this.searchParamsInstance;
  }

  setComponent(field: string, newValue: string): void {
    this.components = requireURLChannel().call<URLComponents>("set", {
      href: this.components.href,
      field: field,
      value: newValue,
    });
    if (field === "search" || field === "href") {
      this.syncSearchParams();
    }
  }

  syncSearchParams(): void {
    this.searchParamsInstance.replaceEntries(decodePairs(this.components.search));
  }

  toJSON(): string {
    return this.components.href;
  }

  toString(): string {
    return this.components.href;
  }
}

for (const field of MUTABLE_URL_COMPONENT_FIELDS) {
  Object.defineProperty(URLImplementation.prototype, field, {
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- URLImplementation accessor receiver
    get(this: URLImplementation): string {
      return this.components[field];
    },
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- URLImplementation accessor receiver
    set(this: URLImplementation, newValue: string): void {
      this.setComponent(field, newValue);
    },
    enumerable: false,
    configurable: true,
  });
}

/**
 * Installs `URL` and `URLSearchParams` onto `globalThis`.
 *
 * @param __native Native host bridge implementing `web_url_call` and `web_blob_call`.
 */
export function installURL(__native: Readonly<WebURLNativeBridge>): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- adapts typed native bridge to host channel binding
  const nativeBinding = __native as unknown as Readonly<Record<string, unknown>>;
  activeURLChannel = $ttunlov_bind_host_channel(nativeBinding, "web_url", {
    defaultErrorName: "TypeError",
  });
  activeURLBlobChannel = $ttunlov_bind_host_channel(nativeBinding, "web_blob", {
    defaultErrorName: "TypeError",
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs URL globals onto globalThis
  const globalTarget = globalThis as unknown as URLGlobalTarget;
  globalTarget.URL = URLImplementation;
  globalTarget.URLSearchParams = URLSearchParamsImplementation;
}
