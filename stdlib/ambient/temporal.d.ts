/**
 * Calendar-aware, time-zone-aware, nanosecond-precision date, time, and duration arithmetic on `Temporal`.
 *
 * @module globalThis/temporal
 * @category Globals
 */

/**
 * Global `Temporal` namespace on `globalThis` providing immutable date, time,
 * instant, time-zone, and duration constructors (`Duration`, `Instant`,
 * `PlainDate`, `PlainDateTime`, `PlainMonthDay`, `PlainTime`,
 * `PlainYearMonth`, `ZonedDateTime`) plus `Temporal.Now`.
 */
declare namespace Temporal {
  /**
   * An IANA time zone identifier string (for example, `"America/New_York"` or
   * `"UTC"`), fixed UTC offset string, or an existing `Temporal.ZonedDateTime`.
   */
  type TimeZoneLike = string | Temporal.ZonedDateTime;

  /**
   * A calendar identifier string (for example, `"iso8601"` or `"gregory"`).
   */
  type CalendarLike = string;

  /**
   * Temporal calendar or exact time unit name.
   */
  type Unit =
    | "year"
    | "month"
    | "week"
    | "day"
    | "hour"
    | "minute"
    | "second"
    | "millisecond"
    | "microsecond"
    | "nanosecond";

  /**
   * Rounding mode used by `round()`, `since()`, `until()`, and `toString()`.
   */
  type RoundingMode =
    | "ceil"
    | "floor"
    | "expand"
    | "trunc"
    | "halfCeil"
    | "halfFloor"
    | "halfExpand"
    | "halfTrunc"
    | "halfEven";

  /**
   * Options controlling out-of-range field handling during construction or `with()`.
   */
  interface AssignmentOptions {
    /** Strategy for out-of-range fields: `"constrain"` clamps to valid bounds, and `"reject"` throws `RangeError`. */
    readonly overflow?: "constrain" | "reject";
  }

  /**
   * Options controlling out-of-range field handling during `add()` and `subtract()`.
   */
  interface ArithmeticOptions {
    /** Strategy for out-of-range resulting fields: `"constrain"` clamps to valid bounds, and `"reject"` throws `RangeError`. */
    readonly overflow?: "constrain" | "reject";
  }

  /**
   * Options controlling wall-clock disambiguation around daylight saving time transitions.
   */
  interface DisambiguationOptions {
    /** Strategy for ambiguous or skipped local times (`"compatible"`, `"earlier"`, `"later"`, or `"reject"`). */
    readonly disambiguation?: "compatible" | "earlier" | "later" | "reject";
  }

  /**
   * Options controlling UTC offset handling when parsing or updating a `ZonedDateTime`.
   */
  interface OffsetOptions {
    /** How to reconcile a provided UTC offset with the time zone (`"prefer"`, `"use"`, `"ignore"`, or `"reject"`). */
    readonly offset?: "prefer" | "use" | "ignore" | "reject";
  }

  /**
   * Options controlling whether the calendar annotation appears in `toString()` output.
   */
  interface ShowCalendarOption {
    /** Controls calendar annotation serialization (`"auto"`, `"always"`, `"never"`, or `"critical"`). */
    readonly calendarName?: "auto" | "always" | "never" | "critical";
  }

  /**
   * Precision and rounding options for `toString()`.
   */
  interface ToStringPrecisionOptions {
    /** Number of fractional second digits to output, or `"auto"` to trim trailing zeros. */
    readonly fractionalSecondDigits?: "auto" | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
    /** Rounding mode applied when truncating to `smallestUnit` or `fractionalSecondDigits`. */
    readonly roundingMode?: RoundingMode;
    /** Smallest time unit to include in the formatted string. */
    readonly smallestUnit?: "minute" | "second" | "millisecond" | "microsecond" | "nanosecond";
  }

  /**
   * Serialization options for `Temporal.ZonedDateTime.prototype.toString`.
   */
  interface ZonedDateTimeToStringOptions extends ToStringPrecisionOptions, ShowCalendarOption {
    /** Controls UTC offset serialization (`"auto"` or `"never"`). */
    readonly offset?: "auto" | "never";
    /** Controls time zone annotation serialization (`"auto"`, `"never"`, or `"critical"`). */
    readonly timeZoneName?: "auto" | "never" | "critical";
  }

  /**
   * Options for `since()` and `until()` difference calculations.
   */
  interface DifferenceOptions<TUnit extends Unit = Unit> {
    /** Largest unit to balance the resulting duration into, or `"auto"`. */
    readonly largestUnit?: TUnit | "auto";
    /** Rounding increment for `smallestUnit`. */
    readonly roundingIncrement?: number;
    /** Rounding mode applied when rounding to `smallestUnit`. */
    readonly roundingMode?: RoundingMode;
    /** Smallest unit to round the resulting duration to. */
    readonly smallestUnit?: TUnit;
  }

  /**
   * Target unit or options object accepted by `round()`.
   */
  type RoundTo<TUnit extends Unit> =
    | TUnit
    | {
        /** Rounding increment for `smallestUnit`. */
        readonly roundingIncrement?: number;
        /** Rounding mode applied during rounding. */
        readonly roundingMode?: RoundingMode;
        /** Smallest unit to round to. */
        readonly smallestUnit: TUnit;
      };

  /**
   * Target unit or options object accepted by `Temporal.Duration.prototype.round`.
   */
  type DurationRoundTo =
    | Unit
    | {
        /** Largest unit to balance the duration into, or `"auto"`. */
        readonly largestUnit?: Unit | "auto";
        /** Reference date/time required when balancing or rounding calendar units. */
        readonly relativeTo?:
          | Temporal.PlainDate
          | Temporal.PlainDateTime
          | Temporal.ZonedDateTime
          | string;
        /** Rounding increment for `smallestUnit`. */
        readonly roundingIncrement?: number;
        /** Rounding mode applied during rounding. */
        readonly roundingMode?: RoundingMode;
        /** Smallest unit to round the duration to. */
        readonly smallestUnit?: Unit;
      };

  /**
   * Target unit or options object accepted by `Temporal.Duration.prototype.total`.
   */
  type DurationTotalOf =
    | Unit
    | {
        /** Reference date/time required when calendar units are present. */
        readonly relativeTo?:
          | Temporal.PlainDate
          | Temporal.PlainDateTime
          | Temporal.ZonedDateTime
          | string;
        /** Unit in which to express the total duration. */
        readonly unit: Unit;
      };

  /**
   * Property bag describing a duration in calendar and/or exact time units.
   */
  interface DurationLike {
    /** Number of days. */
    readonly days?: number;
    /** Number of hours. */
    readonly hours?: number;
    /** Number of microseconds. */
    readonly microseconds?: number;
    /** Number of milliseconds. */
    readonly milliseconds?: number;
    /** Number of minutes. */
    readonly minutes?: number;
    /** Number of months. */
    readonly months?: number;
    /** Number of nanoseconds. */
    readonly nanoseconds?: number;
    /** Number of seconds. */
    readonly seconds?: number;
    /** Number of weeks. */
    readonly weeks?: number;
    /** Number of years. */
    readonly years?: number;
  }

  /**
   * Property bag describing a calendar date without time or time zone.
   */
  interface PlainDateLike {
    /** Calendar system identifier. */
    readonly calendar?: CalendarLike;
    /** 1-based day of month. */
    readonly day?: number;
    /** Calendar era identifier (for non-ISO calendars). */
    readonly era?: string;
    /** Year number within `era`. */
    readonly eraYear?: number;
    /** 1-based calendar month number. */
    readonly month?: number;
    /** Calendar-independent month code (for example, `"M06"`). */
    readonly monthCode?: string;
    /** Calendar year. */
    readonly year?: number;
  }

  /**
   * Property bag describing a wall-clock time without date or time zone.
   */
  interface PlainTimeLike {
    /** Hour of day (`0`–`23`). */
    readonly hour?: number;
    /** Microsecond of millisecond (`0`–`999`). */
    readonly microsecond?: number;
    /** Millisecond of second (`0`–`999`). */
    readonly millisecond?: number;
    /** Minute of hour (`0`–`59`). */
    readonly minute?: number;
    /** Nanosecond of microsecond (`0`–`999`). */
    readonly nanosecond?: number;
    /** Second of minute (`0`–`59`). */
    readonly second?: number;
  }

