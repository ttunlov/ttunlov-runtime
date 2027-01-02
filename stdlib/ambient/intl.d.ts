/**
 * Internationalization for dates, numbers, durations, lists, locales, plurals, and text segmentation.
 *
 * @module globalThis/intl
 * @category Globals
 */

/**
 * Ambient internationalization namespace on `globalThis`, grouping
 * all `Intl` constructors (`Collator`, `DateTimeFormat`, `DisplayNames`,
 * `DurationFormat`, `ListFormat`, `Locale`, `NumberFormat`, `PluralRules`,
 * `RelativeTimeFormat`, `Segmenter`) and locale utility functions
 * (`getCanonicalLocales`, `supportedValuesOf`).
 */
declare namespace Intl {
  /**
   * A language tag, an `Intl.Locale`, an array of tags/locales, or `undefined`.
   */
  type LocalesArgument = string | Intl.Locale | readonly (string | Intl.Locale)[] | undefined;

  /**
   * CLDR plural category returned by `Intl.PluralRules`.
   */
  type LDMLPluralRule = "zero" | "one" | "two" | "few" | "many" | "other";

  /**
   * Unicode `kf` collation case-ordering extension value.
   */
  type LocaleCollationCaseFirst = "upper" | "lower" | "false";

  /**
   * Unicode `hc` hour-cycle extension value.
   */
  type LocaleHourCycleKey = "h11" | "h12" | "h23" | "h24";

  /**
   * Time unit accepted by `Intl.RelativeTimeFormat.prototype.format` and `formatToParts`.
   */
  type RelativeTimeFormatUnit =
    | "year"
    | "years"
    | "quarter"
    | "quarters"
    | "month"
    | "months"
    | "week"
    | "weeks"
    | "day"
    | "days"
    | "hour"
    | "hours"
    | "minute"
    | "minutes"
    | "second"
    | "seconds";

  /**
   * Date, epoch millisecond number, or `Temporal` value accepted by `Intl.DateTimeFormat`.
   */
  type DateTimeFormattable =
    | Date
    | number
    | Temporal.Instant
    | Temporal.PlainDate
    | Temporal.PlainDateTime
    | Temporal.PlainMonthDay
    | Temporal.PlainTime
    | Temporal.PlainYearMonth
    | Temporal.ZonedDateTime;

  /**
   * A single token part returned by `Intl.DateTimeFormat.prototype.formatToParts`.
   */
  interface DateTimeFormatPart {
    /** Token category (for example, `"year"`, `"month"`, `"day"`, or `"literal"`). */
    type: string;
    /** Formatted substring for this token. */
    value: string;
  }

  /**
   * A single token part returned by `Intl.DateTimeFormat.prototype.formatRangeToParts`.
   */
  interface DateTimeRangeFormatPart {
    /** Whether this token belongs to the start date, end date, or shared range text. */
    source: "startRange" | "endRange" | "shared";
    /** Token category (for example, `"year"`, `"month"`, `"day"`, or `"literal"`). */
    type: string;
    /** Formatted substring for this token. */
    value: string;
  }

  /**
   * Configuration options for `Intl.Collator`.
   */
  interface CollatorOptions {
    /** Whether upper or lower case should sort first. */
    caseFirst?: LocaleCollationCaseFirst;
    /** Whether punctuation should be ignored. */
    ignorePunctuation?: boolean;
    /** Locale matching algorithm (`"lookup"` or `"best fit"`). */
    localeMatcher?: "lookup" | "best fit";
    /** Whether numeric collation should be used so `"1" < "2" < "10"`. */
    numeric?: boolean;
    /** Which differences in the strings should lead to non-zero comparison results. */
    sensitivity?: "base" | "accent" | "case" | "variant";
    /** Purpose of the comparison (`"sort"` or `"search"`). */
    usage?: "sort" | "search";
  }

  /**
   * Resolved configuration returned by `Intl.Collator.prototype.resolvedOptions`.
   */
  interface ResolvedCollatorOptions {
    /** Resolved case-first ordering. */
    caseFirst: string;
    /** Resolved collation identifier. */
    collation: string;
    /** Whether punctuation is ignored. */
    ignorePunctuation: boolean;
    /** Resolved locale tag. */
    locale: string;
    /** Whether numeric collation is enabled. */
    numeric: boolean;
    /** Resolved comparison sensitivity. */
    sensitivity: string;
    /** Resolved comparison usage. */
    usage: string;
  }

  /**
   * Enables language-sensitive string comparison.
   *
   * @example
   * ```ts
   * const collator = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });
   * console.log(["item10", "item2", "item1"].sort(collator.compare));
   * ```
   */
  interface Collator {
    /**
     * Compares two strings according to the collator's sort order.
     *
     * @param x First string.
     * @param y Second string.
     * @returns Negative if `x` sorts before `y`, positive if after, or `0` if equivalent.
     */
    compare(x: string, y: string): number;
    /**
     * Returns the resolved locale and collation options.
     *
     * @returns Resolved collator options.
     */
    resolvedOptions(): Intl.ResolvedCollatorOptions;
  }

