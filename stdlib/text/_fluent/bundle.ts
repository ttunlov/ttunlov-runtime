/** Fluent bundle lifecycle, fallback view, and one-shot message formatting helpers.
 *
 * @module ttunlov:text/_fluent/bundle
 * @internal
 */
import type {
  BundleState,
  FluentAddResourceOptions,
  FluentArgs,
  FluentBundle,
  FluentBundleOptions,
  FluentBundleView,
  FluentFormatResult,
  FluentFunction,
} from "ttunlov:text/_fluent/types";
import { parseFluentResource } from "ttunlov:text/_fluent/parser";
import { formatPatternInBundle } from "ttunlov:text/_fluent/resolver";
import { defineOwnProperty } from "ttunlov:shared/values";
import { FUNCTION_NAME_PATTERN } from "ttunlov:text/_fluent/types";

// --- Validation & Lookup Helpers --------------------------------------------

function normalizeAndValidateLocales(locales: string | readonly string[]): readonly string[] {
  const rawList = typeof locales === "string" ? [locales] : Array.from(locales);
  if (rawList.length === 0) {
    throw new TypeError("At least one locale identifier is required");
  }

  const normalized: string[] = [];
  for (let index = 0; index < rawList.length; index += 1) {
    const locale = String(rawList[index]);
    if (locale.length === 0) {
      throw new RangeError("Invalid locale identifier ''");
    }
    try {
      Intl.getCanonicalLocales(locale);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new RangeError(`Invalid locale identifier '${locale}': ${detail}`, { cause: error });
    }
    normalized.push(locale);
  }

  return normalized;
}

function validateFunctionName(name: string): string {
  const normalizedName = name;
  if (!FUNCTION_NAME_PATTERN.test(normalizedName)) {
    throw new RangeError(`Invalid Fluent function name '${normalizedName}'`);
  }
  return normalizedName;
}

function registerFluentFunction(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates bundle function registry map in place
  functionMap: Map<string, FluentFunction>,
  name: string,
  callback: FluentFunction,
): void {
  if (typeof callback !== "function") {
    throw new TypeError(`Fluent function '${name}' must be a function`);
  }
  functionMap.set(validateFunctionName(name), callback);
}

function splitMessageReference(reference: string): readonly [string, string | undefined] {
  const dotIndex = reference.indexOf(".");
  if (dotIndex > 0 && dotIndex < reference.length - 1) {
    return [reference.slice(0, dotIndex), reference.slice(dotIndex + 1)];
  }
  return [reference, undefined];
}

function addResourceToState(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- populates bundle messages and terms maps in place
  state: BundleState,
  source: string,
  allowOverrides: boolean,
): readonly string[] {
  const parsed = parseFluentResource(source);
  const errors: string[] = Array.from(parsed.errors);

  for (const entry of parsed.entries) {
    if (entry.isTerm) {
      if (!allowOverrides && state.terms.has(entry.id)) {
        errors.push(`Attempt to override an existing term: "-${entry.id}"`);
        continue;
      }
      state.terms.set(entry.id, entry);
    } else {
      if (!allowOverrides && state.messages.has(entry.id)) {
        errors.push(`Attempt to override an existing message: "${entry.id}"`);
        continue;
      }
      state.messages.set(entry.id, entry);
    }
  }

  return errors;
}

function ensureBundleOpen(isDisposed: boolean): void {
  if (isDisposed) {
    throw new TypeError("FluentBundle has been disposed");
  }
}

// --- Public Factories & Functions -------------------------------------------

function createInitialBundleState(
  locales: string | readonly string[],
  options?: FluentBundleOptions,
): BundleState {
  const normalizedLocales = normalizeAndValidateLocales(locales);
  const useIsolating = options?.useIsolating ?? true;
  const functionMap = new Map<string, FluentFunction>();

  if (options?.functions !== undefined) {
    for (const [name, callback] of Object.entries(options.functions)) {
      registerFluentFunction(functionMap, name, callback);
    }
  }

  const state: BundleState = {
    dateTimeFormatCache: new Map(),
    disposed: false,
    functions: functionMap,
    locales: normalizedLocales,
    messages: new Map(),
    numberFormatCache: new Map(),
    pluralRulesCache: new Map(),
    terms: new Map(),
    useIsolating,
  };

  if (options?.resources !== undefined) {
    for (const resourceSource of options.resources) {
      addResourceToState(state, resourceSource, false);
    }
  }

  return state;
}