  /**
   * Property bag describing a calendar date and wall-clock time without a time zone.
   */
  interface PlainDateTimeLike extends PlainDateLike, PlainTimeLike {}

  /**
   * Property bag describing a calendar year and month without a day.
   */
  interface PlainYearMonthLike {
    /** Calendar system identifier. */
    readonly calendar?: CalendarLike;
    /** Calendar era identifier. */
    readonly era?: string;
    /** Year number within `era`. */
    readonly eraYear?: number;
    /** 1-based calendar month number. */
    readonly month?: number;
    /** Calendar-independent month code (for example, `"M06"`). */
    readonly monthCode?: string;
    /** Calendar year. */
    readonly year?: number;
  }

  /**
   * Property bag describing a calendar month and day without a year.
   */
  interface PlainMonthDayLike {
    /** Calendar system identifier. */
    readonly calendar?: CalendarLike;
    /** 1-based day of month. */
    readonly day?: number;
    /** 1-based calendar month number. */
    readonly month?: number;
    /** Calendar-independent month code (for example, `"M06"`). */
    readonly monthCode?: string;
    /** Optional reference year used to disambiguate calendar month/day. */
    readonly year?: number;
  }

  /**
   * Property bag describing a time-zone- and calendar-aware date and time.
   */
  interface ZonedDateTimeLike extends PlainDateTimeLike {
    /** UTC offset string (for example, `"-04:00"`). */
    readonly offset?: string;
    /** IANA time zone identifier or `ZonedDateTime`. */
    readonly timeZone?: TimeZoneLike;
  }

  /**
   * Current wall-clock time, UTC instant, and system time zone identifier.
   */
  namespace Now {
    /**
     * Returns the current UTC time as a `Temporal.Instant`.
     *
     * @returns Current UTC `Temporal.Instant`.
     * @example
     * ```ts
     * console.log(Temporal.Now.instant().toString());
     * ```
     */
    function instant(): Temporal.Instant;

    /**
     * Returns the current calendar date in the proleptic Gregorian (`"iso8601"`) calendar for
     * `timeZoneLike` (or the host time zone when omitted).
     *
     * @param timeZoneLike Optional IANA time zone identifier or `ZonedDateTime`.
     * @returns Current `Temporal.PlainDate`.
     * @example
     * ```ts
     * console.log(Temporal.Now.plainDateISO("UTC").toString());
     * ```
     */
    function plainDateISO(timeZoneLike?: Temporal.TimeZoneLike): Temporal.PlainDate;

    /**
     * Returns the current date and wall-clock time in the `"iso8601"` calendar for
     * `timeZoneLike` (or the host time zone when omitted).
     *
     * @param timeZoneLike Optional IANA time zone identifier or `ZonedDateTime`.
     * @returns Current `Temporal.PlainDateTime`.
     * @example
     * ```ts
     * console.log(Temporal.Now.plainDateTimeISO().toString());
     * ```
     */
    function plainDateTimeISO(timeZoneLike?: Temporal.TimeZoneLike): Temporal.PlainDateTime;

    /**
     * Returns the current wall-clock time in the `"iso8601"` calendar for
     * `timeZoneLike` (or the host time zone when omitted).
     *
     * @param timeZoneLike Optional IANA time zone identifier or `ZonedDateTime`.
     * @returns Current `Temporal.PlainTime`.
     * @example
     * ```ts
     * console.log(Temporal.Now.plainTimeISO().toString());
     * ```
     */
    function plainTimeISO(timeZoneLike?: Temporal.TimeZoneLike): Temporal.PlainTime;

    /**
     * Returns the host system's current IANA time zone identifier
     * (for example, `"America/Los_Angeles"` or `"UTC"`).
     *
     * @returns Host IANA time zone identifier.
     * @example
     * ```ts
     * console.log(`Host time zone: ${Temporal.Now.timeZoneId()}`);
     * ```
     */
    function timeZoneId(): string;

    /**
     * Returns the current date, time, and time zone in the `"iso8601"` calendar
     * for `timeZoneLike` (or the host time zone when omitted).
     *
     * @param timeZoneLike Optional IANA time zone identifier or `ZonedDateTime`.
     * @returns Current `Temporal.ZonedDateTime`.
     * @example
     * ```ts
     * console.log(Temporal.Now.zonedDateTimeISO().toString());
     * ```
     */
    function zonedDateTimeISO(timeZoneLike?: Temporal.TimeZoneLike): Temporal.ZonedDateTime;
  }

  /**
   * Immutable span of time across calendar fields (`years`, `months`, `weeks`,
   * `days`) and exact time fields (`hours`, `minutes`, `seconds`,
   * `milliseconds`, `microseconds`, `nanoseconds`).
   *
   * @example
   * ```ts
   * const meeting = Temporal.Duration.from({ hours: 1, minutes: 45 });
   * const extended = meeting.add({ minutes: 30 }).round({ largestUnit: "hours" });
   * console.log(extended.toString(), extended.total({ unit: "minutes" }));
   * ```
   */
  class Duration {
    /** `true` when all fields are `0`. */
    readonly blank: boolean;
    /** Days component value. */
    readonly days: number;
    /** Hours component value. */
    readonly hours: number;
    /** Microseconds component value. */
    readonly microseconds: number;
    /** Milliseconds component value. */
    readonly milliseconds: number;
    /** Minutes component value. */
    readonly minutes: number;
    /** Months component value. */
    readonly months: number;
    /** Nanoseconds component value. */
    readonly nanoseconds: number;
    /** Seconds component value. */
    readonly seconds: number;
    /** Sign of the duration (`-1`, `0`, or `1`). */
    readonly sign: -1 | 0 | 1;
    /** Weeks component value. */
    readonly weeks: number;
    /** Years component value. */
    readonly years: number;

    /**
     * Creates a new `Temporal.Duration` from individual unit counts.
     *
     * @param years Number of years.
     * @param months Number of months.
     * @param weeks Number of weeks.
     * @param days Number of days.
     * @param hours Number of hours.
     * @param minutes Number of minutes.
     * @param seconds Number of seconds.
     * @param milliseconds Number of milliseconds.
     * @param microseconds Number of microseconds.
     * @param nanoseconds Number of nanoseconds.
     * @throws `RangeError` if non-zero fields have mixed signs or non-integer values.
     */
    constructor(
      years?: number,
      months?: number,
      weeks?: number,
      days?: number,
      hours?: number,
      minutes?: number,
      seconds?: number,
      milliseconds?: number,
      microseconds?: number,
      nanoseconds?: number,
    );