  /**
   * Configuration options for `Intl.DateTimeFormat`.
   */
  interface DateTimeFormatOptions {
    /** Calendar identifier (for example, `"gregory"` or `"iso8601"`). */
    calendar?: string;
    /** Preset date formatting style. */
    dateStyle?: "full" | "long" | "medium" | "short";
    /** Day-of-month formatting style. */
    day?: "numeric" | "2-digit";
    /** Day period formatting style (`"in the morning"`, etc.). */
    dayPeriod?: "narrow" | "short" | "long";
    /** Era formatting style. */
    era?: "long" | "short" | "narrow";
    /** Format matching algorithm (`"best fit"` or `"basic"`). */
    formatMatcher?: "best fit" | "basic";
    /** Number of fractional second digits to display. */
    fractionalSecondDigits?: 1 | 2 | 3;
    /** Hour formatting style. */
    hour?: "numeric" | "2-digit";
    /** Whether to use 12-hour time instead of 24-hour time. */
    hour12?: boolean;
    /** Explicit hour cycle override (`"h11"`, `"h12"`, `"h23"`, or `"h24"`). */
    hourCycle?: LocaleHourCycleKey;
    /** Locale matching algorithm (`"lookup"` or `"best fit"`). */
    localeMatcher?: "lookup" | "best fit";
    /** Minute formatting style. */
    minute?: "numeric" | "2-digit";
    /** Month formatting style. */
    month?: "numeric" | "2-digit" | "long" | "short" | "narrow";
    /** Numbering system identifier (for example, `"latn"` or `"arab"`). */
    numberingSystem?: string;
    /** Second formatting style. */
    second?: "numeric" | "2-digit";
    /** Preset time formatting style. */
    timeStyle?: "full" | "long" | "medium" | "short";
    /** IANA time zone name (for example, `"UTC"` or `"America/New_York"`). */
    timeZone?: string;
    /** Time zone name formatting style. */
    timeZoneName?: "short" | "long" | "shortOffset" | "longOffset" | "shortGeneric" | "longGeneric";
    /** Weekday formatting style. */
    weekday?: "long" | "short" | "narrow";
    /** Year formatting style. */
    year?: "numeric" | "2-digit";
  }

  /**
   * Resolved configuration returned by `Intl.DateTimeFormat.prototype.resolvedOptions`.
   */
  interface ResolvedDateTimeFormatOptions {
    /** Resolved calendar identifier. */
    calendar: string;
    /** Resolved preset date style. */
    dateStyle?: "full" | "long" | "medium" | "short";
    /** Resolved day formatting style. */
    day?: string;
    /** Resolved day period formatting style. */
    dayPeriod?: string;
    /** Resolved era formatting style. */
    era?: string;
    /** Resolved fractional second digits count. */
    fractionalSecondDigits?: 1 | 2 | 3;
    /** Resolved hour formatting style. */
    hour?: string;
    /** Whether 12-hour clock formatting is active. */
    hour12?: boolean;
    /** Resolved hour cycle, if applicable. */
    hourCycle?: LocaleHourCycleKey;
    /** Resolved locale tag. */
    locale: string;
    /** Resolved minute formatting style. */
    minute?: string;
    /** Resolved month formatting style. */
    month?: string;
    /** Resolved numbering system identifier. */
    numberingSystem: string;
    /** Resolved second formatting style. */
    second?: string;
    /** Resolved preset time style. */
    timeStyle?: "full" | "long" | "medium" | "short";
    /** Resolved IANA time zone identifier. */
    timeZone: string;
    /** Resolved time zone name formatting style. */
    timeZoneName?: string;
    /** Resolved weekday formatting style. */
    weekday?: string;
    /** Resolved year formatting style. */
    year?: string;
  }

