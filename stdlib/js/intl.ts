/* oxlint-disable max-lines */
/**
 * Installs the `Intl` namespace backed by the native ICU4X JSON RPC
 * bridge (`__native.js_intl_call`).
 *
 * @module ttunlov:js/intl
 * @internal
 */
/**
 * Native ICU4X JSON RPC bridge backing the `Intl` namespace.
 */
export interface IntlNativeBridge {
  readonly js_intl_call: (op: string, payload: string) => string;
}

interface LocaleRecord {
  readonly baseName: string;
  readonly language: string;
  readonly tag: string;
  readonly [field: string]: unknown;
}

interface TemporalSnapshotLike {
  day?: number;
  epochMilliseconds?: number;
  epochNanoseconds?: string;
  hour?: number;
  millisecond?: number;
  minute?: number;
  month?: number;
  second?: number;
  timeZoneId?: string;
  year?: number;
}

interface SegmentRecordLocal {
  readonly index: number;
  readonly input: string;
  readonly isWordLike?: boolean;
  readonly segment: string;
}

interface IntlFormatInstance {
  readonly localesValue: unknown;
  readonly optionsValue: unknown;
  readonly resolvedOptionsRecord: Readonly<Record<string, unknown>>;
  readonly resolvedOptions: () => Readonly<Record<string, unknown>>;
}

interface IntlFormatConstructor {
  new (locales?: unknown, options?: unknown): IntlFormatInstance;
  supportedLocalesOf(locales?: unknown): string[];
}

type IntlRPCInvoker = <T>(operation: string, payload?: unknown) => T;
type FormatMethodBuilder = (args: readonly unknown[]) => Record<string, unknown>;
type FormatMethodSpec =
  | FormatMethodBuilder
  | readonly [FormatMethodBuilder, (result: unknown, args: readonly unknown[]) => unknown];

const OPTIONAL_LOCALE_FIELDS = [
  "script",
  "region",
  "calendar",
  "collation",
  "hourCycle",
  "numberingSystem",
  "caseFirst",
  "numeric",
] as const;

function unwrapTemporalSnapshot(candidate: unknown): unknown {
  if (candidate !== null && typeof candidate === "object" && "temporalSnapshot" in candidate) {
    const snapshotCandidate: unknown = candidate.temporalSnapshot;
    if (snapshotCandidate !== undefined) {
      return snapshotCandidate;
    }
  }
  return candidate;
}

function normalizeLocaleArgument(localeEntry: unknown): unknown {
  if (
    localeEntry !== null &&
    typeof localeEntry === "object" &&
    typeof (localeEntry as { toString?: unknown }).toString === "function"
  ) {
    return (localeEntry as { toString(): string }).toString();
  }
  return localeEntry;
}

function normalizeLocales(locales: unknown): unknown {
  if (locales === undefined || locales === null) return null;
  if (typeof locales === "string") return locales;
  if (typeof locales === "object") {
    const iteratorMethod: unknown = Reflect.get(locales, Symbol.iterator);
    if (typeof iteratorMethod === "function") {
      const normalizedLocales: unknown[] = [];
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated [Symbol.iterator] method confirms locales is Iterable<unknown>
      for (const localeEntry of locales as Iterable<unknown>) {
        normalizedLocales.push(normalizeLocaleArgument(localeEntry));
      }
      return normalizedLocales;
    }
  }
  return normalizeLocaleArgument(locales);
}

function normalizeDateInput(input: unknown): Record<string, unknown> {
  if (input === undefined) return { kind: "epochMs", epochMs: Date.now() };
  if (typeof input === "number") return { kind: "epochMs", epochMs: input };
  if (input instanceof Date) return { kind: "epochMs", epochMs: input.getTime() };
  const unwrapped = unwrapTemporalSnapshot(input);
  if (unwrapped === input) return { kind: "epochMs", epochMs: Number(input) };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- unwrapped Temporal instance carries internal TemporalSnapshotLike payload
  const snap = unwrapped as TemporalSnapshotLike;
  if (snap.epochNanoseconds !== undefined && snap.year === undefined) {
    return { kind: "epochMs", epochMs: Number(snap.epochMilliseconds) };
  }
  let kind = "PlainDateTime";
  if (snap.hour === undefined && snap.year !== undefined && snap.day !== undefined) {
    kind = "PlainDate";
  } else if (snap.year === undefined && snap.hour !== undefined) {
    kind = "PlainTime";
  } else if (snap.day === undefined && snap.year !== undefined && snap.month !== undefined) {
    kind = "PlainYearMonth";
  } else if (snap.year === undefined && snap.month !== undefined && snap.day !== undefined) {
    kind = "PlainMonthDay";
  } else if (snap.timeZoneId !== undefined) {
    kind = "ZonedDateTime";
  }
  return {
    kind,
    year: snap.year,
    month: snap.month,
    day: snap.day,
    hour: snap.hour,
    minute: snap.minute,
    second: snap.second,
    millisecond: snap.millisecond,
  };
}