    /**
     * Returns a new duration with the absolute value of every component.
     *
     * @returns Non-negative `Temporal.Duration`.
     */
    abs(): Temporal.Duration;
    /**
     * Returns a new duration representing the sum of `this` and `other`.
     *
     * @param other Duration to add.
     * @returns Sum `Temporal.Duration`.
     */
    add(other: Temporal.Duration | Temporal.DurationLike | string): Temporal.Duration;
    /**
     * Compares two durations, returning `-1`, `0`, or `1`. Accepts
     * `{ relativeTo }` when calendar units are present.
     *
     * @param one First duration to compare.
     * @param two Second duration to compare.
     * @param options Optional `{ relativeTo }` reference date/time for calendar units.
     * @returns `-1` if `one < two`, `0` if equal, or `1` if `one > two`.
     */
    static compare(
      one: Temporal.Duration | Temporal.DurationLike | string,
      two: Temporal.Duration | Temporal.DurationLike | string,
      options?: { relativeTo?: Temporal.PlainDate | Temporal.ZonedDateTime | string },
    ): number;
    /**
     * Parses a duration string (e.g., `"PT1H30M"`), `DurationLike`
     * object, or existing `Temporal.Duration`.
     *
     * @param item Duration string, duration-like object, or `Temporal.Duration`.
     * @returns Parsed `Temporal.Duration`.
     */
    static from(item: Temporal.Duration | Temporal.DurationLike | string): Temporal.Duration;
    /**
     * Returns a new duration with the sign of every non-zero component inverted.
     *
     * @returns Negated `Temporal.Duration`.
     */
    negated(): Temporal.Duration;
    /**
     * Rounds and/or balances this duration according to `roundTo`.
     *
     * @param roundTo Target unit or rounding/balancing options.
     * @returns Rounded `Temporal.Duration`.
     */
    round(roundTo: Temporal.DurationRoundTo): Temporal.Duration;
    /**
     * Returns a new duration representing `this` minus `other`.
     *
     * @param other Duration to subtract.
     * @returns Difference `Temporal.Duration`.
     */
    subtract(other: Temporal.Duration | Temporal.DurationLike | string): Temporal.Duration;
    /**
     * Serializes this duration as a duration string for JSON.
     *
     * @returns Serialized duration string.
     */
    toJSON(): string;
    /**
     * Formats this duration using `Intl.DurationFormat`.
     *
     * @param locales Language tag(s).
     * @param options Formatting options passed to `Intl.DurationFormat`.
     * @returns Localized duration string.
     */
    toLocaleString(locales?: string | readonly string[], options?: Record<string, unknown>): string;
    /**
     * Serializes this duration as a duration string.
     *
     * @param options Optional precision and rounding options.
     * @returns Serialized duration string.
     */
    toString(options?: Temporal.ToStringPrecisionOptions): string;
    /**
     * Computes the total length of this duration expressed in a single unit.
     *
     * @param totalOf Target unit or `{ unit, relativeTo }` options.
     * @returns Total duration in the requested unit.
     */
    total(totalOf: Temporal.DurationTotalOf): number;
    /**
     * Returns a new duration with the specified fields replaced.
     *
     * @param durationLike Fields to override.
     * @returns Updated `Temporal.Duration`.
     */
    with(durationLike: Temporal.DurationLike): Temporal.Duration;
  }

  /**
   * Exact point on the UTC timeline with nanosecond precision, independent of
   * calendar or time zone.
   *
   * @example
   * ```ts
   * const instant = Temporal.Instant.from("2026-06-10T15:30:00Z");
   * const later = instant.add({ hours: 2 });
   * const zoned = later.toZonedDateTimeISO("America/New_York");
   * console.log(zoned.toString());
   * ```
   */
  class Instant {
    /** Integer milliseconds since `1970-01-01T00:00:00Z`. */
    readonly epochMilliseconds: number;
    /** Nanoseconds since `1970-01-01T00:00:00Z`. */
    readonly epochNanoseconds: bigint;

    /**
     * Creates a new `Temporal.Instant` from nanoseconds since the Unix epoch.
     *
     * @param epochNanoseconds Nanoseconds since `1970-01-01T00:00:00Z`.
     */
    constructor(epochNanoseconds: bigint);

    /**
     * Returns a new `Instant` advanced by `duration`.
     *
     * @param duration Exact time duration to add.
     * @returns Resulting `Temporal.Instant`.
     */
    add(duration: Temporal.Duration | Temporal.DurationLike | string): Temporal.Instant;
    /**
     * Compares two instants (`-1`, `0`, or `1`).
     *
     * @param one First instant to compare.
     * @param two Second instant to compare.
     * @returns `-1` if `one < two`, `0` if equal, or `1` if `one > two`.
     */
    static compare(one: Temporal.Instant | string, two: Temporal.Instant | string): number;
    /**
     * Checks whether this instant represents the exact same epoch nanosecond as `other`.
     *
     * @param other Instant to compare against.
     * @returns `true` if both instants are equal.
     */
    equals(other: Temporal.Instant | string): boolean;
    /**
     * Parses an instant string with UTC offset or `Z` (e.g., `"2026-06-10T12:00:00Z"`).
     *
     * @param item Existing `Temporal.Instant` or instant string.
     * @returns Parsed `Temporal.Instant`.
     */
    static from(item: Temporal.Instant | string): Temporal.Instant;
    /**
     * Creates an `Instant` from milliseconds since the Unix epoch.
     *
     * @param epochMilliseconds Milliseconds since `1970-01-01T00:00:00Z`.
     * @returns New `Temporal.Instant`.
     */
    static fromEpochMilliseconds(epochMilliseconds: number): Temporal.Instant;
    /**
     * Creates an `Instant` from nanoseconds since the Unix epoch.
     *
     * @param epochNanoseconds Nanoseconds since `1970-01-01T00:00:00Z`.
     * @returns New `Temporal.Instant`.
     */
    static fromEpochNanoseconds(epochNanoseconds: bigint): Temporal.Instant;
    /**
     * Rounds this instant to the specified exact time unit.
     *
     * @param roundTo Target unit or rounding options.
     * @returns Rounded `Temporal.Instant`.
     */
    round(
      roundTo: Temporal.RoundTo<
        "hour" | "minute" | "second" | "millisecond" | "microsecond" | "nanosecond"
      >,
    ): Temporal.Instant;
    /**
     * Returns the elapsed duration from `other` to `this`.
     *
     * @param other Earlier or reference instant.
     * @param options Optional difference balancing and rounding options.
     * @returns Elapsed `Temporal.Duration`.
     */
    since(
      other: Temporal.Instant | string,
      options?: Temporal.DifferenceOptions<
        "hour" | "minute" | "second" | "millisecond" | "microsecond" | "nanosecond"
      >,
    ): Temporal.Duration;
    /**
     * Returns a new `Instant` moved earlier by `duration`.
     *
     * @param duration Exact time duration to subtract.
     * @returns Resulting `Temporal.Instant`.
     */
    subtract(duration: Temporal.Duration | Temporal.DurationLike | string): Temporal.Instant;
    /**
     * Serializes this instant as a UTC timestamp string for JSON.
     *
     * @returns UTC timestamp string.
     */
    toJSON(): string;
    /**
     * Formats this instant using `Intl.DateTimeFormat`.
     *
     * @param locales Language tag(s).
     * @param options Formatting options passed to `Intl.DateTimeFormat`.
     * @returns Localized date/time string.
     */
    toLocaleString(locales?: string | readonly string[], options?: Record<string, unknown>): string;
    /**
     * Serializes this instant as a timestamp string, optionally offset for `timeZone`.
     *
     * @param options Optional time zone and fractional second precision options.
     * @returns Formatted instant string.
     */
    toString(options?: {
      timeZone?: Temporal.TimeZoneLike;
      fractionalSecondDigits?: "auto" | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
    }): string;
    /**
     * Converts this instant to a `Temporal.ZonedDateTime` in the `"iso8601"`
     * calendar for `timeZoneLike`.
     *
     * @param timeZoneLike Target IANA time zone identifier or `ZonedDateTime`.
     * @returns Corresponding `Temporal.ZonedDateTime`.
     */
    toZonedDateTimeISO(timeZoneLike: Temporal.TimeZoneLike): Temporal.ZonedDateTime;
    /**
     * Returns the elapsed duration from `this` to `other`.
     *
     * @param other Target instant.
     * @param options Optional difference balancing and rounding options.
     * @returns Elapsed `Temporal.Duration`.
     */
    until(
      other: Temporal.Instant | string,
      options?: Temporal.DifferenceOptions<
        "hour" | "minute" | "second" | "millisecond" | "microsecond" | "nanosecond"
      >,
    ): Temporal.Duration;
  }

  /**
   * Calendar date without a time of day or time zone (for example,
   * `2026-06-10`).
   *
   * @example
   * ```ts
   * const today = Temporal.PlainDate.from("2026-06-10");
   * const nextMonth = today.add({ months: 1 });
   * console.log(nextMonth.toString(), nextMonth.daysInMonth);
   * ```
   */
  class PlainDate {
    /** Calendar system identifier (for example, `"iso8601"`). */
    readonly calendarId: string;
    /** 1-based day of month. */
    readonly day: number;
    /** 1-based day of week (Monday = `1` through Sunday = `7`). */
    readonly dayOfWeek: number;
    /** 1-based ordinal day of the year. */
    readonly dayOfYear: number;
    /** Total number of days in this date's month. */
    readonly daysInMonth: number;
    /** Number of days in a week for this calendar. */
    readonly daysInWeek: number;
    /** Total number of days in this date's year. */
    readonly daysInYear: number;
    /** Calendar era identifier, or `undefined` if the calendar has no eras. */
    readonly era: string | undefined;
    /** Year number within `era`, or `undefined` if the calendar has no eras. */
    readonly eraYear: number | undefined;
    /** Whether this date's year is a leap year. */
    readonly inLeapYear: boolean;
    /** 1-based calendar month number. */
    readonly month: number;
    /** Calendar-independent month code (for example, `"M06"`). */
    readonly monthCode: string;
    /** Total number of months in this date's year. */
    readonly monthsInYear: number;
    /** 1-based week-of-year number, or `undefined` if not defined by the calendar. */
    readonly weekOfYear: number | undefined;
    /** Calendar year. */
    readonly year: number;
    /** Week-numbering year associated with `weekOfYear`, or `undefined`. */
    readonly yearOfWeek: number | undefined;

