/* oxlint-disable max-lines */
/**
 * Installs the `Temporal` namespace backed by the native `temporal_rs`
 * JSON RPC bridge (`__native.js_temporal_call`).
 *
 * @module ttunlov:js/temporal
 * @internal
 */
/**
 * Native `temporal_rs` JSON RPC bridge backing the `Temporal` namespace.
 */
export interface TemporalNativeBridge {
  readonly js_temporal_call: (op: string, payload: string) => string;
}

interface TemporalSnapshotBase {
  readonly iso: string;
}

interface TemporalInstance {
  readonly temporalSnapshot: TemporalSnapshotBase;
}

interface TemporalConstructor {
  new (...args: readonly unknown[]): TemporalInstance;
}

interface TemporalIntlLike {
  readonly DateTimeFormat?: new (
    locales?: unknown,
    options?: unknown,
  ) => {
    readonly format: (value: unknown) => string;
  };
  readonly DurationFormat?: new (
    locales?: unknown,
    options?: unknown,
  ) => {
    readonly format: (value: unknown) => string;
  };
}

interface TemporalGlobal {
  readonly Intl?: TemporalIntlLike;
  readonly Temporal: unknown;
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
  readonly extraStatics?: Readonly<Record<string, (...args: readonly unknown[]) => unknown>>;
  readonly hasFromOptions?: boolean;
  readonly localeFormatName?: "DateTimeFormat" | "DurationFormat";
  readonly methods: Readonly<Record<string, SnapshotMethodSpec>>;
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
        const rawValue: unknown = Reflect.get(this.temporalSnapshot, key);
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
  if (candidate !== null && typeof candidate === "object" && "temporalSnapshot" in candidate) {
    const snapshotCandidate: unknown = candidate.temporalSnapshot;
    if (snapshotCandidate !== undefined) {
      return snapshotCandidate;
    }
  }
  return candidate;
}

function normalizeTimeZone(timeZone: unknown): unknown {
  if (timeZone === undefined || timeZone === null) return null;
  if (typeof timeZone === "string") return timeZone;
  if (typeof timeZone === "object" && "timeZoneId" in timeZone) {
    const timeZoneIdCandidate: unknown = timeZone.timeZoneId;
    if (typeof timeZoneIdCandidate === "string") {
      return timeZoneIdCandidate;
    }
  }
  return timeZone;
}

function normalizeRelativeOptions(options: unknown): unknown {
  if (options === null || typeof options !== "object") return options;
  const normalizedCopy: Record<string, unknown> = { ...options };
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
  if (item !== null && typeof item === "object") {
    const timeZoneCandidate: unknown = Reflect.get(item, "timeZone");
    if (timeZoneCandidate !== undefined) {
      const plainTimeCandidate: unknown = Reflect.get(item, "plainTime");
      return {
        timeZone: normalizeTimeZone(timeZoneCandidate),
        plainTime: plainTimeCandidate === undefined ? null : unwrapSnapshot(plainTimeCandidate),
      };
    }
  }
  return {
    timeZone: normalizeTimeZone(item),
    plainTime: null,
  };
}

