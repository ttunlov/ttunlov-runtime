/* oxlint-disable max-lines */
/**
 * Installs the `Temporal` namespace backed by the native `temporal_rs`
 * JSON RPC bridge (`__native.js_temporal_call`).
 *
 * @module
 * @internal
 */
/**
 * Native `temporal_rs` JSON RPC bridge backing the `Temporal` namespace.
 */
export interface TemporalNativeBridge {
  js_temporal_call(op: string, payload: string): string;
}

interface TemporalSnapshotBase {
  readonly iso: string;
}

interface TemporalInstance {
  readonly temporalSnapshot: TemporalSnapshotBase;
}

interface TemporalConstructor {
  new (...args: unknown[]): TemporalInstance;
}

interface TemporalIntlLike {
  DateTimeFormat?: new (locales?: unknown, options?: unknown) => { format(value: unknown): string };
  DurationFormat?: new (locales?: unknown, options?: unknown) => { format(value: unknown): string };
}

interface TemporalGlobal {
  Intl?: TemporalIntlLike;
  Temporal: unknown;
}

interface TemporalRegistry {
  Duration: TemporalConstructor;
  Instant: TemporalConstructor;
  PlainDate: TemporalConstructor;
  PlainDateTime: TemporalConstructor;
  PlainMonthDay: TemporalConstructor;
  PlainTime: TemporalConstructor;
  PlainYearMonth: TemporalConstructor;
  ZonedDateTime: TemporalConstructor;
}

type TemporalRPCInvoker = <T>(operation: string, payload?: unknown) => T;
type PayloadBuilder = (args: readonly unknown[]) => Record<string, unknown>;
type SnapshotMethodSpec =
  | PayloadBuilder
  | readonly [PayloadBuilder, () => TemporalConstructor]
  | readonly [PayloadBuilder, () => TemporalConstructor, true];

interface TemporalClassSpec {
  readonly bigIntGetters?: readonly string[];
  readonly compareWithOptions?: boolean;
  readonly directGetters: readonly string[];
  readonly extraStatics?: Record<string, (...args: unknown[]) => unknown>;
  readonly hasFromOptions?: boolean;
  readonly localeFormatName?: "DateTimeFormat" | "DurationFormat";
  readonly methods: Record<string, SnapshotMethodSpec>;
  readonly name: string;
  readonly normalizeToStringOptions?: boolean;
  readonly nullableGetters?: readonly string[];
  readonly omitCompare?: boolean;
  readonly rpcPrefix: string;
  readonly constructSnapshot: (args: readonly unknown[]) => TemporalSnapshotBase;
}

const DATE_DIRECT_GETTERS: readonly string[] = [
  "calendarId",
  "year",
  "month",
  "monthCode",
  "day",
  "dayOfWeek",
  "dayOfYear",
  "daysInWeek",
  "daysInMonth",
  "daysInYear",
  "monthsInYear",
  "inLeapYear",
];

const DATE_NULLABLE_GETTERS: readonly string[] = ["weekOfYear", "yearOfWeek", "era", "eraYear"];

const TIME_DIRECT_GETTERS: readonly string[] = [
  "hour",
  "minute",
  "second",
  "millisecond",
  "microsecond",
  "nanosecond",
];

const DATE_TIME_DIRECT_GETTERS: readonly string[] = [
  ...DATE_DIRECT_GETTERS.slice(0, 5),
  ...TIME_DIRECT_GETTERS,
  ...DATE_DIRECT_GETTERS.slice(5),
];

const DURATION_DIRECT_GETTERS: readonly string[] = [
  "years",
  "months",
  "weeks",
  "days",
  "hours",
  "minutes",
  "seconds",
  "milliseconds",
  "microseconds",
  "nanoseconds",
  "sign",
  "blank",
];

const YEAR_MONTH_DIRECT_GETTERS: readonly string[] = [
  "calendarId",
  "year",
  "month",
  "monthCode",
  "daysInMonth",
  "daysInYear",
  "monthsInYear",
  "inLeapYear",
];

const ZONED_DATE_TIME_DIRECT_GETTERS: readonly string[] = [
  ...DATE_TIME_DIRECT_GETTERS,
  "timeZoneId",
  "epochMilliseconds",
  "hoursInDay",
  "offset",
  "offsetNanoseconds",
];

// Unique sentinel passed as the first constructor argument when wrapping an
// already-validated Rust snapshot without making a second RPC round-trip.
const INTERNAL_SNAPSHOT_SENTINEL: Record<string, never> = {};