    /**
     * Creates a new `Temporal.PlainDate`.
     *
     * @param isoYear Proleptic Gregorian year.
     * @param isoMonth Month (`1`–`12`).
     * @param isoDay Day of month (`1`–`31`).
     * @param calendar Optional calendar system identifier (defaults to `"iso8601"`).
     */
    constructor(isoYear: number, isoMonth: number, isoDay: number, calendar?: string);

    /**
     * Returns a new `PlainDate` advanced by `duration`.
     *
     * @param duration Duration to add.
     * @param options Optional arithmetic overflow options.
     * @returns Resulting `Temporal.PlainDate`.
     */
    add(
      duration: Temporal.Duration | Temporal.DurationLike | string,
      options?: Temporal.ArithmeticOptions,
    ): Temporal.PlainDate;
    /**
     * Compares two plain dates (`-1`, `0`, or `1`).
     *
     * @param one First plain date to compare.
     * @param two Second plain date to compare.
     * @returns `-1` if `one < two`, `0` if equal, or `1` if `one > two`.
     */
    static compare(
      one: Temporal.PlainDate | Temporal.PlainDateLike | string,
      two: Temporal.PlainDate | Temporal.PlainDateLike | string,
    ): number;
    /**
     * Checks whether this date equals `other` in both calendar date and calendar system.
     *
     * @param other Plain date to compare against.
     * @returns `true` if both dates are equal.
     */
    equals(other: Temporal.PlainDate | Temporal.PlainDateLike | string): boolean;
    /**
     * Parses a date string or date-like record.
     *
     * @param item Existing `PlainDate`, date-like object, or date string.
     * @param options Optional assignment overflow options.
     * @returns Parsed `Temporal.PlainDate`.
     */
    static from(
      item: Temporal.PlainDate | Temporal.PlainDateLike | string,
      options?: Temporal.AssignmentOptions,
    ): Temporal.PlainDate;
    /**
     * Returns the calendar duration from `other` to `this`.
     *
     * @param other Reference plain date.
     * @param options Optional difference balancing and rounding options.
     * @returns Elapsed `Temporal.Duration`.
     */
    since(
      other: Temporal.PlainDate | Temporal.PlainDateLike | string,
      options?: Temporal.DifferenceOptions<"year" | "month" | "week" | "day">,
    ): Temporal.Duration;
    /**
     * Returns a new `PlainDate` moved earlier by `duration`.
     *
     * @param duration Duration to subtract.
     * @param options Optional arithmetic overflow options.
     * @returns Resulting `Temporal.PlainDate`.
     */
    subtract(
      duration: Temporal.Duration | Temporal.DurationLike | string,
      options?: Temporal.ArithmeticOptions,
    ): Temporal.PlainDate;
    /**
     * Serializes this date as a calendar date string for JSON.
     *
     * @returns Formatted date string.
     */
    toJSON(): string;
    /**
     * Formats this date using `Intl.DateTimeFormat`.
     *
     * @param locales Language tag(s).
     * @param options Formatting options passed to `Intl.DateTimeFormat`.
     * @returns Localized date string.
     */
    toLocaleString(locales?: string | readonly string[], options?: Record<string, unknown>): string;
    /**
     * Combines this date with an optional wall-clock time into a `PlainDateTime`.
     *
     * @param plainTime Wall-clock time (defaults to `00:00:00`).
     * @returns Combined `Temporal.PlainDateTime`.
     */
    toPlainDateTime(
      plainTime?: Temporal.PlainTime | Temporal.PlainTimeLike | string,
    ): Temporal.PlainDateTime;
    /**
     * Extracts the month and day into a `Temporal.PlainMonthDay`.
     *
     * @returns Corresponding `Temporal.PlainMonthDay`.
     */
    toPlainMonthDay(): Temporal.PlainMonthDay;
    /**
     * Extracts the year and month into a `Temporal.PlainYearMonth`.
     *
     * @returns Corresponding `Temporal.PlainYearMonth`.
     */
    toPlainYearMonth(): Temporal.PlainYearMonth;
    /**
     * Serializes this date as a formatted calendar date string.
     *
     * @param options Optional calendar annotation serialization options.
     * @returns Formatted date string.
     */
    toString(options?: Temporal.ShowCalendarOption): string;
    /**
     * Anchors this date (and optional wall-clock time) to a time zone.
     *
     * @param item Target time zone or `{ timeZone, plainTime }` object.
     * @returns Corresponding `Temporal.ZonedDateTime`.
     */
    toZonedDateTime(
      item:
        | Temporal.TimeZoneLike
        | {
            plainTime?: Temporal.PlainTime | Temporal.PlainTimeLike | string;
            timeZone: Temporal.TimeZoneLike;
          },
    ): Temporal.ZonedDateTime;
    /**
     * Returns the calendar duration from `this` to `other`.
     *
     * @param other Target plain date.
     * @param options Optional difference balancing and rounding options.
     * @returns Elapsed `Temporal.Duration`.
     */
    until(
      other: Temporal.PlainDate | Temporal.PlainDateLike | string,
      options?: Temporal.DifferenceOptions<"year" | "month" | "week" | "day">,
    ): Temporal.Duration;
    /**
     * Returns a new `PlainDate` with the specified fields replaced.
     *
     * @param plainDateLike Fields to override.
     * @param options Optional assignment overflow options.
     * @returns Updated `Temporal.PlainDate`.
     */
    with(
      plainDateLike: Temporal.PlainDateLike,
      options?: Temporal.AssignmentOptions,
    ): Temporal.PlainDate;
    /**
     * Returns a new `PlainDate` representing the same ISO date in `calendar`.
     *
     * @param calendar Target calendar system identifier.
     * @returns `Temporal.PlainDate` using `calendar`.
     */
    withCalendar(calendar: string): Temporal.PlainDate;
  }

  /**
   * Calendar date and wall-clock time without a time zone.
   *
   * @example
   * ```ts
   * const dt = Temporal.PlainDateTime.from("2026-06-10T09:15:30");
   * const rounded = dt.round({ smallestUnit: "minute" });
   * console.log(rounded.toZonedDateTime("Europe/London").toString());
   * ```
   */
  class PlainDateTime {
    /** Calendar system identifier. */
    readonly calendarId: string;
    /** 1-based day of month. */
    readonly day: number;
    /** 1-based day of week. */
    readonly dayOfWeek: number;
    /** 1-based ordinal day of the year. */
    readonly dayOfYear: number;
    /** Total number of days in this month. */
    readonly daysInMonth: number;
    /** Number of days in a week for this calendar. */
    readonly daysInWeek: number;
    /** Total number of days in this year. */
    readonly daysInYear: number;
    /** Calendar era identifier, or `undefined`. */
    readonly era: string | undefined;
    /** Year number within `era`, or `undefined`. */
    readonly eraYear: number | undefined;
    /** Hour of day (`0`–`23`). */
    readonly hour: number;
    /** Whether this year is a leap year. */
    readonly inLeapYear: boolean;
    /** Microsecond component (`0`–`999`). */
    readonly microsecond: number;
    /** Millisecond component (`0`–`999`). */
    readonly millisecond: number;
    /** Minute of hour (`0`–`59`). */
    readonly minute: number;
    /** 1-based calendar month number. */
    readonly month: number;
    /** Calendar-independent month code (for example, `"M06"`). */
    readonly monthCode: string;
    /** Total number of months in this year. */
    readonly monthsInYear: number;
    /** Nanosecond component (`0`–`999`). */
    readonly nanosecond: number;
    /** Second of minute (`0`–`59`). */
    readonly second: number;
    /** 1-based week-of-year number, or `undefined`. */
    readonly weekOfYear: number | undefined;
    /** Calendar year. */
    readonly year: number;
    /** Week-numbering year associated with `weekOfYear`, or `undefined`. */
    readonly yearOfWeek: number | undefined;