  /**
   * Formats JavaScript `Date`, epoch millisecond numbers, and all `Temporal`
   * date/time types (`Instant`, `ZonedDateTime`, `PlainDate`, `PlainTime`,
   * `PlainDateTime`, `PlainYearMonth`, `PlainMonthDay`) according to locale
   * conventions.
   *
   * @example
   * ```ts
   * const formatter = new Intl.DateTimeFormat("en-US", {
   *   dateStyle: "medium",
   *   timeStyle: "short",
   * });
   *
   * const start = Temporal.PlainDate.from("2026-06-10");
   * const end = Temporal.PlainDate.from("2026-06-14");
   * console.log(formatter.formatRange(start, end));
   * ```
   */
  interface DateTimeFormat {
    /**
     * Formats a single date/time value into a localized string.
     *
     * @param date Date, epoch milliseconds, or `Temporal` value to format (defaults to current time).
     * @returns Localized date/time string.
     */
    format(date?: DateTimeFormattable): string;
    /**
     * Formats a date or `Temporal` range concisely, collapsing shared fields where appropriate.
     *
     * @param startDate Start of the range.
     * @param endDate End of the range.
     * @returns Localized date/time range string.
     */
    formatRange(startDate: DateTimeFormattable, endDate: DateTimeFormattable): string;
    /**
     * Returns an array of `{ type, value, source }` token parts for custom range rendering.
     *
     * @param startDate Start of the range.
     * @param endDate End of the range.
     * @returns Array of formatted range token parts.
     */
    formatRangeToParts(
      startDate: DateTimeFormattable,
      endDate: DateTimeFormattable,
    ): Intl.DateTimeRangeFormatPart[];
    /**
     * Returns an array of `{ type, value }` token parts for a single date/time value.
     *
     * @param date Date, epoch milliseconds, or `Temporal` value to format (defaults to current time).
     * @returns Array of formatted token parts.
     */
    formatToParts(date?: DateTimeFormattable): Intl.DateTimeFormatPart[];
    /**
     * Returns the resolved locale and date/time formatting options.
     *
     * @returns Resolved date/time format options.
     */
    resolvedOptions(): Intl.ResolvedDateTimeFormatOptions;
  }

  /**
   * A single token part returned by `Intl.NumberFormat.prototype.formatToParts`.
   */
  interface NumberFormatPart {
    /** Token category (for example, `"integer"`, `"decimal"`, `"currency"`, or `"literal"`). */
    type: string;
    /** Formatted substring for this token. */
    value: string;
  }

  /**
   * A single token part returned by `Intl.NumberFormat.prototype.formatRangeToParts`.
   */
  interface NumberRangeFormatPart {
    /** Whether this token belongs to the start value, end value, or shared range text. */
    source: "startRange" | "endRange" | "shared";
    /** Token category (for example, `"integer"`, `"currency"`, or `"literal"`). */
    type: string;
    /** Formatted substring for this token. */
    value: string;
  }

  /**
   * Configuration options for `Intl.NumberFormat`.
   */
  interface NumberFormatOptions {
    /** Compact notation display length (`"short"` or `"long"`). */
    compactDisplay?: "short" | "long";
    /** Currency code (required when `style` is `"currency"`). */
    currency?: string;
    /** Currency sign formatting (`"standard"` or `"accounting"`). */
    currencySign?: "standard" | "accounting";
    /** Locale matching algorithm (`"lookup"` or `"best fit"`). */
    localeMatcher?: "lookup" | "best fit";
    /** Maximum number of fraction digits to use. */
    maximumFractionDigits?: number;
    /** Maximum number of significant digits to use. */
    maximumSignificantDigits?: number;
    /** Minimum number of fraction digits to use. */
    minimumFractionDigits?: number;
    /** Minimum number of integer digits to use. */
    minimumIntegerDigits?: number;
    /** Minimum number of significant digits to use. */
    minimumSignificantDigits?: number;
    /** Formatting notation (`"standard"`, `"scientific"`, `"engineering"`, or `"compact"`). */
    notation?: "standard" | "scientific" | "engineering" | "compact";
    /** Numbering system identifier. */
    numberingSystem?: string;
    /** When to display the sign for the number. */
    signDisplay?: "auto" | "never" | "always" | "exceptZero" | "negative";
    /** Unit identifier (required when `style` is `"unit"`). */
    unit?: string;
    /** Unit display style (`"short"`, `"long"`, or `"narrow"`). */
    unitDisplay?: "short" | "long" | "narrow";
  }

  /**
   * Resolved configuration returned by `Intl.NumberFormat.prototype.resolvedOptions`.
   */
  interface ResolvedNumberFormatOptions {
    /** Resolved compact display style, if applicable. */
    compactDisplay?: "short" | "long";
    /** Resolved currency code, if applicable. */
    currency?: string;
    /** Resolved currency sign mode, if applicable. */
    currencySign?: string;
    /** Resolved locale tag. */
    locale: string;
    /** Resolved maximum fraction digits, if applicable. */
    maximumFractionDigits?: number;
    /** Resolved maximum significant digits, if applicable. */
    maximumSignificantDigits?: number;
    /** Resolved minimum fraction digits, if applicable. */
    minimumFractionDigits?: number;
    /** Resolved minimum integer digits. */
    minimumIntegerDigits: number;
    /** Resolved minimum significant digits, if applicable. */
    minimumSignificantDigits?: number;
    /** Resolved notation. */
    notation: "standard" | "scientific" | "engineering" | "compact";
    /** Resolved numbering system identifier. */
    numberingSystem: string;
    /** Resolved sign display mode. */
    signDisplay: "auto" | "never" | "always" | "exceptZero" | "negative";
    /** Resolved unit identifier, if applicable. */
    unit?: string;
    /** Resolved unit display style, if applicable. */
    unitDisplay?: string;
  }