function createNativeTemporalInvoker(__native: TemporalNativeBridge): TemporalRPCInvoker {
  const channel = $ttunlov_bind_host_channel(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native temporal_rs bridge object is structurally a Readonly<Record<string, unknown>>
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
  specs: Readonly<Record<string, SnapshotMethodSpec>>,
): void {
  Object.keys(specs).forEach((methodName) => {
    const spec = specs[methodName];
    if (spec === undefined) return;
    const buildPayload = typeof spec === "function" ? spec : spec[0];
    const getWrapper = typeof spec === "function" ? undefined : spec[1];
    const isNullable = typeof spec !== "function" && spec[2] === true;
    const operation = rpcPrefix + "." + methodName;
    defineMember(
      prototype,
      methodName,
      function (this: TemporalInstance, ...args: readonly unknown[]) {
        const payload = Object.assign({ self: this.temporalSnapshot }, buildPayload(args));
        const result = callNativeTemporal<unknown>(operation, payload);
        if (getWrapper === undefined) return result;
        if (isNullable && result === null) return null;
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native temporal_rs RPC returns TemporalSnapshotBase payload for wrapped methods
        return wrapSnapshot(getWrapper(), result as TemporalSnapshotBase);
      },
    );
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
      options: spec.normalizeToStringOptions === true ? normalizeRelativeOptions(options) : options,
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
  class TemporalType implements TemporalInstance {
    readonly temporalSnapshot: TemporalSnapshotBase;

    constructor(...args: readonly unknown[]) {
      if (args[0] === INTERNAL_SNAPSHOT_SENTINEL) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- INTERNAL_SNAPSHOT_SENTINEL is only passed by wrapSnapshot with a TemporalSnapshotBase
        this.temporalSnapshot = args[1] as TemporalSnapshotBase;
      } else {
        this.temporalSnapshot = spec.constructSnapshot(args);
      }
    }
  }

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TemporalType class matches TemporalConstructor after static/prototype attachment
  const Constructor = TemporalType as unknown as TemporalConstructor;
  Object.defineProperty(Constructor, "name", { value: spec.name, configurable: true });
  attachTemporalStatics(callNativeTemporal, Constructor, spec);

  const prototype = TemporalType.prototype as object;
  defineSnapshotGetters(prototype, spec.directGetters, spec.nullableGetters, spec.bigIntGetters);
  defineSnapshotMethods(callNativeTemporal, prototype, spec.rpcPrefix, spec.methods);
  attachTemporalSerialization(globalObject, callNativeTemporal, prototype, spec);

  return Constructor;
}

const emptyTemporalPayload: PayloadBuilder = () => ({});
const otherTemporalPayload: PayloadBuilder = (args) => ({ other: unwrapSnapshot(args[0]) });
const durationTemporalPayload: PayloadBuilder = (args) => ({
  duration: unwrapSnapshot(args[0]),
});
const durationWithOptionsTemporalPayload: PayloadBuilder = (args) => ({
  duration: unwrapSnapshot(args[0]),
  options: args[1],
});
const fieldsWithOptionsTemporalPayload: PayloadBuilder = (args) => ({
  fields: args[0],
  options: args[1],
});
const roundToTemporalPayload: PayloadBuilder = (args) => ({ roundTo: args[0] });
const calendarTemporalPayload: PayloadBuilder = (args) => ({ calendar: args[0] });
const timeZoneTemporalPayload: PayloadBuilder = (args) => ({
  timeZone: normalizeTimeZone(args[0]),
});
const optionalPlainTimeTemporalPayload: PayloadBuilder = (args) => ({
  plainTime: args[0] === undefined ? null : unwrapSnapshot(args[0]),
});

function buildDurationSpec(
  callNativeTemporal: TemporalRPCInvoker,
  registry: Readonly<TemporalRegistry>,
): TemporalClassSpec {
  return {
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
      abs: [emptyTemporalPayload, () => registry.Duration],
      negated: [emptyTemporalPayload, () => registry.Duration],
      add: [otherTemporalPayload, () => registry.Duration],
      subtract: [otherTemporalPayload, () => registry.Duration],
      with: [(args) => ({ fields: args[0] }), () => registry.Duration],
      round: [(args) => ({ roundTo: normalizeRelativeOptions(args[0]) }), () => registry.Duration],
      total: (args) => ({ totalOf: normalizeRelativeOptions(args[0]) }),
    },
  };
}

function buildInstantSpec(
  callNativeTemporal: TemporalRPCInvoker,
  registry: Readonly<TemporalRegistry>,
  untilSinceSpec: SnapshotMethodSpec,
): TemporalClassSpec {
  return {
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
      add: [durationTemporalPayload, () => registry.Instant],
      subtract: [durationTemporalPayload, () => registry.Instant],
      until: untilSinceSpec,
      since: untilSinceSpec,
      round: [roundToTemporalPayload, () => registry.Instant],
      equals: otherTemporalPayload,
      toZonedDateTimeISO: [timeZoneTemporalPayload, () => registry.ZonedDateTime],
    },
  };
}

function buildPlainTimeAndDateSpecs(
  callNativeTemporal: TemporalRPCInvoker,
  registry: Readonly<TemporalRegistry>,
  untilSinceSpec: SnapshotMethodSpec,
): readonly TemporalClassSpec[] {
  return [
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
        add: [durationTemporalPayload, () => registry.PlainTime],
        subtract: [durationTemporalPayload, () => registry.PlainTime],
        with: [fieldsWithOptionsTemporalPayload, () => registry.PlainTime],
        round: [roundToTemporalPayload, () => registry.PlainTime],
        until: untilSinceSpec,
        since: untilSinceSpec,
        equals: otherTemporalPayload,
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
        add: [durationWithOptionsTemporalPayload, () => registry.PlainDate],
        subtract: [durationWithOptionsTemporalPayload, () => registry.PlainDate],
        with: [fieldsWithOptionsTemporalPayload, () => registry.PlainDate],
        withCalendar: [calendarTemporalPayload, () => registry.PlainDate],
        until: untilSinceSpec,
        since: untilSinceSpec,
        equals: otherTemporalPayload,
        toPlainDateTime: [optionalPlainTimeTemporalPayload, () => registry.PlainDateTime],
        toPlainYearMonth: [emptyTemporalPayload, () => registry.PlainYearMonth],
        toPlainMonthDay: [emptyTemporalPayload, () => registry.PlainMonthDay],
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
        add: [durationWithOptionsTemporalPayload, () => registry.PlainDateTime],
        subtract: [durationWithOptionsTemporalPayload, () => registry.PlainDateTime],
        with: [fieldsWithOptionsTemporalPayload, () => registry.PlainDateTime],
        withCalendar: [calendarTemporalPayload, () => registry.PlainDateTime],
        withPlainTime: [optionalPlainTimeTemporalPayload, () => registry.PlainDateTime],
        round: [roundToTemporalPayload, () => registry.PlainDateTime],
        until: untilSinceSpec,
        since: untilSinceSpec,
        equals: otherTemporalPayload,
        toPlainDate: [emptyTemporalPayload, () => registry.PlainDate],
        toPlainTime: [emptyTemporalPayload, () => registry.PlainTime],
        toZonedDateTime: [
          (args) => ({ timeZone: normalizeTimeZone(args[0]), options: args[1] }),
          () => registry.ZonedDateTime,
        ],
      },
    },
  ];
}