    /**
     * Creates a new `Temporal.PlainDateTime`.
     *
     * @param isoYear Proleptic Gregorian year.
     * @param isoMonth Month (`1`–`12`).
     * @param isoDay Day of month (`1`–`31`).
     * @param hour Hour of day (`0`–`23`, default `0`).
     * @param minute Minute of hour (`0`–`59`, default `0`).
     * @param second Second of minute (`0`–`59`, default `0`).
     * @param millisecond Millisecond (`0`–`999`, default `0`).
     * @param microsecond Microsecond (`0`–`999`, default `0`).
     * @param nanosecond Nanosecond (`0`–`999`, default `0`).
     * @param calendar Optional calendar system identifier (defaults to `"iso8601"`).
     */
    constructor(
      isoYear: number,
      isoMonth: number,
      isoDay: number,
      hour?: number,
      minute?: number,
      second?: number,
      millisecond?: number,
      microsecond?: number,
      nanosecond?: number,
      calendar?: string,
    );

    /**
     * Returns a new `PlainDateTime` advanced by `duration`.
     *
     * @param duration Duration to add.
     * @param options Optional arithmetic overflow options.
     * @returns Resulting `Temporal.PlainDateTime`.
     */
    add(
      duration: Temporal.Duration | Temporal.DurationLike | string,
      options?: Temporal.ArithmeticOptions,
    ): Temporal.PlainDateTime;
    /**
     * Compares two `PlainDateTime` values (`-1`, `0`, or `1`).
     *
     * @param one First date-time to compare.
     * @param two Second date-time to compare.
     * @returns `-1` if `one < two`, `0` if equal, or `1` if `one > two`.
     */
    static compare(
      one: Temporal.PlainDateTime | Temporal.PlainDateTimeLike | string,
      two: Temporal.PlainDateTime | Temporal.PlainDateTimeLike | string,
    ): number;
    /**
     * Checks whether this date-time equals `other`.
     *
     * @param other Date-time to compare against.
     * @returns `true` if both date-times and calendars are equal.
     */
    equals(other: Temporal.PlainDateTime | Temporal.PlainDateTimeLike | string): boolean;
    /**
     * Parses a date-time string or object.
     *
     * @param item Existing `PlainDateTime`, date-time-like object, or date-time string.
     * @param options Optional assignment overflow options.
     * @returns Parsed `Temporal.PlainDateTime`.
     */
    static from(
      item: Temporal.PlainDateTime | Temporal.PlainDateTimeLike | string,
      options?: Temporal.AssignmentOptions,
    ): Temporal.PlainDateTime;
    /**
     * Rounds this date-time to the specified unit.
     *
     * @param roundTo Target unit or rounding options.
     * @returns Rounded `Temporal.PlainDateTime`.
     */
    round(
      roundTo: Temporal.RoundTo<
        "day" | "hour" | "minute" | "second" | "millisecond" | "microsecond" | "nanosecond"
      >,
    ): Temporal.PlainDateTime;
    /**
     * Returns the duration from `other` to `this`.
     *
     * @param other Reference date-time.
     * @param options Optional difference balancing and rounding options.
     * @returns Elapsed `Temporal.Duration`.
     */
    since(
      other: Temporal.PlainDateTime | Temporal.PlainDateTimeLike | string,
      options?: Temporal.DifferenceOptions<Unit>,
    ): Temporal.Duration;
    /**
     * Returns a new `PlainDateTime` moved earlier by `duration`.
     *
     * @param duration Duration to subtract.
     * @param options Optional arithmetic overflow options.
     * @returns Resulting `Temporal.PlainDateTime`.
     */
    subtract(
      duration: Temporal.Duration | Temporal.DurationLike | string,
      options?: Temporal.ArithmeticOptions,
    ): Temporal.PlainDateTime;
    /**
     * Serializes this date-time as a formatted string for JSON.
     *
     * @returns Formatted date-time string.
     */
    toJSON(): string;
    /**
     * Formats this date-time using `Intl.DateTimeFormat`.
     *
     * @param locales Language tag(s).
     * @param options Formatting options passed to `Intl.DateTimeFormat`.
     * @returns Localized date/time string.
     */
    toLocaleString(locales?: string | readonly string[], options?: Record<string, unknown>): string;
    /**
     * Extracts the calendar date portion as a `Temporal.PlainDate`.
     *
     * @returns Corresponding `Temporal.PlainDate`.
     */
    toPlainDate(): Temporal.PlainDate;
    /**
     * Extracts the wall-clock time portion as a `Temporal.PlainTime`.
     *
     * @returns Corresponding `Temporal.PlainTime`.
     */
    toPlainTime(): Temporal.PlainTime;
    /**
     * Serializes this date-time as a formatted date-time string.
     *
     * @param options Optional precision, rounding, and calendar annotation options.
     * @returns Formatted date-time string.
     */
    toString(options?: Temporal.ToStringPrecisionOptions & Temporal.ShowCalendarOption): string;
    /**
     * Anchors this date-time to a time zone, disambiguating DST transitions as configured.
     *
     * @param timeZoneLike Target IANA time zone identifier or `ZonedDateTime`.
     * @param options Optional wall-clock disambiguation options.
     * @returns Corresponding `Temporal.ZonedDateTime`.
     */
    toZonedDateTime(
      timeZoneLike: Temporal.TimeZoneLike,
      options?: Temporal.DisambiguationOptions,
    ): Temporal.ZonedDateTime;
    /**
     * Returns the duration from `this` to `other`.
     *
     * @param other Target date-time.
     * @param options Optional difference balancing and rounding options.
     * @returns Elapsed `Temporal.Duration`.
     */
    until(
      other: Temporal.PlainDateTime | Temporal.PlainDateTimeLike | string,
      options?: Temporal.DifferenceOptions<Unit>,
    ): Temporal.Duration;
    /**
     * Returns a new `PlainDateTime` with the specified fields replaced.
     *
     * @param plainDateTimeLike Fields to override.
     * @param options Optional assignment overflow options.
     * @returns Updated `Temporal.PlainDateTime`.
     */
    with(
      plainDateTimeLike: Temporal.PlainDateTimeLike,
      options?: Temporal.AssignmentOptions,
    ): Temporal.PlainDateTime;
    /**
     * Returns a new `PlainDateTime` using `calendar`.
     *
     * @param calendar Target calendar system identifier.
     * @returns `Temporal.PlainDateTime` using `calendar`.
     */
    withCalendar(calendar: string): Temporal.PlainDateTime;
    /**
     * Returns a new `PlainDateTime` with its wall-clock time replaced by `plainTime`
     * (or `00:00:00` when omitted).
     *
     * @param plainTime Replacement wall-clock time.
     * @returns Updated `Temporal.PlainDateTime`.
     */
    withPlainTime(
      plainTime?: Temporal.PlainTime | Temporal.PlainTimeLike | string,
    ): Temporal.PlainDateTime;
  }

  /**
   * Calendar month and day without a year (such as an annual holiday, for
   * example `--06-10`).
   *
   * @example
   * ```ts
   * const anniversary = Temporal.PlainMonthDay.from({ month: 10, day: 15 });
   * console.log(anniversary.toPlainDate({ year: 2027 }).toString());
   * ```
   */
  class PlainMonthDay {
    /** Calendar system identifier. */
    readonly calendarId: string;
    /** 1-based day of month. */
    readonly day: number;
    /** Calendar-independent month code (for example, `"M06"`). */
    readonly monthCode: string;