function defineMember(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    configurable: true,
    enumerable: false,
  });
}

function defineGetterGroup(
  prototype: object,
  keys: readonly string[],
  mapValue?: (rawValue: unknown) => unknown,
): void {
  keys.forEach((key) => {
    Object.defineProperty(prototype, key, {
      get(this: TemporalInstance): unknown {
        const rawValue = (this.temporalSnapshot as unknown as Record<string, unknown>)[key];
        return mapValue ? mapValue(rawValue) : rawValue;
      },
      enumerable: false,
      configurable: true,
    });
  });
}

function defineSnapshotGetters(
  prototype: object,
  directKeys: readonly string[],
  nullableKeys: readonly string[] = [],
  bigIntKeys: readonly string[] = [],
): void {
  defineGetterGroup(prototype, directKeys);
  defineGetterGroup(prototype, nullableKeys, (value) => (value === null ? undefined : value));
  defineGetterGroup(prototype, bigIntKeys, (value) => BigInt(String(value)));
}

function unwrapSnapshot(candidate: unknown): unknown {
  if (
    candidate !== null &&
    typeof candidate === "object" &&
    (candidate as { temporalSnapshot?: unknown }).temporalSnapshot !== undefined
  ) {
    return (candidate as { temporalSnapshot: unknown }).temporalSnapshot;
  }
  return candidate;
}

function normalizeTimeZone(timeZone: unknown): unknown {
  if (timeZone === undefined || timeZone === null) return null;
  if (typeof timeZone === "string") return timeZone;
  if (
    typeof timeZone === "object" &&
    typeof (timeZone as { timeZoneId?: unknown }).timeZoneId === "string"
  ) {
    return (timeZone as { timeZoneId: string }).timeZoneId;
  }
  return timeZone;
}

function normalizeRelativeOptions(options: unknown): unknown {
  if (!options || typeof options !== "object") return options;
  const normalizedCopy = Object.assign({}, options as Record<string, unknown>);
  if (normalizedCopy["relativeTo"] !== undefined) {
    normalizedCopy["relativeTo"] = unwrapSnapshot(normalizedCopy["relativeTo"]);
  }
  if (normalizedCopy["timeZone"] !== undefined) {
    normalizedCopy["timeZone"] = normalizeTimeZone(normalizedCopy["timeZone"]);
  }
  return normalizedCopy;
}

function buildDurationInitItem(args: readonly unknown[]): Record<string, unknown> {
  const keys = DURATION_DIRECT_GETTERS.slice(0, 10);
  const item: Record<string, unknown> = {};
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    if (key !== undefined) {
      item[key] = args[index] === undefined ? 0 : args[index];
    }
  }
  return item;
}

function buildObjectFromArgs(
  keys: readonly string[],
  args: readonly unknown[],
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    if (key !== undefined) {
      payload[key] = args[index];
    }
  }
  return payload;
}

function buildZonedDateTimePayload(item: unknown): Record<string, unknown> {
  if (
    item !== null &&
    typeof item === "object" &&
    (item as Record<string, unknown>)["timeZone"] !== undefined
  ) {
    const record = item as Record<string, unknown>;
    return {
      timeZone: normalizeTimeZone(record["timeZone"]),
      plainTime: record["plainTime"] === undefined ? null : unwrapSnapshot(record["plainTime"]),
    };
  }
  return {
    timeZone: normalizeTimeZone(item),
    plainTime: null,
  };
}

function createNativeTemporalInvoker(__native: TemporalNativeBridge): TemporalRPCInvoker {
  const channel = __ttunlov_bind_host_channel(
    __native as unknown as Readonly<Record<string, unknown>>,
    "js_temporal",
    { defaultErrorName: "Error", errorConstructors: { Error } },
  );
  return function callNativeTemporal<T>(operation: string, payload?: unknown): T {
    return channel.call<T>(operation, payload === undefined ? {} : payload);
  };
}

function wrapSnapshot(
  Constructor: TemporalConstructor,
  snapshot: TemporalSnapshotBase,
): TemporalInstance {
  return new Constructor(INTERNAL_SNAPSHOT_SENTINEL, snapshot);
}

function formatTemporalLocale(
  globalObject: TemporalGlobal,
  receiver: TemporalInstance,
  formatName: "DateTimeFormat" | "DurationFormat",
  locales?: unknown,
  options?: unknown,
): string {
  const intl = globalObject.Intl;
  const Formatter = intl ? intl[formatName] : undefined;
  if (typeof Formatter === "function") {
    return new Formatter(locales, options).format(receiver);
  }
  return receiver.temporalSnapshot.iso;
}