  /**
   * Formats numbers and `bigint` values as decimals, currencies, percentages,
   * compact notation, or physical units.
   *
   * @example
   * ```ts
   * const priceFmt = new Intl.NumberFormat("en-US", {
   *   style: "currency",
   *   currency: "USD",
   * });
   * console.log(priceFmt.format(1499.5));
   * ```
   */
  interface NumberFormat {
    /**
     * Formats `value` as a localized string.
     *
     * @param value Number or `bigint` to format.
     * @returns Localized number string.
     */
    format(value: number | bigint): string;
    /**
     * Formats a numeric range `[start, end]`.
     *
     * @param start Range start value.
     * @param end Range end value.
     * @returns Localized numeric range string.
     */
    formatRange(start: number | bigint, end: number | bigint): string;
    /**
     * Returns token parts for a numeric range.
     *
     * @param start Range start value.
     * @param end Range end value.
     * @returns Array of formatted range token parts.
     */
    formatRangeToParts(start: number | bigint, end: number | bigint): Intl.NumberRangeFormatPart[];
    /**
     * Returns token parts for `value`.
     *
     * @param value Number or `bigint` to format.
     * @returns Array of formatted token parts.
     */
    formatToParts(value: number | bigint): Intl.NumberFormatPart[];
    /**
     * Returns the resolved locale and number formatting options.
     *
     * @returns Resolved number format options.
     */
    resolvedOptions(): Intl.ResolvedNumberFormatOptions;
  }

  /**
   * Configuration options for `Intl.DisplayNames`.
   */
  interface DisplayNamesOptions {
    /** Behavior when a code has no localized name (`"code"` returns the input code, `"none"` returns `undefined`). */
    fallback?: "code" | "none";
    /** Locale matching algorithm (`"lookup"` or `"best fit"`). */
    localeMatcher?: "lookup" | "best fit";
    /** Formatting length style (`"long"`, `"short"`, or `"narrow"`). */
    style?: "long" | "short" | "narrow";
    /** Category of codes to translate into display names. */
    type: "language" | "region" | "script" | "currency" | "calendar" | "dateTimeField";
  }

  /**
   * Resolved configuration returned by `Intl.DisplayNames.prototype.resolvedOptions`.
   */
  interface ResolvedDisplayNamesOptions {
    /** Resolved fallback behavior. */
    fallback: "code" | "none";
    /** Resolved locale tag. */
    locale: string;
    /** Resolved formatting length style. */
    style: "long" | "short" | "narrow";
    /** Resolved display name category. */
    type: "language" | "region" | "script" | "currency" | "calendar" | "dateTimeField";
  }

  /**
   * Translates language, region, script, currency, calendar, and date/time
   * field codes into localized display names.
   *
   * @example
   * ```ts
   * const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
   * console.log(regionNames.of("JP"));
   * ```
   */
  class DisplayNames {
    /**
     * Creates a new `Intl.DisplayNames` instance.
     *
     * @param locales Target display locale(s).
     * @param options Must specify `type` (`"language" | "region" | "script" | "currency" | "calendar" | "dateTimeField"`), with optional `style` and `fallback`.
     * @throws `TypeError` if `options.type` is missing, or `RangeError` on invalid locale tags.
     */
    constructor(locales: Intl.LocalesArgument, options: Intl.DisplayNamesOptions);
    /**
     * Returns the localized display name for `code`, or `undefined` when
     * `fallback: "none"` and the code is unknown.
     *
     * @param code Identifier code to translate.
     * @returns Localized display name, or `undefined` if unknown with `fallback: "none"`.
     */
    of(code: string): string | undefined;
    /**
     * Returns the resolved locale and display options.
     *
     * @returns Resolved display names options.
     */
    resolvedOptions(): Intl.ResolvedDisplayNamesOptions;
    /**
     * Returns the subset of `locales` supported by `Intl.DisplayNames`.
     *
     * @param locales Language tag(s) to check.
     * @param options Optional locale matching options.
     * @returns Array of supported locale tags.
     */
    static supportedLocalesOf(
      locales?: Intl.LocalesArgument,
      options?: { localeMatcher?: "lookup" | "best fit" },
    ): string[];
  }

  /**
   * Configuration options for `Intl.DurationFormat`.
   */
  interface DurationFormatOptions {
    /** Locale matching algorithm (`"lookup"` or `"best fit"`). */
    localeMatcher?: "lookup" | "best fit";
    /** Formatting style (`"long"`, `"short"`, `"narrow"`, or `"digital"`). */
    style?: "long" | "short" | "narrow" | "digital";
  }