    /**
     * Creates a new `Temporal.PlainMonthDay`.
     *
     * @param isoMonth Month (`1`–`12`).
     * @param isoDay Day of month (`1`–`31`).
     * @param calendar Optional calendar system identifier (defaults to `"iso8601"`).
     * @param referenceISOYear Optional reference ISO year (defaults to `1972`).
     */
    constructor(isoMonth: number, isoDay: number, calendar?: string, referenceISOYear?: number);

    /**
     * Checks whether this month-day equals `other`.
     *
     * @param other Month-day to compare against.
     * @returns `true` if both values are equal.
     */
    equals(other: Temporal.PlainMonthDay | Temporal.PlainMonthDayLike | string): boolean;
    /**
     * Parses `"--MM-DD"` / `"MM-DD"` strings or `{ month, day }` objects.
     *
     * @param item Existing `PlainMonthDay`, month-day-like object, or month-day string.
     * @param options Optional assignment overflow options.
     * @returns Parsed `Temporal.PlainMonthDay`.
     */
    static from(
      item: Temporal.PlainMonthDay | Temporal.PlainMonthDayLike | string,
      options?: Temporal.AssignmentOptions,
    ): Temporal.PlainMonthDay;
    /**
     * Serializes this month-day as a formatted string for JSON.
     *
     * @returns Formatted month-day string.
     */
    toJSON(): string;
    /**
     * Formats this month-day using `Intl.DateTimeFormat`.
     *
     * @param locales Language tag(s).
     * @param options Formatting options passed to `Intl.DateTimeFormat`.
     * @returns Localized month-day string.
     */
    toLocaleString(locales?: string | readonly string[], options?: Record<string, unknown>): string;
    /**
     * Combines this month-day with a `year` into a full `Temporal.PlainDate`.
     *
     * @param year Object specifying `{ year }`.
     * @returns Corresponding `Temporal.PlainDate`.
     */
    toPlainDate(year: { year: number }): Temporal.PlainDate;
    /**
     * Serializes this month-day as a formatted month-day string.
     *
     * @param options Optional calendar annotation serialization options.
     * @returns Formatted month-day string.
     */
    toString(options?: Temporal.ShowCalendarOption): string;
    /**
     * Returns a new `PlainMonthDay` with the specified fields replaced.
     *
     * @param plainMonthDayLike Fields to override.
     * @param options Optional assignment overflow options.
     * @returns Updated `Temporal.PlainMonthDay`.
     */
    with(
      plainMonthDayLike: Temporal.PlainMonthDayLike,
      options?: Temporal.AssignmentOptions,
    ): Temporal.PlainMonthDay;
  }

  /**
   * Wall-clock time without a date or time zone (for example, `14:30:00`).
   *
   * @example
   * ```ts
   * const alarm = Temporal.PlainTime.from("07:30:00");
   * console.log(alarm.add({ minutes: 45 }).toString());
   * ```
   */
  class PlainTime {
    /** Hour of day (`0`–`23`). */
    readonly hour: number;
    /** Microsecond component (`0`–`999`). */
    readonly microsecond: number;
    /** Millisecond component (`0`–`999`). */
    readonly millisecond: number;
    /** Minute of hour (`0`–`59`). */
    readonly minute: number;
    /** Nanosecond component (`0`–`999`). */
    readonly nanosecond: number;
    /** Second of minute (`0`–`59`). */
    readonly second: number;

    /**
     * Creates a new `Temporal.PlainTime`.
     *
     * @param hour Hour of day (`0`–`23`, default `0`).
     * @param minute Minute of hour (`0`–`59`, default `0`).
     * @param second Second of minute (`0`–`59`, default `0`).
     * @param millisecond Millisecond (`0`–`999`, default `0`).
     * @param microsecond Microsecond (`0`–`999`, default `0`).
     * @param nanosecond Nanosecond (`0`–`999`, default `0`).
     */
    constructor(
      hour?: number,
      minute?: number,
      second?: number,
      millisecond?: number,
      microsecond?: number,
      nanosecond?: number,
    );

    /**
     * Returns a new `PlainTime` advanced by `duration` (wrapping around 24 hours).
     *
     * @param duration Duration to add.
     * @returns Resulting `Temporal.PlainTime`.
     */
    add(duration: Temporal.Duration | Temporal.DurationLike | string): Temporal.PlainTime;
    /**
     * Compares two `PlainTime` values (`-1`, `0`, or `1`).
     *
     * @param one First plain time to compare.
     * @param two Second plain time to compare.
     * @returns `-1` if `one < two`, `0` if equal, or `1` if `one > two`.
     */
    static compare(
      one: Temporal.PlainTime | Temporal.PlainTimeLike | string,
      two: Temporal.PlainTime | Temporal.PlainTimeLike | string,
    ): number;
    /**
     * Checks whether this time equals `other`.
     *
     * @param other Plain time to compare against.
     * @returns `true` if both times are equal.
     */
    equals(other: Temporal.PlainTime | Temporal.PlainTimeLike | string): boolean;
    /**
     * Parses a time string or `{ hour, minute, ... }` object.
     *
     * @param item Existing `PlainTime`, time-like object, or time string.
     * @param options Optional assignment overflow options.
     * @returns Parsed `Temporal.PlainTime`.
     */
    static from(
      item: Temporal.PlainTime | Temporal.PlainTimeLike | string,
      options?: Temporal.AssignmentOptions,
    ): Temporal.PlainTime;
    /**
     * Rounds this time to the specified unit.
     *
     * @param roundTo Target unit or rounding options.
     * @returns Rounded `Temporal.PlainTime`.
     */
    round(
      roundTo: Temporal.RoundTo<
        "hour" | "minute" | "second" | "millisecond" | "microsecond" | "nanosecond"
      >,
    ): Temporal.PlainTime;
    /**
     * Returns the duration from `other` to `this`.
     *
     * @param other Reference plain time.
     * @param options Optional difference balancing and rounding options.
     * @returns Elapsed `Temporal.Duration`.
     */
    since(
      other: Temporal.PlainTime | Temporal.PlainTimeLike | string,
      options?: Temporal.DifferenceOptions<
        "hour" | "minute" | "second" | "millisecond" | "microsecond" | "nanosecond"
      >,
    ): Temporal.Duration;
    /**
     * Returns a new `PlainTime` moved earlier by `duration` (wrapping around 24 hours).
     *
     * @param duration Duration to subtract.
     * @returns Resulting `Temporal.PlainTime`.
     */
    subtract(duration: Temporal.Duration | Temporal.DurationLike | string): Temporal.PlainTime;
    /**
     * Serializes this time as a formatted time string for JSON.
     *
     * @returns Formatted time string.
     */
    toJSON(): string;
    /**
     * Formats this time using `Intl.DateTimeFormat`.
     *
     * @param locales Language tag(s).
     * @param options Formatting options passed to `Intl.DateTimeFormat`.
     * @returns Localized time string.
     */
    toLocaleString(locales?: string | readonly string[], options?: Record<string, unknown>): string;
    /**
     * Serializes this time as a formatted time string.
     *
     * @param options Optional precision and rounding options.
     * @returns Formatted time string.
     */
    toString(options?: Temporal.ToStringPrecisionOptions): string;
    /**
     * Returns the duration from `this` to `other`.
     *
     * @param other Target plain time.
     * @param options Optional difference balancing and rounding options.
     * @returns Elapsed `Temporal.Duration`.
     */
    until(
      other: Temporal.PlainTime | Temporal.PlainTimeLike | string,
      options?: Temporal.DifferenceOptions<
        "hour" | "minute" | "second" | "millisecond" | "microsecond" | "nanosecond"
      >,
    ): Temporal.Duration;
    /**
     * Returns a new `PlainTime` with the specified fields replaced.
     *
     * @param plainTimeLike Fields to override.
     * @param options Optional assignment overflow options.
     * @returns Updated `Temporal.PlainTime`.
     */
    with(
      plainTimeLike: Temporal.PlainTimeLike,
      options?: Temporal.AssignmentOptions,
    ): Temporal.PlainTime;
  }