/**
 * Creates a standalone `FluentBundle` for one or more locale identifiers.
 *
 * @param locales Single locale string or ordered list of locales.
 * @param options Optional initial FTL resources, custom functions, and bidi isolation toggle.
 * @returns Disposable `FluentBundle` handle.
 * @throws `RangeError` When any locale identifier is invalid or a function name is rejected.
 * @throws `TypeError` When `locales` is empty.
 *
 * @example
 * ```ts
 * import { createBundle } from "ttunlov:text/fluent";
 *
 * using bundle = createBundle("en-US", {
 *   useIsolating: false,
 *   resources: [
 *     "welcome = Welcome, { $name }!\nlogin-button = Sign in\n  .aria-label = Sign in to your account\n",
 *   ],
 * });
 *
 * console.log(bundle.format("welcome", { name: "Ada" }));
 * console.log(bundle.format("login-button.aria-label"));
 * ```
 */
export function createBundle(
  locales: string | readonly string[],
  options?: FluentBundleOptions,
): FluentBundle {
  const state = createInitialBundleState(locales, options);

  const bundle: FluentBundle = {
    get disposed(): boolean {
      return state.disposed;
    },
    get locales(): readonly string[] {
      return state.locales;
    },
    get useIsolating(): boolean {
      return state.useIsolating;
    },
    addResource(source: string, addOptions?: FluentAddResourceOptions): readonly string[] {
      ensureBundleOpen(state.disposed);
      return addResourceToState(state, source, addOptions?.allowOverrides ?? false);
    },
    format(id: string, args?: FluentArgs): string {
      return bundle.formatWithErrors(id, args).value;
    },
    formatAttributes(id: string, args?: FluentArgs): Readonly<Record<string, string>> {
      ensureBundleOpen(state.disposed);
      const messageId = id;
      const message = state.messages.get(messageId);
      if (message === undefined) {
        throw new RangeError(`Unknown Fluent message '${messageId}'`);
      }
      const formattedAttributes: Record<string, string> = {};
      for (const [attributeName, pattern] of message.attributes) {
        defineOwnProperty(
          formattedAttributes,
          attributeName,
          formatPatternInBundle(state, pattern, args).value,
        );
      }
      return formattedAttributes;
    },
    formatWithErrors(id: string, args?: FluentArgs): FluentFormatResult {
      ensureBundleOpen(state.disposed);
      const reference = id;
      const [messageId, attributeName] = splitMessageReference(reference);
      const message = state.messages.get(messageId);
      if (message === undefined) {
        throw new RangeError(`Unknown Fluent message '${reference}'`);
      }

      if (attributeName !== undefined) {
        const attributePattern = message.attributes.get(attributeName);
        if (attributePattern === undefined) {
          throw new RangeError(
            `Unknown Fluent attribute '${attributeName}' on message '${messageId}'`,
          );
        }
        return formatPatternInBundle(state, attributePattern, args);
      }

      if (message.value === undefined) {
        throw new RangeError(`Fluent message '${messageId}' has no primary value`);
      }
      return formatPatternInBundle(state, message.value, args);
    },
    hasMessage(id: string): boolean {
      ensureBundleOpen(state.disposed);
      const [messageId, attributeName] = splitMessageReference(id);
      const message = state.messages.get(messageId);
      if (message === undefined) {
        return false;
      }
      return attributeName === undefined ? true : message.attributes.has(attributeName);
    },
    setFunction(name: string, fn: FluentFunction): void {
      ensureBundleOpen(state.disposed);
      registerFluentFunction(state.functions, name, fn);
    },
    [Symbol.dispose](): void {
      if (state.disposed) {
        return;
      }
      state.disposed = true;
      state.messages.clear();
      state.terms.clear();
      state.functions.clear();
      state.pluralRulesCache.clear();
      state.numberFormatCache.clear();
      state.dateTimeFormatCache.clear();
    },
  };

  Object.defineProperty(bundle, Symbol.toStringTag, {
    configurable: true,
    value: "FluentBundle",
  });

  return bundle;
}