function buildPlainCalendarPartSpecs(
  callNativeTemporal: TemporalRPCInvoker,
  registry: Readonly<TemporalRegistry>,
  untilSinceSpec: SnapshotMethodSpec,
): readonly TemporalClassSpec[] {
  return [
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
        add: [durationWithOptionsTemporalPayload, () => registry.PlainYearMonth],
        subtract: [durationWithOptionsTemporalPayload, () => registry.PlainYearMonth],
        with: [fieldsWithOptionsTemporalPayload, () => registry.PlainYearMonth],
        until: untilSinceSpec,
        since: untilSinceSpec,
        equals: otherTemporalPayload,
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
        with: [fieldsWithOptionsTemporalPayload, () => registry.PlainMonthDay],
        equals: otherTemporalPayload,
        toPlainDate: [(args) => ({ year: args[0] }), () => registry.PlainDate],
      },
    },
  ];
}

function buildZonedDateTimeSpec(
  callNativeTemporal: TemporalRPCInvoker,
  registry: Readonly<TemporalRegistry>,
  untilSinceSpec: SnapshotMethodSpec,
): TemporalClassSpec {
  return {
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
      add: [durationWithOptionsTemporalPayload, () => registry.ZonedDateTime],
      subtract: [durationWithOptionsTemporalPayload, () => registry.ZonedDateTime],
      with: [fieldsWithOptionsTemporalPayload, () => registry.ZonedDateTime],
      withCalendar: [calendarTemporalPayload, () => registry.ZonedDateTime],
      withTimeZone: [timeZoneTemporalPayload, () => registry.ZonedDateTime],
      withPlainTime: [optionalPlainTimeTemporalPayload, () => registry.ZonedDateTime],
      round: [roundToTemporalPayload, () => registry.ZonedDateTime],
      until: untilSinceSpec,
      since: untilSinceSpec,
      equals: otherTemporalPayload,
      startOfDay: [emptyTemporalPayload, () => registry.ZonedDateTime],
      getTimeZoneTransition: [
        (args) => ({ direction: args[0] }),
        () => registry.ZonedDateTime,
        true,
      ],
      toInstant: [emptyTemporalPayload, () => registry.Instant],
      toPlainDate: [emptyTemporalPayload, () => registry.PlainDate],
      toPlainTime: [emptyTemporalPayload, () => registry.PlainTime],
      toPlainDateTime: [emptyTemporalPayload, () => registry.PlainDateTime],
    },
  };
}

function buildTemporalClassSpecs(
  callNativeTemporal: TemporalRPCInvoker,
  registry: Readonly<TemporalRegistry>,
): readonly TemporalClassSpec[] {
  const untilSinceSpec: SnapshotMethodSpec = [
    (args) => ({ other: unwrapSnapshot(args[0]), options: args[1] }),
    () => registry.Duration,
  ];
  return [
    buildDurationSpec(callNativeTemporal, registry),
    buildInstantSpec(callNativeTemporal, registry, untilSinceSpec),
    ...buildPlainTimeAndDateSpecs(callNativeTemporal, registry, untilSinceSpec),
    ...buildPlainCalendarPartSpecs(callNativeTemporal, registry, untilSinceSpec),
    buildZonedDateTimeSpec(callNativeTemporal, registry, untilSinceSpec),
  ];
}

function createNowNamespace(
  callNativeTemporal: TemporalRPCInvoker,
  registry: Readonly<TemporalRegistry>,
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- globalThis polyfill entrypoint reads optional Intl namespace and installs Temporal
  const globalObject = globalThis as unknown as TemporalGlobal;
  const callNativeTemporal = createNativeTemporalInvoker(__native);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- registry is populated for every Temporal class spec immediately below before use
  const registry = {} as TemporalRegistry;
  const classSpecs = buildTemporalClassSpecs(callNativeTemporal, registry);
  for (let index = 0; index < classSpecs.length; index += 1) {
    const classSpec = classSpecs[index];
    if (classSpec !== undefined) {
      Reflect.set(
        registry,
        classSpec.name,
        createTemporalClass(globalObject, callNativeTemporal, classSpec),
      );
    }
  }

  Reflect.set(
    globalObject,
    "Temporal",
    Object.assign({ Now: createNowNamespace(callNativeTemporal, registry) }, registry),
  );
}