  /**
   * Calendar year and month without a day (such as a billing cycle or
   * expiration month, for example `2026-06`).
   *
   * @example
   * ```ts
   * const ym = Temporal.PlainYearMonth.from("2026-02");
   * console.log(`Days in ${ym.toString()}: ${ym.daysInMonth}`);
   * ```
   */
  class PlainYearMonth {
    /** Calendar system identifier. */
    readonly calendarId: string;
    /** Total number of days in this month. */
    readonly daysInMonth: number;
    /** Total number of days in this year. */
    readonly daysInYear: number;
    /** Calendar era identifier, or `undefined`. */
    readonly era: string | undefined;
    /** Year number within `era`, or `undefined`. */
    readonly eraYear: number | undefined;
    /** Whether this year is a leap year. */
    readonly inLeapYear: boolean;
    /** 1-based calendar month number. */
    readonly month: number;
    /** Calendar-independent month code (for example, `"M06"`). */
    readonly monthCode: string;
    /** Total number of months in this year. */
    readonly monthsInYear: number;
    /** Calendar year. */
    readonly year: number;

    /**
     * Creates a new `Temporal.PlainYearMonth`.
     *
     * @param isoYear Proleptic Gregorian year.
     * @param isoMonth Month (`1`–`12`).
     * @param calendar Optional calendar system identifier (defaults to `"iso8601"`).
     * @param referenceISODay Optional reference ISO day (defaults to `1`).
     */
    constructor(isoYear: number, isoMonth: number, calendar?: string, referenceISODay?: number);

    /**
     * Returns a new `PlainYearMonth` advanced by `duration`.
     *
     * @param duration Duration to add.
     * @param options Optional arithmetic overflow options.
     * @returns Resulting `Temporal.PlainYearMonth`.
     */
    add(
      duration: Temporal.Duration | Temporal.DurationLike | string,
      options?: Temporal.ArithmeticOptions,
    ): Temporal.PlainYearMonth;
    /**
     * Compares two `PlainYearMonth` values (`-1`, `0`, or `1`).
     *
     * @param one First year-month to compare.
     * @param two Second year-month to compare.
     * @returns `-1` if `one < two`, `0` if equal, or `1` if `one > two`.
     */
    static compare(
      one: Temporal.PlainYearMonth | Temporal.PlainYearMonthLike | string,
      two: Temporal.PlainYearMonth | Temporal.PlainYearMonthLike | string,
    ): number;
    /**
     * Checks whether this year-month equals `other`.
     *
     * @param other Year-month to compare against.
     * @returns `true` if both values are equal.
     */
    equals(other: Temporal.PlainYearMonth | Temporal.PlainYearMonthLike | string): boolean;
    /**
     * Parses `"YYYY-MM"` strings or `{ year, month }` objects.
     *
     * @param item Existing `PlainYearMonth`, year-month-like object, or year-month string.
     * @param options Optional assignment overflow options.
     * @returns Parsed `Temporal.PlainYearMonth`.
     */
    static from(
      item: Temporal.PlainYearMonth | Temporal.PlainYearMonthLike | string,
      options?: Temporal.AssignmentOptions,
    ): Temporal.PlainYearMonth;
    /**
     * Returns the duration in years/months from `other` to `this`.
     *
     * @param other Reference year-month.
     * @param options Optional difference balancing and rounding options.
     * @returns Elapsed `Temporal.Duration`.
     */
    since(
      other: Temporal.PlainYearMonth | Temporal.PlainYearMonthLike | string,
      options?: Temporal.DifferenceOptions<"year" | "month">,
    ): Temporal.Duration;
    /**
     * Returns a new `PlainYearMonth` moved earlier by `duration`.
     *
     * @param duration Duration to subtract.
     * @param options Optional arithmetic overflow options.
     * @returns Resulting `Temporal.PlainYearMonth`.
     */
    subtract(
      duration: Temporal.Duration | Temporal.DurationLike | string,
      options?: Temporal.ArithmeticOptions,
    ): Temporal.PlainYearMonth;
    /**
     * Serializes this year-month as a formatted string for JSON.
     *
     * @returns Formatted year-month string.
     */
    toJSON(): string;
    /**
     * Formats this year-month using `Intl.DateTimeFormat`.
     *
     * @param locales Language tag(s).
     * @param options Formatting options passed to `Intl.DateTimeFormat`.
     * @returns Localized year-month string.
     */
    toLocaleString(locales?: string | readonly string[], options?: Record<string, unknown>): string;
    /**
     * Combines this year-month with a `day` into a full `Temporal.PlainDate`.
     *
     * @param day Object specifying `{ day }`.
     * @returns Corresponding `Temporal.PlainDate`.
     */
    toPlainDate(day: { day: number }): Temporal.PlainDate;
    /**
     * Serializes this year-month as a formatted year-month string.
     *
     * @param options Optional calendar annotation serialization options.
     * @returns Formatted year-month string.
     */
    toString(options?: Temporal.ShowCalendarOption): string;
    /**
     * Returns the duration in years/months from `this` to `other`.
     *
     * @param other Target year-month.
     * @param options Optional difference balancing and rounding options.
     * @returns Elapsed `Temporal.Duration`.
     */
    until(
      other: Temporal.PlainYearMonth | Temporal.PlainYearMonthLike | string,
      options?: Temporal.DifferenceOptions<"year" | "month">,
    ): Temporal.Duration;
    /**
     * Returns a new `PlainYearMonth` with the specified fields replaced.
     *
     * @param plainYearMonthLike Fields to override.
     * @param options Optional assignment overflow options.
     * @returns Updated `Temporal.PlainYearMonth`.
     */
    with(
      plainYearMonthLike: Temporal.PlainYearMonthLike,
      options?: Temporal.AssignmentOptions,
    ): Temporal.PlainYearMonth;
  }

  /**
   * Date and time anchored to both an IANA time zone (or fixed offset) and a
   * calendar system with nanosecond precision.
   *
   * @example
   * ```ts
   * const ny = Temporal.ZonedDateTime.from("2026-06-10T09:00:00[America/New_York]");
   * const tokyo = ny.withTimeZone("Asia/Tokyo");
   * console.log(tokyo.toString(), tokyo.hoursInDay);
   * ```
   */
  class ZonedDateTime {
    /** Calendar system identifier. */
    readonly calendarId: string;
    /** 1-based day of month. */
    readonly day: number;
    /** 1-based day of week. */
    readonly dayOfWeek: number;
    /** 1-based ordinal day of the year. */
    readonly dayOfYear: number;
    /** Total number of days in this month. */
    readonly daysInMonth: number;
    /** Number of days in a week for this calendar. */
    readonly daysInWeek: number;
    /** Total number of days in this year. */
    readonly daysInYear: number;
    /** Integer milliseconds since `1970-01-01T00:00:00Z`. */
    readonly epochMilliseconds: number;
    /** Nanoseconds since `1970-01-01T00:00:00Z`. */
    readonly epochNanoseconds: bigint;
    /** Calendar era identifier, or `undefined`. */
    readonly era: string | undefined;
    /** Year number within `era`, or `undefined`. */
    readonly eraYear: number | undefined;
    /** Hour of day (`0`–`23`). */
    readonly hour: number;
    /** Number of hours in this local day (may differ from `24` on DST transition days). */
    readonly hoursInDay: number;
    /** Whether this year is a leap year. */
    readonly inLeapYear: boolean;
    /** Microsecond component (`0`–`999`). */
    readonly microsecond: number;
    /** Millisecond component (`0`–`999`). */
    readonly millisecond: number;
    /** Minute of hour (`0`–`59`). */
    readonly minute: number;
    /** 1-based calendar month number. */
    readonly month: number;
    /** Calendar-independent month code (for example, `"M06"`). */
    readonly monthCode: string;
    /** Total number of months in this year. */
    readonly monthsInYear: number;
    /** Nanosecond component (`0`–`999`). */
    readonly nanosecond: number;
    /** Formatted UTC offset string at this instant (for example, `"-04:00"`). */
    readonly offset: string;
    /** Signed UTC offset in nanoseconds at this instant. */
    readonly offsetNanoseconds: number;
    /** Second of minute (`0`–`59`). */
    readonly second: number;
    /** IANA time zone identifier or fixed offset identifier. */
    readonly timeZoneId: string;
    /** 1-based week-of-year number, or `undefined`. */
    readonly weekOfYear: number | undefined;
    /** Calendar year. */
    readonly year: number;
    /** Week-numbering year associated with `weekOfYear`, or `undefined`. */
    readonly yearOfWeek: number | undefined;