function defineSnapshotMethods(
  callNativeTemporal: TemporalRPCInvoker,
  prototype: object,
  rpcPrefix: string,
  specs: Record<string, SnapshotMethodSpec>,
): void {
  Object.keys(specs).forEach((methodName) => {
    const spec = specs[methodName];
    if (spec === undefined) return;
    const buildPayload = typeof spec === "function" ? spec : spec[0];
    const getWrapper = typeof spec === "function" ? undefined : spec[1];
    const isNullable = typeof spec !== "function" && spec[2] === true;
    const operation = rpcPrefix + "." + methodName;
    defineMember(prototype, methodName, function (this: TemporalInstance, ...args: unknown[]) {
      const payload = Object.assign({ self: this.temporalSnapshot }, buildPayload(args));
      const result = callNativeTemporal<unknown>(operation, payload);
      if (getWrapper === undefined) return result;
      if (isNullable && result === null) return null;
      return wrapSnapshot(getWrapper(), result as TemporalSnapshotBase);
    });
  });
}

function attachTemporalStatics(
  callNativeTemporal: TemporalRPCInvoker,
  Constructor: TemporalConstructor,
  spec: TemporalClassSpec,
): void {
  defineMember(Constructor, "from", function (item: unknown, options?: unknown) {
    const payload: Record<string, unknown> = { item: unwrapSnapshot(item) };
    if (spec.hasFromOptions !== false) {
      payload["options"] = options;
    }
    return wrapSnapshot(
      Constructor,
      callNativeTemporal<TemporalSnapshotBase>(spec.rpcPrefix + ".from", payload),
    );
  });

  if (spec.omitCompare !== true) {
    defineMember(Constructor, "compare", function (one: unknown, two: unknown, options?: unknown) {
      const payload: Record<string, unknown> = {
        one: unwrapSnapshot(one),
        two: unwrapSnapshot(two),
      };
      if (spec.compareWithOptions === true) {
        payload["options"] = normalizeRelativeOptions(options);
      }
      return callNativeTemporal<number>(spec.rpcPrefix + ".compare", payload);
    });
  }

  if (spec.extraStatics !== undefined) {
    const staticKeys = Object.keys(spec.extraStatics);
    for (let index = 0; index < staticKeys.length; index += 1) {
      const staticKey = staticKeys[index];
      const staticFn = staticKey === undefined ? undefined : spec.extraStatics[staticKey];
      if (staticKey !== undefined && staticFn !== undefined) {
        defineMember(Constructor, staticKey, staticFn);
      }
    }
  }
}

function attachTemporalSerialization(
  globalObject: TemporalGlobal,
  callNativeTemporal: TemporalRPCInvoker,
  prototype: object,
  spec: TemporalClassSpec,
): void {
  defineMember(prototype, "toString", function (this: TemporalInstance, options?: unknown) {
    if (options === undefined) return this.temporalSnapshot.iso;
    return callNativeTemporal<string>(spec.rpcPrefix + ".toString", {
      self: this.temporalSnapshot,
      options: spec.normalizeToStringOptions ? normalizeRelativeOptions(options) : options,
    });
  });
  defineMember(prototype, "toJSON", function (this: TemporalInstance) {
    return this.temporalSnapshot.iso;
  });
  const formatName = spec.localeFormatName ?? "DateTimeFormat";
  defineMember(
    prototype,
    "toLocaleString",
    function (this: TemporalInstance, locales?: unknown, options?: unknown) {
      return formatTemporalLocale(globalObject, this, formatName, locales, options);
    },
  );
}

function createTemporalClass(
  globalObject: TemporalGlobal,
  callNativeTemporal: TemporalRPCInvoker,
  spec: TemporalClassSpec,
): TemporalConstructor {
  function TemporalTypeConstructor(
    this: { temporalSnapshot: TemporalSnapshotBase },
    ...args: unknown[]
  ): void {
    if (args[0] === INTERNAL_SNAPSHOT_SENTINEL) {
      this.temporalSnapshot = args[1] as TemporalSnapshotBase;
    } else {
      this.temporalSnapshot = spec.constructSnapshot(args);
    }
  }

  const Constructor = TemporalTypeConstructor as unknown as TemporalConstructor;
  Object.defineProperty(Constructor, "name", { value: spec.name, configurable: true });
  attachTemporalStatics(callNativeTemporal, Constructor, spec);

  const prototype = TemporalTypeConstructor.prototype as object;
  defineSnapshotGetters(prototype, spec.directGetters, spec.nullableGetters, spec.bigIntGetters);
  defineSnapshotMethods(callNativeTemporal, prototype, spec.rpcPrefix, spec.methods);
  attachTemporalSerialization(globalObject, callNativeTemporal, prototype, spec);

  return Constructor;
}