  /**
   * A single token part returned by `Intl.DurationFormat.prototype.formatToParts`.
   */
  interface DurationFormatPart {
    /** Token category (for example, `"integer"`, `"unit"`, or `"literal"`). */
    type: string;
    /** Duration unit associated with this token, if applicable. */
    unit?: string;
    /** Formatted substring for this token. */
    value: string;
  }

  /**
   * Resolved configuration returned by `Intl.DurationFormat.prototype.resolvedOptions`.
   */
  interface ResolvedDurationFormatOptions {
    /** Resolved locale tag. */
    locale: string;
    /** Resolved numbering system identifier. */
    numberingSystem: string;
    /** Resolved formatting style. */
    style: "long" | "short" | "narrow" | "digital";
  }

  /**
   * Formats `Temporal.Duration` instances and duration-like objects according
   * to locale conventions.
   *
   * @example
   * ```ts
   * const fmt = new Intl.DurationFormat("en-US", { style: "long" });
   * const elapsed = Temporal.Duration.from({ hours: 2, minutes: 15, seconds: 30 });
   * console.log(fmt.format(elapsed));
   * ```
   */
  class DurationFormat {
    /**
     * Creates a new `Intl.DurationFormat` instance.
     *
     * @param locales Language tag(s).
     * @param options Formatting style (`"long" | "short" | "narrow" | "digital"`) and per-unit visibility/style overrides.
     */
    constructor(locales?: Intl.LocalesArgument, options?: Intl.DurationFormatOptions);
    /**
     * Formats `duration` into a localized string.
     *
     * @param duration A `Temporal.Duration` or duration-like object.
     * @returns Localized duration string.
     */
    format(duration: Temporal.DurationLike): string;
    /**
     * Returns an array of `{ type, value, unit? }` parts for `duration`.
     *
     * @param duration A `Temporal.Duration` or duration-like object.
     * @returns Array of formatted duration token parts.
     */
    formatToParts(duration: Temporal.DurationLike): Intl.DurationFormatPart[];
    /**
     * Returns the resolved locale and per-unit formatting options.
     *
     * @returns Resolved duration format options.
     */
    resolvedOptions(): Intl.ResolvedDurationFormatOptions;
    /**
     * Returns the subset of `locales` supported by `Intl.DurationFormat`.
     *
     * @param locales Language tag(s) to check.
     * @param options Optional locale matching options.
     * @returns Array of supported locale tags.
     */
    static supportedLocalesOf(
      locales?: Intl.LocalesArgument,
      options?: { localeMatcher?: "lookup" | "best fit" },
    ): string[];
  }

  /**
   * Configuration options for `Intl.ListFormat`.
   */
  interface ListFormatOptions {
    /** Locale matching algorithm (`"lookup"` or `"best fit"`). */
    localeMatcher?: "lookup" | "best fit";
    /** Formatting length style (`"long"`, `"short"`, or `"narrow"`). */
    style?: "long" | "short" | "narrow";
    /** List semantics: `"conjunction"` ("and"), `"disjunction"` ("or"), or `"unit"`. */
    type?: "conjunction" | "disjunction" | "unit";
  }

  /**
   * Resolved configuration returned by `Intl.ListFormat.prototype.resolvedOptions`.
   */
  interface ResolvedListFormatOptions {
    /** Resolved locale tag. */
    locale: string;
    /** Resolved formatting length style. */
    style: "long" | "short" | "narrow";
    /** Resolved list type. */
    type: "conjunction" | "disjunction" | "unit";
  }

  /**
   * Joins lists of strings using locale-appropriate conjunctions, disjunctions,
   * or unit separators.
   *
   * @example
   * ```ts
   * const listFmt = new Intl.ListFormat("en-US", { style: "long", type: "conjunction" });
   * console.log(listFmt.format(["Windows", "macOS", "Linux"]));
   * ```
   */
  class ListFormat {
    /**
     * Creates a new `Intl.ListFormat` instance.
     *
     * @param locales Language tag(s).
     * @param options `type` (`"conjunction" | "disjunction" | "unit"`) and `style` (`"long" | "short" | "narrow"`).
     */
    constructor(locales?: Intl.LocalesArgument, options?: Intl.ListFormatOptions);
    /**
     * Formats `list` into a single localized string.
     *
     * @param list Iterable of strings to join.
     * @returns Localized list string.
     */
    format(list: Iterable<string>): string;
    /**
     * Returns an array of `"element"` and `"literal"` parts.
     *
     * @param list Iterable of strings to format.
     * @returns Array of element and literal parts.
     */
    formatToParts(list: Iterable<string>): { type: "element" | "literal"; value: string }[];
    /**
     * Returns the resolved locale, `type`, and `style`.
     *
     * @returns Resolved list format options.
     */
    resolvedOptions(): Intl.ResolvedListFormatOptions;
    /**
     * Returns the subset of `locales` supported by `Intl.ListFormat`.
     *
     * @param locales Language tag(s) to check.
     * @param options Optional list format options.
     * @returns Array of supported locale tags.
     */
    static supportedLocalesOf(
      locales: Intl.LocalesArgument,
      options?: Intl.ListFormatOptions,
    ): string[];
  }