    /**
     * Creates a new `Temporal.ZonedDateTime`.
     *
     * @param epochNanoseconds Nanoseconds since `1970-01-01T00:00:00Z`.
     * @param timeZone Target IANA time zone identifier or `ZonedDateTime`.
     * @param calendar Optional calendar system identifier (defaults to `"iso8601"`).
     */
    constructor(epochNanoseconds: bigint, timeZone: Temporal.TimeZoneLike, calendar?: string);

    /**
     * Returns a new `ZonedDateTime` advanced by `duration`, respecting DST transitions.
     *
     * @param duration Duration to add.
     * @param options Optional arithmetic overflow options.
     * @returns Resulting `Temporal.ZonedDateTime`.
     */
    add(
      duration: Temporal.Duration | Temporal.DurationLike | string,
      options?: Temporal.ArithmeticOptions,
    ): Temporal.ZonedDateTime;
    /**
     * Compares two `ZonedDateTime` values by exact instant (`-1`, `0`, or `1`).
     *
     * @param one First zoned date-time to compare.
     * @param two Second zoned date-time to compare.
     * @returns `-1` if `one < two`, `0` if equal, or `1` if `one > two`.
     */
    static compare(
      one: Temporal.ZonedDateTime | Temporal.ZonedDateTimeLike | string,
      two: Temporal.ZonedDateTime | Temporal.ZonedDateTimeLike | string,
    ): number;
    /**
     * Checks whether this zoned date-time equals `other` in exact instant, time zone, and calendar.
     *
     * @param other Zoned date-time to compare against.
     * @returns `true` if instant, time zone, and calendar all match.
     */
    equals(other: Temporal.ZonedDateTime | Temporal.ZonedDateTimeLike | string): boolean;
    /**
     * Parses a zoned date-time string (e.g., `"2026-06-10T09:00:00-04:00[America/New_York]"`)
     * or zoned date-time record.
     *
     * @param item Existing `ZonedDateTime`, zoned date-time-like object, or zoned date-time string.
     * @param options Optional overflow, disambiguation, and offset reconciliation options.
     * @returns Parsed `Temporal.ZonedDateTime`.
     */
    static from(
      item: Temporal.ZonedDateTime | Temporal.ZonedDateTimeLike | string,
      options?: Temporal.AssignmentOptions &
        Temporal.DisambiguationOptions &
        Temporal.OffsetOptions,
    ): Temporal.ZonedDateTime;
    /**
     * Returns the next or previous time zone offset transition relative to this instant,
     * or `null` if none exists.
     *
     * @param direction Search direction (`"next"` or `"previous"`, or `{ direction }`).
     * @returns Transition `Temporal.ZonedDateTime`, or `null`.
     */
    getTimeZoneTransition(
      direction: "next" | "previous" | { direction: "next" | "previous" },
    ): Temporal.ZonedDateTime | null;
    /**
     * Rounds this zoned date-time to the specified unit.
     *
     * @param roundTo Target unit or rounding options.
     * @returns Rounded `Temporal.ZonedDateTime`.
     */
    round(
      roundTo: Temporal.RoundTo<
        "day" | "hour" | "minute" | "second" | "millisecond" | "microsecond" | "nanosecond"
      >,
    ): Temporal.ZonedDateTime;
    /**
     * Returns the duration from `other` to `this`.
     *
     * @param other Reference zoned date-time.
     * @param options Optional difference balancing and rounding options.
     * @returns Elapsed `Temporal.Duration`.
     */
    since(
      other: Temporal.ZonedDateTime | Temporal.ZonedDateTimeLike | string,
      options?: Temporal.DifferenceOptions<Unit>,
    ): Temporal.Duration;
    /**
     * Returns a `ZonedDateTime` representing the earliest valid local time on this date
     * (usually `00:00:00`, or the first post-gap time when midnight is skipped by DST).
     *
     * @returns Start-of-day `Temporal.ZonedDateTime`.
     */
    startOfDay(): Temporal.ZonedDateTime;
    /**
     * Returns a new `ZonedDateTime` moved earlier by `duration`, respecting DST transitions.
     *
     * @param duration Duration to subtract.
     * @param options Optional arithmetic overflow options.
     * @returns Resulting `Temporal.ZonedDateTime`.
     */
    subtract(
      duration: Temporal.Duration | Temporal.DurationLike | string,
      options?: Temporal.ArithmeticOptions,
    ): Temporal.ZonedDateTime;
    /**
     * Converts this zoned date-time to its underlying UTC `Temporal.Instant`.
     *
     * @returns Corresponding `Temporal.Instant`.
     */
    toInstant(): Temporal.Instant;
    /**
     * Serializes this zoned date-time as a formatted string for JSON.
     *
     * @returns Formatted zoned date-time string.
     */
    toJSON(): string;
    /**
     * Formats this zoned date-time using `Intl.DateTimeFormat`.
     *
     * @param locales Language tag(s).
     * @param options Formatting options passed to `Intl.DateTimeFormat`.
     * @returns Localized date/time string.
     */
    toLocaleString(locales?: string | readonly string[], options?: Record<string, unknown>): string;
    /**
     * Extracts the local calendar date as a `Temporal.PlainDate`.
     *
     * @returns Corresponding `Temporal.PlainDate`.
     */
    toPlainDate(): Temporal.PlainDate;
    /**
     * Extracts the local date and wall-clock time as a `Temporal.PlainDateTime`.
     *
     * @returns Corresponding `Temporal.PlainDateTime`.
     */
    toPlainDateTime(): Temporal.PlainDateTime;
    /**
     * Extracts the local wall-clock time as a `Temporal.PlainTime`.
     *
     * @returns Corresponding `Temporal.PlainTime`.
     */
    toPlainTime(): Temporal.PlainTime;
    /**
     * Serializes this zoned date-time as a formatted zoned date-time string.
     *
     * @param options Optional precision, calendar, time zone, and offset serialization options.
     * @returns Formatted zoned date-time string.
     */
    toString(options?: Temporal.ZonedDateTimeToStringOptions): string;
    /**
     * Returns the duration from `this` to `other`.
     *
     * @param other Target zoned date-time.
     * @param options Optional difference balancing and rounding options.
     * @returns Elapsed `Temporal.Duration`.
     */
    until(
      other: Temporal.ZonedDateTime | Temporal.ZonedDateTimeLike | string,
      options?: Temporal.DifferenceOptions<Unit>,
    ): Temporal.Duration;
    /**
     * Returns a new `ZonedDateTime` with the specified fields replaced.
     *
     * @param zonedDateTimeLike Fields to override.
     * @param options Optional overflow, disambiguation, and offset reconciliation options.
     * @returns Updated `Temporal.ZonedDateTime`.
     */
    with(
      zonedDateTimeLike: Temporal.ZonedDateTimeLike,
      options?: Temporal.AssignmentOptions &
        Temporal.DisambiguationOptions &
        Temporal.OffsetOptions,
    ): Temporal.ZonedDateTime;
    /**
     * Returns a new `ZonedDateTime` representing the same instant and time zone in `calendar`.
     *
     * @param calendar Target calendar system identifier.
     * @returns `Temporal.ZonedDateTime` using `calendar`.
     */
    withCalendar(calendar: string): Temporal.ZonedDateTime;
    /**
     * Returns a new `ZonedDateTime` on the same local date with its wall-clock
     * time replaced by `plainTime` (or `startOfDay()` when omitted).
     *
     * @param plainTime Replacement wall-clock time.
     * @returns Updated `Temporal.ZonedDateTime`.
     */
    withPlainTime(
      plainTime?: Temporal.PlainTime | Temporal.PlainTimeLike | string,
    ): Temporal.ZonedDateTime;
    /**
     * Returns a new `ZonedDateTime` representing the same exact instant in `timeZone`.
     *
     * @param timeZone Target IANA time zone identifier or `ZonedDateTime`.
     * @returns `Temporal.ZonedDateTime` in `timeZone`.
     */
    withTimeZone(timeZone: Temporal.TimeZoneLike): Temporal.ZonedDateTime;
  }
}