function buildTemporalClassSpecs(
  callNativeTemporal: TemporalRPCInvoker,
  registry: TemporalRegistry,
): readonly TemporalClassSpec[] {
  const emptyPayload: PayloadBuilder = () => ({});
  const otherPayload: PayloadBuilder = (args) => ({ other: unwrapSnapshot(args[0]) });
  const durationPayload: PayloadBuilder = (args) => ({ duration: unwrapSnapshot(args[0]) });
  const durationWithOptionsPayload: PayloadBuilder = (args) => ({
    duration: unwrapSnapshot(args[0]),
    options: args[1],
  });
  const fieldsWithOptionsPayload: PayloadBuilder = (args) => ({
    fields: args[0],
    options: args[1],
  });
  const roundToPayload: PayloadBuilder = (args) => ({ roundTo: args[0] });
  const calendarPayload: PayloadBuilder = (args) => ({ calendar: args[0] });
  const timeZonePayload: PayloadBuilder = (args) => ({ timeZone: normalizeTimeZone(args[0]) });
  const optionalPlainTimePayload: PayloadBuilder = (args) => ({
    plainTime: args[0] === undefined ? null : unwrapSnapshot(args[0]),
  });
  const untilSinceSpec: SnapshotMethodSpec = [
    (args) => ({ other: unwrapSnapshot(args[0]), options: args[1] }),
    () => registry.Duration,
  ];

  return [
    {
      name: "Duration",
      rpcPrefix: "duration",
      hasFromOptions: false,
      compareWithOptions: true,
      localeFormatName: "DurationFormat",
      directGetters: DURATION_DIRECT_GETTERS,
      constructSnapshot: (args) =>
        callNativeTemporal<TemporalSnapshotBase>("duration.new", {
          item: buildDurationInitItem(args),
        }),
      methods: {
        abs: [emptyPayload, () => registry.Duration],
        negated: [emptyPayload, () => registry.Duration],
        add: [otherPayload, () => registry.Duration],
        subtract: [otherPayload, () => registry.Duration],
        with: [(args) => ({ fields: args[0] }), () => registry.Duration],
        round: [
          (args) => ({ roundTo: normalizeRelativeOptions(args[0]) }),
          () => registry.Duration,
        ],
        total: (args) => ({ totalOf: normalizeRelativeOptions(args[0]) }),
      },
    },
    {
      name: "Instant",
      rpcPrefix: "instant",
      hasFromOptions: false,
      normalizeToStringOptions: true,
      directGetters: ["epochMilliseconds"],
      bigIntGetters: ["epochNanoseconds"],
      constructSnapshot: (args) => {
        if (typeof args[0] !== "bigint") {
          throw new TypeError("Temporal.Instant requires a bigint");
        }
        return callNativeTemporal<TemporalSnapshotBase>("instant.fromEpochNanoseconds", {
          ns: args[0].toString(),
        });
      },
      extraStatics: {
        fromEpochMilliseconds: (epochMilliseconds: unknown) =>
          wrapSnapshot(
            registry.Instant,
            callNativeTemporal<TemporalSnapshotBase>("instant.fromEpochMilliseconds", {
              ms: Number(epochMilliseconds),
            }),
          ),
        fromEpochNanoseconds: (epochNanoseconds: unknown) => {
          if (typeof epochNanoseconds !== "bigint") {
            throw new TypeError("epochNanoseconds must be a bigint");
          }
          return wrapSnapshot(
            registry.Instant,
            callNativeTemporal<TemporalSnapshotBase>("instant.fromEpochNanoseconds", {
              ns: epochNanoseconds.toString(),
            }),
          );
        },
      },
      methods: {
        add: [durationPayload, () => registry.Instant],
        subtract: [durationPayload, () => registry.Instant],
        until: untilSinceSpec,
        since: untilSinceSpec,
        round: [roundToPayload, () => registry.Instant],
        equals: otherPayload,
        toZonedDateTimeISO: [timeZonePayload, () => registry.ZonedDateTime],
      },
    },
    {
      name: "PlainTime",
      rpcPrefix: "plainTime",
      directGetters: TIME_DIRECT_GETTERS,
      constructSnapshot: (args) =>
        callNativeTemporal<TemporalSnapshotBase>(
          "plainTime.new",
          buildObjectFromArgs(TIME_DIRECT_GETTERS, args),
        ),
      methods: {
        add: [durationPayload, () => registry.PlainTime],
        subtract: [durationPayload, () => registry.PlainTime],
        with: [fieldsWithOptionsPayload, () => registry.PlainTime],
        round: [roundToPayload, () => registry.PlainTime],
        until: untilSinceSpec,
        since: untilSinceSpec,
        equals: otherPayload,
      },
    },
    {
      name: "PlainDate",
      rpcPrefix: "plainDate",
      directGetters: DATE_DIRECT_GETTERS,
      nullableGetters: DATE_NULLABLE_GETTERS,
      constructSnapshot: (args) =>
        callNativeTemporal<TemporalSnapshotBase>(
          "plainDate.new",
          buildObjectFromArgs(["year", "month", "day", "calendar"], args),
        ),
      methods: {
        add: [durationWithOptionsPayload, () => registry.PlainDate],
        subtract: [durationWithOptionsPayload, () => registry.PlainDate],
        with: [fieldsWithOptionsPayload, () => registry.PlainDate],
        withCalendar: [calendarPayload, () => registry.PlainDate],
        until: untilSinceSpec,
        since: untilSinceSpec,
        equals: otherPayload,
        toPlainDateTime: [optionalPlainTimePayload, () => registry.PlainDateTime],
        toPlainYearMonth: [emptyPayload, () => registry.PlainYearMonth],
        toPlainMonthDay: [emptyPayload, () => registry.PlainMonthDay],
        toZonedDateTime: [
          (args) => buildZonedDateTimePayload(args[0]),
          () => registry.ZonedDateTime,
        ],
      },
    },
    {
      name: "PlainDateTime",
      rpcPrefix: "plainDateTime",
      directGetters: DATE_TIME_DIRECT_GETTERS,
      nullableGetters: DATE_NULLABLE_GETTERS,
      constructSnapshot: (args) =>
        callNativeTemporal<TemporalSnapshotBase>(
          "plainDateTime.new",
          buildObjectFromArgs(["year", "month", "day", ...TIME_DIRECT_GETTERS, "calendar"], args),
        ),
      methods: {
        add: [durationWithOptionsPayload, () => registry.PlainDateTime],
        subtract: [durationWithOptionsPayload, () => registry.PlainDateTime],
        with: [fieldsWithOptionsPayload, () => registry.PlainDateTime],
        withCalendar: [calendarPayload, () => registry.PlainDateTime],
        withPlainTime: [optionalPlainTimePayload, () => registry.PlainDateTime],
        round: [roundToPayload, () => registry.PlainDateTime],
        until: untilSinceSpec,
        since: untilSinceSpec,
        equals: otherPayload,
        toPlainDate: [emptyPayload, () => registry.PlainDate],
        toPlainTime: [emptyPayload, () => registry.PlainTime],
        toZonedDateTime: [
          (args) => ({ timeZone: normalizeTimeZone(args[0]), options: args[1] }),
          () => registry.ZonedDateTime,
        ],
      },
    },
    {
      name: "PlainYearMonth",
      rpcPrefix: "plainYearMonth",
      directGetters: YEAR_MONTH_DIRECT_GETTERS,
      nullableGetters: ["era", "eraYear"],
      constructSnapshot: (args) =>
        callNativeTemporal<TemporalSnapshotBase>(
          "plainYearMonth.new",
          buildObjectFromArgs(["year", "month", "calendar", "referenceISODay"], args),
        ),
      methods: {
        add: [durationWithOptionsPayload, () => registry.PlainYearMonth],
        subtract: [durationWithOptionsPayload, () => registry.PlainYearMonth],
        with: [fieldsWithOptionsPayload, () => registry.PlainYearMonth],
        until: untilSinceSpec,
        since: untilSinceSpec,
        equals: otherPayload,
        toPlainDate: [(args) => ({ day: args[0] }), () => registry.PlainDate],
      },
    },
    {
      name: "PlainMonthDay",
      rpcPrefix: "plainMonthDay",
      omitCompare: true,
      directGetters: ["calendarId", "monthCode", "day"],
      constructSnapshot: (args) =>
        callNativeTemporal<TemporalSnapshotBase>(
          "plainMonthDay.new",
          buildObjectFromArgs(["month", "day", "calendar", "referenceISOYear"], args),
        ),
      methods: {
        with: [fieldsWithOptionsPayload, () => registry.PlainMonthDay],
        equals: otherPayload,
        toPlainDate: [(args) => ({ year: args[0] }), () => registry.PlainDate],
      },
    },
    {
      name: "ZonedDateTime",
      rpcPrefix: "zonedDateTime",
      directGetters: ZONED_DATE_TIME_DIRECT_GETTERS,
      nullableGetters: DATE_NULLABLE_GETTERS,
      bigIntGetters: ["epochNanoseconds"],
      constructSnapshot: (args) => {
        if (typeof args[0] !== "bigint") {
          throw new TypeError("ZonedDateTime epochNanoseconds must be a bigint");
        }
        return callNativeTemporal<TemporalSnapshotBase>("zonedDateTime.new", {
          epochNanoseconds: args[0].toString(),
          timeZone: normalizeTimeZone(args[1]),
          calendar: args[2],
        });
      },
      methods: {
        add: [durationWithOptionsPayload, () => registry.ZonedDateTime],
        subtract: [durationWithOptionsPayload, () => registry.ZonedDateTime],
        with: [fieldsWithOptionsPayload, () => registry.ZonedDateTime],
        withCalendar: [calendarPayload, () => registry.ZonedDateTime],
        withTimeZone: [timeZonePayload, () => registry.ZonedDateTime],
        withPlainTime: [optionalPlainTimePayload, () => registry.ZonedDateTime],
        round: [roundToPayload, () => registry.ZonedDateTime],
        until: untilSinceSpec,
        since: untilSinceSpec,
        equals: otherPayload,
        startOfDay: [emptyPayload, () => registry.ZonedDateTime],
        getTimeZoneTransition: [
          (args) => ({ direction: args[0] }),
          () => registry.ZonedDateTime,
          true,
        ],
        toInstant: [emptyPayload, () => registry.Instant],
        toPlainDate: [emptyPayload, () => registry.PlainDate],
        toPlainTime: [emptyPayload, () => registry.PlainTime],
        toPlainDateTime: [emptyPayload, () => registry.PlainDateTime],
      },
    },
  ];
}

