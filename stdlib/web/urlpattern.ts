/**
 * URLPattern API backed by the native Rust pattern compiler and matcher
 * over JSON RPC.
 *
 * @module ttunlov:web/urlpattern
 * @internal
 */

type PatternComponentKey =
  | "protocol"
  | "username"
  | "password"
  | "hostname"
  | "port"
  | "pathname"
  | "search"
  | "hash";

const PATTERN_COMPONENT_KEYS: readonly PatternComponentKey[] = [
  "protocol",
  "username",
  "password",
  "hostname",
  "port",
  "pathname",
  "search",
  "hash",
];

/** Native host bridge contract for URLPattern RPC calls. */
export interface WebURLPatternNativeBridge {
  web_urlpattern_call(op: string, payloadJSON: string): string;
}

interface PatternMetadata {
  hash: string;
  hasRegExpGroups: boolean;
  hostname: string;
  id: number;
  password: string;
  pathname: string;
  port: string;
  protocol: string;
  search: string;
  username: string;
}

interface PatternTestResponse {
  matched: boolean;
}

interface MutableComponentMatch {
  groups: Record<string, string | null | undefined>;
  input: string;
}

interface MutablePatternMatch {
  hash: MutableComponentMatch;
  hostname: MutableComponentMatch;
  inputs?: URLPatternInput[];
  password: MutableComponentMatch;
  pathname: MutableComponentMatch;
  port: MutableComponentMatch;
  protocol: MutableComponentMatch;
  search: MutableComponentMatch;
  username: MutableComponentMatch;
}

interface PatternExecResponse {
  result: MutablePatternMatch | null;
}

interface URLPatternGlobalTarget {
  URLPattern: unknown;
}

let activeURLPatternChannel: __TtunlovHostChannel | null = null;

function requireURLPatternChannel(): __TtunlovHostChannel {
  if (activeURLPatternChannel === null) {
    throw new TypeError("URLPattern native bridge is not initialized");
  }
  return activeURLPatternChannel;
}

// JSON serializes omitted optional capture groups as `null`, whereas the
// Unmatched optional capture groups must be exposed as `undefined`.
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- converts null groups to undefined in place
function normalizeUndefinedPatternGroups(match: MutablePatternMatch): MutablePatternMatch {
  for (
    let componentIndex = 0;
    componentIndex < PATTERN_COMPONENT_KEYS.length;
    componentIndex += 1
  ) {
    const componentKey = PATTERN_COMPONENT_KEYS[componentIndex];
    if (!componentKey) {
      continue;
    }
    const componentMatch = match[componentKey];
    if (typeof componentMatch !== "object") {
      continue;
    }
    const groupNames = Object.keys(componentMatch.groups);
    for (let groupIndex = 0; groupIndex < groupNames.length; groupIndex += 1) {
      const groupName = groupNames[groupIndex];
      if (groupName !== undefined && componentMatch.groups[groupName] === null) {
        componentMatch.groups[groupName] = undefined;
      }
    }
  }
  return match;
}

class URLPatternImplementation {
  readonly patternId: number;
  readonly patternMetadata: PatternMetadata;

  constructor(
    input?: URLPatternInput,
    baseURLOrOptions?: string | URLPatternOptions,
    options?: URLPatternOptions,
  ) {
    let baseURL: string | undefined;
    let resolvedOptions: URLPatternOptions | undefined;
    if (typeof baseURLOrOptions === "object" && baseURLOrOptions !== null) {
      resolvedOptions = baseURLOrOptions;
    } else {
      baseURL = baseURLOrOptions;
      resolvedOptions = options;
    }
    const metadata = requireURLPatternChannel().call<PatternMetadata>("compile", {
      input: input ?? {},
      baseURL,
      ignoreCase: Boolean(resolvedOptions && resolvedOptions.ignoreCase),
    });
    this.patternId = metadata.id;
    this.patternMetadata = metadata;
  }

  #createMatchPayload(
    input?: URLPatternInput,
    baseURL?: string,
  ): {
    readonly id: number;
    readonly input: URLPatternInput;
    readonly baseURL: string | undefined;
  } {
    return {
      id: this.patternId,
      input: input ?? {},
      baseURL,
    };
  }

  exec(input?: URLPatternInput, baseURL?: string): URLPatternResult | null {
    const payload = this.#createMatchPayload(input, baseURL);
    const execResponse = requireURLPatternChannel().call<PatternExecResponse>("exec", payload);
    if (!execResponse.result) {
      return null;
    }
    const normalizedMatch = normalizeUndefinedPatternGroups(execResponse.result);
    normalizedMatch.inputs =
      payload.baseURL === undefined ? [payload.input] : [payload.input, payload.baseURL];
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- normalized match conforms to URLPatternResult
    return normalizedMatch as unknown as URLPatternResult;
  }

  get hasRegExpGroups(): boolean {
    return this.patternMetadata.hasRegExpGroups;
  }

  test(input?: URLPatternInput, baseURL?: string): boolean {
    const testResponse = requireURLPatternChannel().call<PatternTestResponse>(
      "test",
      this.#createMatchPayload(input, baseURL),
    );
    return testResponse.matched;
  }
}

for (const componentKey of PATTERN_COMPONENT_KEYS) {
  Object.defineProperty(URLPatternImplementation.prototype, componentKey, {
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- URLPatternImplementation accessor receiver
    get(this: URLPatternImplementation): string {
      return this.patternMetadata[componentKey];
    },
    enumerable: false,
    configurable: true,
  });
}

/**
 * Installs `URLPattern` onto `globalThis`.
 *
 * @param __native Native host bridge implementing `web_urlpattern_call`.
 */
export function installURLPattern(__native: Readonly<WebURLPatternNativeBridge>): void {
  activeURLPatternChannel = $ttunlov_bind_host_channel(__native, "web_urlpattern", {
    defaultErrorName: "TypeError",
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs URLPattern onto globalThis
  const globalTarget = globalThis as unknown as URLPatternGlobalTarget;
  globalTarget.URLPattern = URLPatternImplementation;
}