  /**
   * Subtag and Unicode extension overrides for `Intl.Locale`.
   */
  interface LocaleOptions {
    /** Unicode `ca` calendar extension override. */
    calendar?: string;
    /** Unicode `kf` case-first collation extension override. */
    caseFirst?: LocaleCollationCaseFirst;
    /** Unicode `co` collation extension override. */
    collation?: string;
    /** Unicode `hc` hour-cycle extension override. */
    hourCycle?: LocaleHourCycleKey;
    /** Primary language subtag override. */
    language?: string;
    /** Unicode `nu` numbering system extension override. */
    numberingSystem?: string;
    /** Unicode `kn` numeric collation flag override. */
    numeric?: boolean;
    /** Region subtag override. */
    region?: string;
    /** Script subtag override. */
    script?: string;
  }

  /**
   * Parses, manipulates, and canonicalizes Unicode locale identifiers.
   *
   * @example
   * ```ts
   * const locale = new Intl.Locale("en-US", { hourCycle: "h23", calendar: "gregory" });
   * console.log(locale.toString(), locale.maximize().script);
   * ```
   */
  class Locale {
    /** Language, script, and region subtags without Unicode extensions. */
    readonly baseName: string;
    /** Unicode `ca` extension value, if present. */
    readonly calendar?: string;
    /** Unicode `kf` extension value (`"upper" | "lower" | "false"`). */
    readonly caseFirst?: Intl.LocaleCollationCaseFirst;
    /** Unicode `co` extension value, if present. */
    readonly collation?: string;
    /** Unicode `hc` extension value (`"h11" | "h12" | "h23" | "h24"`). */
    readonly hourCycle?: Intl.LocaleHourCycleKey;
    /** Primary language subtag. */
    readonly language: string;
    /** Unicode `nu` extension value, if present. */
    readonly numberingSystem?: string;
    /** Unicode `kn` numeric collation flag. */
    readonly numeric?: boolean;
    /** Region subtag, if present. */
    readonly region?: string;
    /** Script subtag, if present. */
    readonly script?: string;

    /**
     * Creates a new `Intl.Locale` instance.
     *
     * @param tag Locale string or existing `Intl.Locale`.
     * @param options Optional subtag overrides (`language`, `script`, `region`, `calendar`, `collation`, `hourCycle`, `numberingSystem`, `caseFirst`, `numeric`).
     * @throws `RangeError` if `tag` or any option subtag is malformed.
     */
    constructor(tag: Intl.Locale | string, options?: Intl.LocaleOptions);

    /**
     * Returns a new `Intl.Locale` with likely script and region subtags added.
     *
     * @returns Maximized `Intl.Locale`.
     */
    maximize(): Intl.Locale;
    /**
     * Returns a new `Intl.Locale` with redundant likely subtags removed.
     *
     * @returns Minimized `Intl.Locale`.
     */
    minimize(): Intl.Locale;
    /**
     * Returns the canonicalized locale tag string.
     *
     * @returns Canonicalized locale identifier.
     */
    toString(): string;
  }

  /**
   * Configuration options for `Intl.PluralRules`.
   */
  interface PluralRulesOptions {
    /** Locale matching algorithm (`"lookup"` or `"best fit"`). */
    localeMatcher?: "lookup" | "best fit";
    /** Maximum number of fraction digits to use. */
    maximumFractionDigits?: number;
    /** Minimum number of fraction digits to use. */
    minimumFractionDigits?: number;
    /** Minimum number of integer digits to use. */
    minimumIntegerDigits?: number;
    /** Plural rule type (`"cardinal"` or `"ordinal"`). */
    type?: "cardinal" | "ordinal";
  }

  /**
   * Resolved configuration returned by `Intl.PluralRules.prototype.resolvedOptions`.
   */
  interface ResolvedPluralRulesOptions {
    /** Resolved locale tag. */
    locale: string;
    /** Resolved maximum fraction digits. */
    maximumFractionDigits: number;
    /** Resolved minimum fraction digits. */
    minimumFractionDigits: number;
    /** Resolved minimum integer digits. */
    minimumIntegerDigits: number;
    /** Plural categories used by the resolved locale and type. */
    pluralCategories: LDMLPluralRule[];
    /** Resolved plural rule type. */
    type: "cardinal" | "ordinal";
  }