function createNowNamespace(
  callNativeTemporal: TemporalRPCInvoker,
  registry: TemporalRegistry,
): Record<string, unknown> {
  const nowWithTimeZone = (operation: string, Constructor: TemporalConstructor) => {
    return (timeZoneLike?: unknown): TemporalInstance =>
      wrapSnapshot(
        Constructor,
        callNativeTemporal<TemporalSnapshotBase>(operation, {
          timeZone: normalizeTimeZone(timeZoneLike),
        }),
      );
  };

  return {
    timeZoneId: (): string => callNativeTemporal<string>("now.timeZoneId", {}),
    instant: (): TemporalInstance =>
      wrapSnapshot(registry.Instant, callNativeTemporal<TemporalSnapshotBase>("now.instant", {})),
    zonedDateTimeISO: nowWithTimeZone("now.zonedDateTimeISO", registry.ZonedDateTime),
    plainDateTimeISO: nowWithTimeZone("now.plainDateTimeISO", registry.PlainDateTime),
    plainDateISO: nowWithTimeZone("now.plainDateISO", registry.PlainDate),
    plainTimeISO: nowWithTimeZone("now.plainTimeISO", registry.PlainTime),
  };
}

/**
 * Installs the `Temporal` namespace on `globalThis` using the provided native bridge.
 *
 * @param __native Native `temporal_rs` JSON RPC bridge implementation.
 */
export function installTemporal(__native: TemporalNativeBridge): void {
  const globalObject = globalThis as unknown as TemporalGlobal;
  const callNativeTemporal = createNativeTemporalInvoker(__native);
  const registry = {} as TemporalRegistry;
  const classSpecs = buildTemporalClassSpecs(callNativeTemporal, registry);
  for (let index = 0; index < classSpecs.length; index += 1) {
    const classSpec = classSpecs[index];
    if (classSpec !== undefined) {
      registry[classSpec.name as keyof TemporalRegistry] = createTemporalClass(
        globalObject,
        callNativeTemporal,
        classSpec,
      );
    }
  }

  globalObject.Temporal = Object.assign(
    { Now: createNowNamespace(callNativeTemporal, registry) },
    registry,
  );
}