function buildSegmentsObject(segments: readonly SegmentRecordLocal[], inputText: string) {
  return {
    containing(codeUnitIndex?: number): SegmentRecordLocal | undefined {
      const targetIndex = codeUnitIndex === undefined ? 0 : Math.trunc(codeUnitIndex);
      if (targetIndex < 0 || targetIndex >= inputText.length) return undefined;
      return segments.find(
        (record) =>
          targetIndex >= record.index && targetIndex < record.index + record.segment.length,
      );
    },
    [Symbol.iterator](): { next(): IteratorResult<SegmentRecordLocal, undefined> } {
      let segmentIndex = 0;
      return {
        next(): IteratorResult<SegmentRecordLocal, undefined> {
          if (segmentIndex < segments.length) {
            const segmentRecord = segments[segmentIndex];
            segmentIndex += 1;
            if (segmentRecord !== undefined) return { value: segmentRecord, done: false };
          }
          return { value: undefined, done: true };
        },
      };
    },
  };
}

function defineNonEnumerable(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    configurable: true,
    enumerable: false,
  });
}

function createNativeIntlInvoker(__native: IntlNativeBridge): IntlRPCInvoker {
  const channel = $ttunlov_bind_host_channel(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native ICU4X bridge object is structurally a Readonly<Record<string, unknown>>
    __native as unknown as Readonly<Record<string, unknown>>,
    "js_intl",
    { defaultErrorName: "Error", errorConstructors: { Error } },
  );
  return function callNativeIntl<T>(operation: string, payload?: unknown): T {
    return channel.call<T>(operation, payload === undefined ? {} : payload);
  };
}

function attachFormatMethods(
  prototype: object,
  rpcPrefix: string,
  methods: Readonly<Record<string, FormatMethodSpec>>,
  callNativeIntl: IntlRPCInvoker,
): void {
  Object.keys(methods).forEach((methodName) => {
    const spec = methods[methodName];
    if (spec === undefined) return;
    const buildPayload = typeof spec === "function" ? spec : spec[0];
    const transformResult = typeof spec === "function" ? undefined : spec[1];
    const operationName = rpcPrefix + "." + methodName;
    defineNonEnumerable(
      prototype,
      methodName,
      function (this: IntlFormatInstance, ...args: readonly unknown[]): unknown {
        const payload = Object.assign(
          { locales: this.localesValue, options: this.optionsValue },
          buildPayload(args),
        );
        const result = callNativeIntl<unknown>(operationName, payload);
        return transformResult ? transformResult(result, args) : result;
      },
    );
  });
}

function createIntlFormatClass(
  callNativeIntl: IntlRPCInvoker,
  className: string,
  rpcPrefix: string,
  methods: Readonly<Record<string, FormatMethodSpec>>,
  defaultEmptyOptions = true,
): IntlFormatConstructor {
  class FormatConstructor implements IntlFormatInstance {
    readonly localesValue: unknown;
    readonly optionsValue: unknown;
    readonly resolvedOptionsRecord: Readonly<Record<string, unknown>>;

    constructor(locales?: unknown, options?: unknown) {
      this.localesValue = normalizeLocales(locales);
      this.optionsValue = defaultEmptyOptions ? (options ?? {}) : options;
      this.resolvedOptionsRecord = callNativeIntl<Record<string, unknown>>(
        rpcPrefix + ".resolvedOptions",
        {
          locales: this.localesValue,
          options: this.optionsValue,
        },
      );
    }

    static supportedLocalesOf(locales?: unknown): string[] {
      return callNativeIntl<string[]>(rpcPrefix + ".supportedLocalesOf", {
        locales: normalizeLocales(locales),
      });
    }

    resolvedOptions(): Readonly<Record<string, unknown>> {
      return Object.assign({}, this.resolvedOptionsRecord);
    }
  }

  Object.defineProperty(FormatConstructor, "name", { value: className, configurable: true });
  attachFormatMethods(FormatConstructor.prototype, rpcPrefix, methods, callNativeIntl);

  return FormatConstructor;
}

function copyOptionalLocaleFields(target: object, parsedLocale: LocaleRecord): void {
  for (let index = 0; index < OPTIONAL_LOCALE_FIELDS.length; index += 1) {
    const fieldName = OPTIONAL_LOCALE_FIELDS[index];
    if (fieldName !== undefined && parsedLocale[fieldName] !== null) {
      Reflect.set(target, fieldName, parsedLocale[fieldName]);
    }
  }
}