  /**
   * Determines the CLDR plural category (`"zero" | "one" | "two" | "few" | "many" | "other"`)
   * for numbers and numeric ranges.
   *
   * @example
   * ```ts
   * const ordinals = new Intl.PluralRules("en-US", { type: "ordinal" });
   * console.log(`3 -> ${ordinals.select(3)}`);
   * ```
   */
  class PluralRules {
    /**
     * Creates a new `Intl.PluralRules` instance.
     *
     * @param locales Language tag(s).
     * @param options `type` (`"cardinal" | "ordinal"`) and digit/rounding options.
     */
    constructor(locales?: Intl.LocalesArgument, options?: Intl.PluralRulesOptions);
    /**
     * Returns the resolved locale and plural rule options.
     *
     * @returns Resolved plural rules options.
     */
    resolvedOptions(): Intl.ResolvedPluralRulesOptions;
    /**
     * Returns the plural category string for `count`.
     *
     * @param count Number to classify.
     * @returns CLDR plural category for `count`.
     */
    select(count: number): Intl.LDMLPluralRule;
    /**
     * Returns the plural category string for the range `start` to `end`.
     *
     * @param start Start of the numeric range.
     * @param end End of the numeric range.
     * @returns CLDR plural category for the range.
     */
    selectRange(start: number, end: number): Intl.LDMLPluralRule;
    /**
     * Returns the subset of `locales` supported by `Intl.PluralRules`.
     *
     * @param locales Language tag(s) to check.
     * @param options Optional locale matching options.
     * @returns Array of supported locale tags.
     */
    static supportedLocalesOf(
      locales: Intl.LocalesArgument,
      options?: { localeMatcher?: "lookup" | "best fit" },
    ): string[];
  }

  /**
   * Configuration options for `Intl.RelativeTimeFormat`.
   */
  interface RelativeTimeFormatOptions {
    /** Locale matching algorithm (`"lookup"` or `"best fit"`). */
    localeMatcher?: "lookup" | "best fit";
    /** Whether output always uses numeric values (`"always"`) or allows phrases such as `"yesterday"` (`"auto"`). */
    numeric?: "always" | "auto";
    /** Formatting length style (`"long"`, `"short"`, or `"narrow"`). */
    style?: "long" | "short" | "narrow";
  }

  /**
   * A single token part returned by `Intl.RelativeTimeFormat.prototype.formatToParts`.
   */
  interface RelativeTimeFormatPart {
    /** Token category (for example, `"integer"` or `"literal"`). */
    type: string;
    /** Relative time unit associated with this token, if applicable. */
    unit?: string;
    /** Formatted substring for this token. */
    value: string;
  }

  /**
   * Resolved configuration returned by `Intl.RelativeTimeFormat.prototype.resolvedOptions`.
   */
  interface ResolvedRelativeTimeFormatOptions {
    /** Resolved locale tag. */
    locale: string;
    /** Resolved numbering system identifier. */
    numberingSystem: string;
    /** Resolved numeric formatting mode. */
    numeric: "always" | "auto";
    /** Resolved formatting length style. */
    style: "long" | "short" | "narrow";
  }

  /**
   * Formats numeric offsets into localized relative time expressions
   * (for example, `"in 3 days"`).
   *
   * @example
   * ```ts
   * const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
   * console.log(rtf.format(-1, "day"));
   * console.log(rtf.format(3, "hour"));
   * ```
   */
  class RelativeTimeFormat {
    /**
     * Creates a new `Intl.RelativeTimeFormat` instance.
     *
     * @param locales Language tag(s).
     * @param options `numeric` (`"always" | "auto"`) and `style` (`"long" | "short" | "narrow"`).
     */
    constructor(locales?: Intl.LocalesArgument, options?: Intl.RelativeTimeFormatOptions);
    /**
     * Formats `value` relative to the present in `unit` (`"second"`, `"minute"`,
     * `"hour"`, `"day"`, `"week"`, `"month"`, `"quarter"`, `"year"`).
     *
     * @param value Numeric offset relative to now (negative for past, positive for future).
     * @param unit Relative time unit.
     * @returns Localized relative time phrase.
     */
    format(value: number, unit: Intl.RelativeTimeFormatUnit): string;
    /**
     * Returns `{ type, value, unit? }` parts for the formatted relative time string.
     *
     * @param value Numeric offset relative to now.
     * @param unit Relative time unit.
     * @returns Array of formatted relative time token parts.
     */
    formatToParts(value: number, unit: Intl.RelativeTimeFormatUnit): Intl.RelativeTimeFormatPart[];
    /**
     * Returns the resolved locale, `numeric`, and `style`.
     *
     * @returns Resolved relative time format options.
     */
    resolvedOptions(): Intl.ResolvedRelativeTimeFormatOptions;
    /**
     * Returns the subset of `locales` supported by `Intl.RelativeTimeFormat`.
     *
     * @param locales Language tag(s) to check.
     * @param options Optional relative time format options.
     * @returns Array of supported locale tags.
     */
    static supportedLocalesOf(
      locales?: Intl.LocalesArgument,
      options?: Intl.RelativeTimeFormatOptions,
    ): string[];
  }