/**
 * Creates a fallback `FluentBundleView` over an ordered list of
 * `FluentBundle` instances, implementing the same `FluentFormatter` interface
 * as a single bundle.
 *
 * @param bundles Ordered `FluentBundle` instances from highest to lowest priority.
 * @returns `FluentBundleView` handle resolving messages across `bundles`.
 * @throws `TypeError` When `bundles` is empty.
 *
 * @example
 * ```ts
 * import { createBundle, createBundleView } from "ttunlov:text/fluent";
 *
 * using fr = createBundle("fr", { resources: ["greeting = Bonjour, { $name }!\n"] });
 * using en = createBundle("en-US", {
 *   resources: ["greeting = Hello, { $name }!\nfarewell = Goodbye!\n"],
 * });
 * const view = createBundleView([fr, en]);
 *
 * console.log(view.format("greeting", { name: "Ada" }));
 * console.log(view.format("farewell"));
 * ```
 */
export function createBundleView(bundles: readonly FluentBundle[]): FluentBundleView {
  const orderedBundles: readonly FluentBundle[] = Array.from(bundles);
  if (orderedBundles.length === 0) {
    throw new TypeError("At least one FluentBundle is required");
  }

  const seenLocales = new Set<string>();
  const combinedLocales: string[] = [];
  for (const bundle of orderedBundles) {
    for (const locale of bundle.locales) {
      if (!seenLocales.has(locale)) {
        seenLocales.add(locale);
        combinedLocales.push(locale);
      }
    }
  }
  const frozenLocales: readonly string[] = combinedLocales;

  const bundleView: FluentBundleView = {
    get bundles(): readonly FluentBundle[] {
      return orderedBundles;
    },
    get locales(): readonly string[] {
      return frozenLocales;
    },
    format(id: string, args?: FluentArgs): string {
      return bundleView.formatWithErrors(id, args).value;
    },
    formatAttributes(id: string, args?: FluentArgs): Readonly<Record<string, string>> {
      const merged: Record<string, string> = {};
      let foundAny = false;
      for (let index = orderedBundles.length - 1; index >= 0; index -= 1) {
        const bundle = orderedBundles[index];
        if (bundle !== undefined && bundle.hasMessage(id)) {
          foundAny = true;
          const bundleAttributes = bundle.formatAttributes(id, args);
          for (const [key, value] of Object.entries(bundleAttributes)) {
            defineOwnProperty(merged, key, value);
          }
        }
      }
      if (!foundAny) {
        throw new RangeError(`Unknown Fluent message '${id}'`);
      }
      return merged;
    },
    formatWithErrors(id: string, args?: FluentArgs): FluentFormatResult {
      for (const bundle of orderedBundles) {
        if (bundle.hasMessage(id)) {
          return bundle.formatWithErrors(id, args);
        }
      }
      throw new RangeError(`Unknown Fluent message '${id}'`);
    },
    hasMessage(id: string): boolean {
      for (const bundle of orderedBundles) {
        if (bundle.hasMessage(id)) {
          return true;
        }
      }
      return false;
    },
  };

  Object.defineProperty(bundleView, Symbol.toStringTag, {
    configurable: true,
    value: "FluentBundleView",
  });

  return bundleView;
}

/**
 * Formats a single message or `"id.attribute"` reference from an FTL source
 * string without retaining a persistent bundle.
 *
 * @param locales Single locale string or ordered list of locales.
 * @param source FTL document string.
 * @param id Message identifier or `"id.attribute"` reference.
 * @param args Optional named Fluent variables.
 * @param options Optional custom functions and bidi isolation toggle.
 * @returns Formatted localized string.
 * @throws `RangeError` When `locales` is invalid or `id` does not exist.
 *
 * @example
 * ```ts
 * import { format } from "ttunlov:text/fluent";
 *
 * const text = format("en-US", "hi = Hello, { $name }!\n", "hi", { name: "Ada" }, {
 *   useIsolating: false,
 * });
 * console.log(text);
 * ```
 */
export function format(
  locales: string | readonly string[],
  source: string,
  id: string,
  args?: FluentArgs,
  options?: Omit<FluentBundleOptions, "resources">,
): string {
  using bundle = createBundle(locales, {
    ...options,
    resources: [source],
  });
  return bundle.format(id, args);
}