function createLocaleClass(callNativeIntl: IntlRPCInvoker): unknown {
  class Locale {
    readonly baseName: string;
    readonly calendar?: string;
    readonly caseFirst?: string;
    readonly collation?: string;
    readonly hourCycle?: string;
    readonly language: string;
    readonly localeRecord: LocaleRecord;
    readonly numberingSystem?: string;
    readonly numeric?: boolean;
    readonly region?: string;
    readonly script?: string;

    constructor(tag: unknown, options?: unknown) {
      const parsedLocale = callNativeIntl<LocaleRecord>("locale.parse", {
        tag: normalizeLocaleArgument(tag),
        options: options ?? null,
      });
      this.localeRecord = parsedLocale;
      this.baseName = parsedLocale.baseName;
      this.language = parsedLocale.language;
      copyOptionalLocaleFields(this, parsedLocale);
    }

    maximize(): Locale {
      const maximized = callNativeIntl<LocaleRecord>("locale.maximize", {
        tag: this.localeRecord.tag,
        options: null,
      });
      return new Locale(maximized.tag);
    }

    minimize(): Locale {
      const minimized = callNativeIntl<LocaleRecord>("locale.minimize", {
        tag: this.localeRecord.tag,
        options: null,
      });
      return new Locale(minimized.tag);
    }

    toString(): string {
      return this.localeRecord.tag;
    }
  }
  return Locale;
}

function singleDate(args: readonly unknown[]): Record<string, unknown> {
  return { value: normalizeDateInput(args[0]) };
}
function rangeDate(args: readonly unknown[]): Record<string, unknown> {
  return {
    start: normalizeDateInput(args[0]),
    end: normalizeDateInput(args[1]),
  };
}
function singleNumber(args: readonly unknown[]): Record<string, unknown> {
  return { value: Number(args[0]) };
}
function rangeNumber(args: readonly unknown[]): Record<string, unknown> {
  return {
    start: Number(args[0]),
    end: Number(args[1]),
  };
}
function durationArg(args: readonly unknown[]): Record<string, unknown> {
  return {
    duration: unwrapTemporalSnapshot(args[0]),
  };
}
function listArg(args: readonly unknown[]): Record<string, unknown> {
  return {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Intl.ListFormat validates iterable argument per ECMA-402
    list: Array.from(args[0] as Iterable<unknown>, String),
  };
}
function relativeTimeArg(args: readonly unknown[]): Record<string, unknown> {
  return {
    value: Number(args[0]),
    unit: String(args[1]),
  };
}
const DISPLAY_NAMES_OF_SPEC: FormatMethodSpec = [
  (args) => ({ code: String(args[0]) }),
  (result) => (result === null ? undefined : result),
];
function compareArg(args: readonly unknown[]): Record<string, unknown> {
  return { x: String(args[0]), y: String(args[1]) };
}
const SEGMENTER_SPEC: FormatMethodSpec = [
  (args) => ({ input: String(args[0]) }),
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native ICU4X segmenter RPC returns SegmentRecordLocal[]
  (res, args) => buildSegmentsObject(res as readonly SegmentRecordLocal[], String(args[0])),
];

function buildIntlFormatters(callNativeIntl: IntlRPCInvoker): Record<string, unknown> {
  const makeClass = (
    className: string,
    rpcPrefix: string,
    methods: Readonly<Record<string, FormatMethodSpec>>,
    defaultEmptyOptions = true,
  ): IntlFormatConstructor =>
    createIntlFormatClass(callNativeIntl, className, rpcPrefix, methods, defaultEmptyOptions);

  return {
    Collator: makeClass("Collator", "collator", { compare: compareArg }),
    DateTimeFormat: makeClass("DateTimeFormat", "dateTimeFormat", {
      format: singleDate,
      formatToParts: singleDate,
      formatRange: rangeDate,
      formatRangeToParts: rangeDate,
    }),
    DisplayNames: makeClass("DisplayNames", "displayNames", { of: DISPLAY_NAMES_OF_SPEC }, false),
    DurationFormat: makeClass("DurationFormat", "durationFormat", {
      format: durationArg,
      formatToParts: durationArg,
    }),
    ListFormat: makeClass("ListFormat", "listFormat", {
      format: listArg,
      formatToParts: listArg,
    }),
    Locale: createLocaleClass(callNativeIntl),
    NumberFormat: makeClass("NumberFormat", "numberFormat", {
      format: singleNumber,
      formatToParts: singleNumber,
      formatRange: rangeNumber,
      formatRangeToParts: rangeNumber,
    }),
    PluralRules: makeClass("PluralRules", "pluralRules", {
      select: singleNumber,
      selectRange: rangeNumber,
    }),
    RelativeTimeFormat: makeClass("RelativeTimeFormat", "relativeTimeFormat", {
      format: relativeTimeArg,
      formatToParts: relativeTimeArg,
    }),
    Segmenter: makeClass("Segmenter", "segmenter", { segment: SEGMENTER_SPEC }),
  };
}

/**
 * Installs the `Intl` namespace on `globalThis` using the provided native bridge.
 *
 * @param __native Native ICU4X JSON RPC bridge implementation.
 */
export function installIntl(__native: IntlNativeBridge): void {
  const callNativeIntl = createNativeIntlInvoker(__native);
  const intlNamespace = Object.assign(buildIntlFormatters(callNativeIntl), {
    getCanonicalLocales: (locales?: unknown): string[] =>
      callNativeIntl<string[]>("getCanonicalLocales", { locales: normalizeLocales(locales) }),
    supportedValuesOf: (key: unknown): string[] =>
      callNativeIntl<string[]>("supportedValuesOf", { key }),
  });
  Reflect.set(globalThis, "Intl", intlNamespace);
}