  /**
   * Configuration options for `Intl.Segmenter`.
   */
  interface SegmenterOptions {
    /** Segmentation unit (`"grapheme"`, `"word"`, or `"sentence"`). */
    granularity?: "grapheme" | "word" | "sentence";
    /** Locale matching algorithm (`"lookup"` or `"best fit"`). */
    localeMatcher?: "lookup" | "best fit";
  }

  /**
   * Resolved configuration returned by `Intl.Segmenter.prototype.resolvedOptions`.
   */
  interface ResolvedSegmenterOptions {
    /** Resolved segmentation granularity. */
    granularity: "grapheme" | "word" | "sentence";
    /** Resolved locale tag. */
    locale: string;
  }

  /**
   * A single segment produced by iterating over `Intl.Segments` or calling `containing()`.
   */
  interface SegmentData {
    /** UTF-16 code unit index where this segment starts in `input`. */
    index: number;
    /** Original input string being segmented. */
    input: string;
    /** Whether the segment is word-like (present when `granularity` is `"word"`). */
    isWordLike?: boolean;
    /** Substring representing this segment. */
    segment: string;
  }

  /**
   * Iterable collection of text segments returned by `Intl.Segmenter.prototype.segment`.
   */
  interface Segments {
    /**
     * Returns the segment containing the given UTF-16 code unit index, or
     * `undefined` if out of bounds.
     *
     * @param codeUnitIndex UTF-16 code unit index into the input string.
     * @returns Segment data at `codeUnitIndex`, or `undefined`.
     */
    containing(codeUnitIndex?: number): SegmentData | undefined;
    /**
     * Iterates over all segments in order.
     *
     * @returns Iterable iterator of `SegmentData` entries.
     */
    [Symbol.iterator](): IterableIterator<SegmentData>;
  }

  /**
   * Performs locale-sensitive grapheme cluster, word, and sentence
   * segmentation on Unicode strings.
   *
   * @example
   * ```ts
   * const segmenter = new Intl.Segmenter("en", { granularity: "word" });
   * const words: string[] = [];
   *
   * for (const part of segmenter.segment("Hello, world!")) {
   *   if (part.isWordLike) {
   *     words.push(part.segment);
   *   }
   * }
   *
   * console.log(words);
   * ```
   */
  class Segmenter {
    /**
     * Creates a new `Intl.Segmenter` instance.
     *
     * @param locales Language tag(s).
     * @param options `granularity` (`"grapheme" | "word" | "sentence"`).
     */
    constructor(locales?: Intl.LocalesArgument, options?: Intl.SegmenterOptions);
    /**
     * Returns the resolved locale and `granularity`.
     *
     * @returns Resolved segmenter options.
     */
    resolvedOptions(): Intl.ResolvedSegmenterOptions;
    /**
     * Returns an iterable `Intl.Segments` object over `input` (supporting
     * `[Symbol.iterator]()` and `.containing(codeUnitIndex)`).
     *
     * @param input Unicode string to segment.
     * @returns Iterable `Intl.Segments` collection over `input`.
     */
    segment(input: string): Intl.Segments;
    /**
     * Returns the subset of `locales` supported by `Intl.Segmenter`.
     *
     * @param locales Language tag(s) to check.
     * @param options Optional segmenter options.
     * @returns Array of supported locale tags.
     */
    static supportedLocalesOf(
      locales: Intl.LocalesArgument,
      options?: Intl.SegmenterOptions,
    ): string[];
  }

  /**
   * Validates and canonicalizes a locale tag or list of locale tags according
   * to canonical form, removing duplicates.
   *
   * @param locales A locale tag string, `Intl.Locale`, or iterable of locale tags.
   * @returns `string[]` of canonicalized locale tags.
   * @throws `RangeError` if any tag is structurally invalid.
   * @example
   * ```ts
   * const canonical = Intl.getCanonicalLocales(["EN-us", "fr_FR", "en-US"]);
   * console.log(canonical);
   * ```
   */
  function getCanonicalLocales(locales?: Intl.LocalesArgument): string[];

  /**
   * Returns a sorted array of identifier strings supported by the runtime for
   * the given `key`.
   *
   * @param key Category to query (`"calendar"`, `"collation"`, `"currency"`, `"numberingSystem"`, `"timeZone"`, or `"unit"`).
   * @returns `string[]` of supported identifiers.
   * @throws `RangeError` if `key` is not one of the recognized category names.
   * @example
   * ```ts
   * const timeZones = Intl.supportedValuesOf("timeZone");
   * console.log(`Supported time zones: ${timeZones.length}, first: ${timeZones[0] ?? "none"}`);
   * ```
   */
  function supportedValuesOf(
    key: "calendar" | "collation" | "currency" | "numberingSystem" | "timeZone" | "unit",
  ): string[];
}
