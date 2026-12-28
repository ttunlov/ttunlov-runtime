//! JSON parsing and snapshot serialization for `temporal_rs` types.

use core::str::FromStr;

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use temporal_rs::error::ErrorKind;
use temporal_rs::fields::{
    CalendarFields, DateTimeFields, YearMonthCalendarFields, ZonedDateTimeFields,
};
use temporal_rs::options::{
    DifferenceSettings, Disambiguation, DisplayCalendar, DisplayOffset, DisplayTimeZone,
    OffsetDisambiguation, Overflow, RelativeTo, RoundingIncrement, RoundingMode, RoundingOptions,
    ToStringRoundingOptions, Unit,
};
use temporal_rs::parsers::Precision;
use temporal_rs::partial::{
    PartialDate, PartialDateTime, PartialDuration, PartialTime, PartialYearMonth,
    PartialZonedDateTime,
};
use temporal_rs::provider::TransitionDirection;
use temporal_rs::{
    Calendar, Duration, Instant, MonthCode, PlainDate, PlainDateTime, PlainMonthDay, PlainTime,
    PlainYearMonth, Sign, TemporalError, TimeZone, UtcOffset, ZonedDateTime,
};
use ttunlov_interop::InteropError;

const MAXIMUM_FRACTIONAL_SECOND_DIGITS: u8 = 9;

/// Maps a [`TemporalError`] into a canonical [`InteropError`].
#[must_use]
pub fn temporal_error(error: TemporalError) -> InteropError {
    let error_name = match error.kind() {
        ErrorKind::Type => "TypeError",
        ErrorKind::Range => "RangeError",
        _ => "Error",
    };
    InteropError::new(error_name, error.to_string())
}

/// Alias for results returned by `Temporal` RPC handlers.
pub type RpcResult<T> = Result<T, InteropError>;

/// Serializes a snapshot struct to a [`serde_json::Value`].
pub fn to_json<T: Serialize>(snapshot: &T) -> RpcResult<Value> {
    serde_json::to_value(snapshot).map_err(|error| InteropError::type_error(error.to_string()))
}

/// Deserializes a JSON value as a `T`, reporting schema mismatches as `TypeError`.
pub fn from_json<T: DeserializeOwned>(json_value: &Value, context: &str) -> RpcResult<T> {
    serde_json::from_value(json_value.clone())
        .map_err(|error| InteropError::type_error(format!("{context}: {error}")))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RoundingOptionsInput {
    largest_unit: Option<String>,
    smallest_unit: Option<String>,
    rounding_increment: Option<u64>,
    rounding_mode: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToStringOptionsInput {
    smallest_unit: Option<String>,
    rounding_mode: Option<String>,
    fractional_second_digits: Option<Value>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemporalFieldsInput {
    year: Option<Value>,
    month: Option<Value>,
    day: Option<Value>,
    month_code: Option<String>,
    era_year: Option<Value>,
    hour: Option<Value>,
    minute: Option<Value>,
    second: Option<Value>,
    millisecond: Option<Value>,
    microsecond: Option<Value>,
    nanosecond: Option<Value>,
    #[serde(alias = "calendarId")]
    calendar: Option<String>,
    #[serde(alias = "timeZoneId")]
    time_zone: Option<Value>,
    offset: Option<String>,
    epoch_nanoseconds: Option<Value>,
}

impl TemporalFieldsInput {
    pub fn into_calendar_fields(self) -> RpcResult<CalendarFields> {
        let mut calendar_fields = CalendarFields::new();
        calendar_fields.year = opt_i32(self.year.as_ref(), "year")?;
        calendar_fields.month = opt_u8(self.month.as_ref(), "month")?;
        calendar_fields.day = opt_u8(self.day.as_ref(), "day")?;
        calendar_fields.era_year = opt_i32(self.era_year.as_ref(), "eraYear")?;
        if let Some(month_code_text) = self.month_code {
            calendar_fields.month_code =
                Some(MonthCode::from_str(&month_code_text).map_err(temporal_error)?);
        }
        Ok(calendar_fields)
    }

    pub fn partial_time(&self) -> RpcResult<PartialTime> {
        Ok(PartialTime {
            hour: opt_u8(self.hour.as_ref(), "hour")?,
            minute: opt_u8(self.minute.as_ref(), "minute")?,
            second: opt_u8(self.second.as_ref(), "second")?,
            millisecond: opt_u16(self.millisecond.as_ref(), "millisecond")?,
            microsecond: opt_u16(self.microsecond.as_ref(), "microsecond")?,
            nanosecond: opt_u16(self.nanosecond.as_ref(), "nanosecond")?,
        })
    }

    pub fn into_year_month_fields(self) -> RpcResult<YearMonthCalendarFields> {
        let calendar_fields = self.into_calendar_fields()?;
        Ok(YearMonthCalendarFields {
            year: calendar_fields.year,
            month: calendar_fields.month,
            month_code: calendar_fields.month_code,
            era: calendar_fields.era,
            era_year: calendar_fields.era_year,
        })
    }

    pub fn into_zoned_date_time_fields(self) -> RpcResult<ZonedDateTimeFields> {
        let time = self.partial_time()?;
        let offset = self
            .offset
            .as_deref()
            .map(|offset_text| UtcOffset::from_utf8(offset_text.as_bytes()).map_err(temporal_error))
            .transpose()?;
        let calendar_fields = self.into_calendar_fields()?;
        Ok(ZonedDateTimeFields {
            calendar_fields,
            time,
            offset,
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DurationFieldsInput {
    years: Option<Value>,
    months: Option<Value>,
    weeks: Option<Value>,
    days: Option<Value>,
    hours: Option<Value>,
    minutes: Option<Value>,
    seconds: Option<Value>,
    milliseconds: Option<Value>,
    microseconds: Option<Value>,
    nanoseconds: Option<Value>,
}

fn parse_enum<T: Copy>(
    option_json: Option<&Value>,
    default_option: T,
    error_label: &str,
    variants: &[(&str, T)],
) -> RpcResult<T> {
    let Some(option_text) = option_json.and_then(Value::as_str) else {
        return Ok(default_option);
    };
    variants
        .iter()
        .find_map(|(name, variant)| (*name == option_text).then_some(*variant))
        .ok_or_else(|| InteropError::range_error(format!("Invalid {error_label}: {option_text}")))
}

pub fn parse_unit(unit_text: &str) -> RpcResult<Unit> {
    Unit::from_str(unit_text)
        .map_err(|_| InteropError::range_error(format!("Invalid unit: {unit_text}")))
}

pub fn parse_rounding_mode(mode_text: &str) -> RpcResult<RoundingMode> {
    RoundingMode::from_str(mode_text)
        .map_err(|_| InteropError::range_error(format!("Invalid roundingMode: {mode_text}")))
}

pub fn parse_overflow(option_json: Option<&Value>) -> RpcResult<Overflow> {
    parse_enum(
        option_json,
        Overflow::Constrain,
        "overflow",
        &[
            ("constrain", Overflow::Constrain),
            ("reject", Overflow::Reject),
        ],
    )
}

pub fn parse_disambiguation(option_json: Option<&Value>) -> RpcResult<Disambiguation> {
    parse_enum(
        option_json,
        Disambiguation::Compatible,
        "disambiguation",
        &[
            ("compatible", Disambiguation::Compatible),
            ("earlier", Disambiguation::Earlier),
            ("later", Disambiguation::Later),
            ("reject", Disambiguation::Reject),
        ],
    )
}

pub fn parse_offset_disambiguation(
    option_json: Option<&Value>,
    default_disambiguation: OffsetDisambiguation,
) -> RpcResult<OffsetDisambiguation> {
    parse_enum(
        option_json,
        default_disambiguation,
        "offset option",
        &[
            ("use", OffsetDisambiguation::Use),
            ("prefer", OffsetDisambiguation::Prefer),
            ("ignore", OffsetDisambiguation::Ignore),
            ("reject", OffsetDisambiguation::Reject),
        ],
    )
}

pub fn parse_display_calendar(option_json: Option<&Value>) -> RpcResult<DisplayCalendar> {
    parse_enum(
        option_json,
        DisplayCalendar::Auto,
        "calendarName",
        &[
            ("auto", DisplayCalendar::Auto),
            ("always", DisplayCalendar::Always),
            ("never", DisplayCalendar::Never),
            ("critical", DisplayCalendar::Critical),
        ],
    )
}

pub fn parse_display_offset(option_json: Option<&Value>) -> RpcResult<DisplayOffset> {
    parse_enum(
        option_json,
        DisplayOffset::Auto,
        "offset display option",
        &[
            ("auto", DisplayOffset::Auto),
            ("never", DisplayOffset::Never),
        ],
    )
}

pub fn parse_display_time_zone(option_json: Option<&Value>) -> RpcResult<DisplayTimeZone> {
    parse_enum(
        option_json,
        DisplayTimeZone::Auto,
        "timeZoneName",
        &[
            ("auto", DisplayTimeZone::Auto),
            ("never", DisplayTimeZone::Never),
            ("critical", DisplayTimeZone::Critical),
        ],
    )
}

pub fn parse_transition_direction(direction_json: &Value) -> RpcResult<TransitionDirection> {
    let direction_text = direction_json
        .as_str()
        .or_else(|| direction_json.get("direction").and_then(Value::as_str))
        .ok_or_else(|| InteropError::type_error("direction must be 'next' or 'previous'"))?;
    match direction_text {
        "next" => Ok(TransitionDirection::Next),
        "previous" => Ok(TransitionDirection::Previous),
        unknown => Err(InteropError::range_error(format!(
            "Invalid transition direction: {unknown}"
        ))),
    }
}

pub fn parse_calendar(calendar_json: Option<&Value>) -> RpcResult<Calendar> {
    parse_calendar_str(calendar_json.and_then(Value::as_str))
}

fn parse_calendar_str(calendar_identifier: Option<&str>) -> RpcResult<Calendar> {
    match calendar_identifier {
        None => Ok(Calendar::ISO),
        Some(identifier) => Calendar::from_str(identifier).map_err(temporal_error),
    }
}

pub fn parse_time_zone(time_zone_json: &Value) -> RpcResult<TimeZone> {
    let identifier_text = time_zone_json
        .as_str()
        .or_else(|| time_zone_json.get("timeZoneId").and_then(Value::as_str))
        .ok_or_else(|| InteropError::type_error("timeZone must be a string or ZonedDateTime"))?;
    TimeZone::try_from_str(identifier_text).map_err(temporal_error)
}

fn parse_rounding_increment(raw_increment: u64) -> RpcResult<RoundingIncrement> {
    let increment_u32 = u32::try_from(raw_increment)
        .map_err(|_| InteropError::range_error("roundingIncrement out of range"))?;
    RoundingIncrement::try_new(increment_u32)
        .map_err(|_| InteropError::range_error("roundingIncrement must be >= 1"))
}

type ParsedRoundingFields = (
    Option<Unit>,
    Option<Unit>,
    Option<RoundingIncrement>,
    Option<RoundingMode>,
);

fn parse_rounding_fields(input: &RoundingOptionsInput) -> RpcResult<ParsedRoundingFields> {
    Ok((
        input.largest_unit.as_deref().map(parse_unit).transpose()?,
        input.smallest_unit.as_deref().map(parse_unit).transpose()?,
        input
            .rounding_increment
            .map(parse_rounding_increment)
            .transpose()?,
        input
            .rounding_mode
            .as_deref()
            .map(parse_rounding_mode)
            .transpose()?,
    ))
}

pub fn parse_difference_settings(options_json: Option<&Value>) -> RpcResult<DifferenceSettings> {
    let mut settings = DifferenceSettings::default();
    let Some(options) = options_json.filter(|entry| entry.is_object()) else {
        return Ok(settings);
    };
    let input: RoundingOptionsInput = from_json(options, "Invalid difference options")?;
    let (largest_unit, smallest_unit, increment, rounding_mode) = parse_rounding_fields(&input)?;
    settings.largest_unit = largest_unit;
    settings.smallest_unit = smallest_unit;
    settings.increment = increment;
    settings.rounding_mode = rounding_mode;
    Ok(settings)
}

pub fn parse_rounding_options(round_to_json: &Value) -> RpcResult<RoundingOptions> {
    let mut options = RoundingOptions::default();
    if let Some(smallest_unit_text) = round_to_json.as_str() {
        options.smallest_unit = Some(parse_unit(smallest_unit_text)?);
        return Ok(options);
    }
    if !round_to_json.is_object() {
        return Err(InteropError::type_error(
            "roundTo must be a unit string or options object",
        ));
    }
    let input: RoundingOptionsInput = from_json(round_to_json, "Invalid roundTo options")?;
    let (largest_unit, smallest_unit, increment, rounding_mode) = parse_rounding_fields(&input)?;
    options.largest_unit = largest_unit;
    options.smallest_unit = smallest_unit;
    options.increment = increment;
    options.rounding_mode = rounding_mode;
    Ok(options)
}

pub fn parse_to_string_options(options_json: Option<&Value>) -> RpcResult<ToStringRoundingOptions> {
    let mut options = ToStringRoundingOptions::default();
    let Some(raw_options) = options_json.filter(|entry| entry.is_object()) else {
        return Ok(options);
    };
    let input: ToStringOptionsInput = from_json(raw_options, "Invalid toString options")?;
    options.smallest_unit = input.smallest_unit.as_deref().map(parse_unit).transpose()?;
    options.rounding_mode = input
        .rounding_mode
        .as_deref()
        .map(parse_rounding_mode)
        .transpose()?;
    if let Some(fractional_digits_json) = input.fractional_second_digits {
        if let Some(raw_digits) = fractional_digits_json.as_u64() {
            let digits = u8::try_from(raw_digits)
                .map_err(|_| InteropError::range_error("fractionalSecondDigits out of range"))?;
            if digits > MAXIMUM_FRACTIONAL_SECOND_DIGITS {
                return Err(InteropError::range_error(
                    "fractionalSecondDigits must be 0..=9",
                ));
            }
            options.precision = Precision::Digit(digits);
        } else if fractional_digits_json.as_str() == Some("auto") {
            options.precision = Precision::Auto;
        }
    }
    Ok(options)
}

pub fn parse_relative_to(relative_to_json: Option<&Value>) -> RpcResult<Option<RelativeTo>> {
    let Some(raw_relative_to) = relative_to_json.filter(|entry| !entry.is_null()) else {
        return Ok(None);
    };
    if let Some(relative_to_text) = raw_relative_to.as_str() {
        return RelativeTo::try_from_str(relative_to_text)
            .map(Some)
            .map_err(temporal_error);
    }
    if raw_relative_to.get("epochNanoseconds").is_some()
        || raw_relative_to.get("timeZoneId").is_some()
    {
        return Ok(Some(RelativeTo::ZonedDateTime(parse_zoned_date_time(
            raw_relative_to,
            None,
        )?)));
    }
    Ok(Some(RelativeTo::PlainDate(parse_plain_date(
        raw_relative_to,
        None,
    )?)))
}

pub fn parse_i128_string(number_json: &Value, field_name: &str) -> RpcResult<i128> {
    if let Some(number_text) = number_json.as_str() {
        return number_text.parse::<i128>().map_err(|_| {
            InteropError::range_error(format!("Invalid {field_name}: {number_text}"))
        });
    }
    number_json.as_i64().map(i128::from).ok_or_else(|| {
        InteropError::type_error(format!("{field_name} must be a bigint or integer"))
    })
}

#[expect(
    clippy::cast_possible_truncation,
    reason = "ECMAScript ToIntegerOrInfinity truncates finite JS numbers to integer calendar/time fields"
)]
pub fn json_number_as_i64(number_json: &Value) -> Option<i64> {
    number_json.as_i64().or_else(|| {
        number_json
            .as_f64()
            .map(|floating_number| floating_number as i64)
    })
}

fn opt_i64(field_json: Option<&Value>) -> Option<i64> {
    field_json.and_then(json_number_as_i64)
}

fn opt_i32(field_json: Option<&Value>, field_name: &str) -> RpcResult<Option<i32>> {
    opt_i64(field_json)
        .map(|number| {
            i32::try_from(number)
                .map_err(|_| InteropError::range_error(format!("`{field_name}` out of range")))
        })
        .transpose()
}

fn opt_u8(field_json: Option<&Value>, field_name: &str) -> RpcResult<Option<u8>> {
    opt_i64(field_json)
        .map(|number| {
            u8::try_from(number)
                .map_err(|_| InteropError::range_error(format!("`{field_name}` out of range")))
        })
        .transpose()
}

fn opt_u16(field_json: Option<&Value>, field_name: &str) -> RpcResult<Option<u16>> {
    opt_i64(field_json)
        .map(|number| {
            u16::try_from(number)
                .map_err(|_| InteropError::range_error(format!("`{field_name}` out of range")))
        })
        .transpose()
}

fn parse_fields_object(json_value: &Value, type_name: &str) -> RpcResult<TemporalFieldsInput> {
    if !json_value.is_object() {
        return Err(InteropError::type_error(format!(
            "{type_name} must be a string or object"
        )));
    }
    from_json(json_value, &format!("Invalid {type_name} fields"))
}

pub fn parse_duration(duration_json: &Value) -> RpcResult<Duration> {
    if let Some(duration_text) = duration_json.as_str() {
        return Duration::from_utf8(duration_text.as_bytes()).map_err(temporal_error);
    }
    let partial_duration = parse_partial_duration(duration_json).map_err(|_| {
        InteropError::type_error("Duration must be a string or DurationLike object")
    })?;
    Duration::from_partial_duration(partial_duration).map_err(temporal_error)
}

pub fn parse_partial_duration(duration_json: &Value) -> RpcResult<PartialDuration> {
    if !duration_json.is_object() {
        return Err(InteropError::type_error("DurationLike must be an object"));
    }
    let input: DurationFieldsInput = from_json(duration_json, "DurationLike")?;
    Ok(PartialDuration {
        years: opt_i64(input.years.as_ref()),
        months: opt_i64(input.months.as_ref()),
        weeks: opt_i64(input.weeks.as_ref()),
        days: opt_i64(input.days.as_ref()),
        hours: opt_i64(input.hours.as_ref()),
        minutes: opt_i64(input.minutes.as_ref()),
        seconds: opt_i64(input.seconds.as_ref()),
        milliseconds: opt_i64(input.milliseconds.as_ref()),
        microseconds: opt_i64(input.microseconds.as_ref()).map(i128::from),
        nanoseconds: opt_i64(input.nanoseconds.as_ref()).map(i128::from),
    })
}

pub fn parse_instant(instant_json: &Value) -> RpcResult<Instant> {
    if let Some(instant_text) = instant_json.as_str() {
        return Instant::from_utf8(instant_text.as_bytes()).map_err(temporal_error);
    }
    if let Some(epoch_nanoseconds_json) = instant_json.get("epochNanoseconds") {
        let epoch_nanoseconds = parse_i128_string(epoch_nanoseconds_json, "epochNanoseconds")?;
        return Instant::try_new(epoch_nanoseconds).map_err(temporal_error);
    }
    Err(InteropError::type_error(
        "Instant must be a string or Temporal.Instant",
    ))
}

pub fn parse_plain_date(date_json: &Value, options_json: Option<&Value>) -> RpcResult<PlainDate> {
    if let Some(date_text) = date_json.as_str() {
        return PlainDate::from_utf8(date_text.as_bytes()).map_err(temporal_error);
    }
    let input = parse_fields_object(date_json, "PlainDate")?;
    let overflow = parse_overflow(options_json.and_then(|options| options.get("overflow")))?;
    let calendar = parse_calendar_str(input.calendar.as_deref())?;
    PlainDate::from_partial(
        PartialDate {
            calendar_fields: input.into_calendar_fields()?,
            calendar,
        },
        Some(overflow),
    )
    .map_err(temporal_error)
}

pub fn parse_plain_time(time_json: &Value, options_json: Option<&Value>) -> RpcResult<PlainTime> {
    if let Some(time_text) = time_json.as_str() {
        return PlainTime::from_utf8(time_text.as_bytes()).map_err(temporal_error);
    }
    let input = parse_fields_object(time_json, "PlainTime")?;
    let overflow = parse_overflow(options_json.and_then(|options| options.get("overflow")))?;
    PlainTime::from_partial(input.partial_time()?, Some(overflow)).map_err(temporal_error)
}

pub fn parse_plain_date_time(
    date_time_json: &Value,
    options_json: Option<&Value>,
) -> RpcResult<PlainDateTime> {
    if let Some(date_time_text) = date_time_json.as_str() {
        return PlainDateTime::from_utf8(date_time_text.as_bytes()).map_err(temporal_error);
    }
    let input = parse_fields_object(date_time_json, "PlainDateTime")?;
    let overflow = parse_overflow(options_json.and_then(|options| options.get("overflow")))?;
    let calendar = parse_calendar_str(input.calendar.as_deref())?;
    let time = input.partial_time()?;
    PlainDateTime::from_partial(
        PartialDateTime {
            fields: DateTimeFields {
                calendar_fields: input.into_calendar_fields()?,
                time,
            },
            calendar,
        },
        Some(overflow),
    )
    .map_err(temporal_error)
}

pub fn parse_plain_year_month(
    year_month_json: &Value,
    options_json: Option<&Value>,
) -> RpcResult<PlainYearMonth> {
    if let Some(year_month_text) = year_month_json.as_str() {
        return PlainYearMonth::from_utf8(year_month_text.as_bytes()).map_err(temporal_error);
    }
    let input = parse_fields_object(year_month_json, "PlainYearMonth")?;
    let overflow = parse_overflow(options_json.and_then(|options| options.get("overflow")))?;
    let calendar = parse_calendar_str(input.calendar.as_deref())?;
    PlainYearMonth::from_partial(
        PartialYearMonth {
            calendar_fields: input.into_year_month_fields()?,
            calendar,
        },
        Some(overflow),
    )
    .map_err(temporal_error)
}

pub fn parse_plain_month_day(
    month_day_json: &Value,
    options_json: Option<&Value>,
) -> RpcResult<PlainMonthDay> {
    if let Some(month_day_text) = month_day_json.as_str() {
        return PlainMonthDay::from_utf8(month_day_text.as_bytes()).map_err(temporal_error);
    }
    let input = parse_fields_object(month_day_json, "PlainMonthDay")?;
    let overflow = parse_overflow(options_json.and_then(|options| options.get("overflow")))?;
    let calendar = parse_calendar_str(input.calendar.as_deref())?;
    PlainMonthDay::from_partial(
        PartialDate {
            calendar_fields: input.into_calendar_fields()?,
            calendar,
        },
        Some(overflow),
    )
    .map_err(temporal_error)
}

pub fn parse_zoned_date_time(
    zoned_date_time_json: &Value,
    options_json: Option<&Value>,
) -> RpcResult<ZonedDateTime> {
    let disambiguation =
        parse_disambiguation(options_json.and_then(|options| options.get("disambiguation")))?;
    let offset_disambiguation = parse_offset_disambiguation(
        options_json.and_then(|options| options.get("offset")),
        OffsetDisambiguation::Reject,
    )?;
    if let Some(zoned_date_time_text) = zoned_date_time_json.as_str() {
        return ZonedDateTime::from_utf8(
            zoned_date_time_text.as_bytes(),
            disambiguation,
            offset_disambiguation,
        )
        .map_err(temporal_error);
    }
    let input = parse_fields_object(zoned_date_time_json, "ZonedDateTime")?;
    if let (Some(epoch_ns_json), Some(time_zone_json)) =
        (input.epoch_nanoseconds.as_ref(), input.time_zone.as_ref())
    {
        let epoch_nanoseconds = parse_i128_string(epoch_ns_json, "epochNanoseconds")?;
        let time_zone = parse_time_zone(time_zone_json)?;
        let calendar = parse_calendar_str(input.calendar.as_deref())?;
        return ZonedDateTime::try_new(epoch_nanoseconds, time_zone, calendar)
            .map_err(temporal_error);
    }
    let overflow = parse_overflow(options_json.and_then(|options| options.get("overflow")))?;
    let calendar = parse_calendar_str(input.calendar.as_deref())?;
    let time_zone = parse_time_zone(
        input
            .time_zone
            .as_ref()
            .ok_or_else(|| InteropError::type_error("ZonedDateTime requires timeZone"))?,
    )?;
    let fields = input.into_zoned_date_time_fields()?;
    ZonedDateTime::from_partial(
        PartialZonedDateTime {
            fields,
            timezone: Some(time_zone),
            calendar,
        },
        Some(overflow),
        Some(disambiguation),
        Some(offset_disambiguation),
    )
    .map_err(temporal_error)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CalendarDateSnapshot<'a> {
    year: i32,
    month: u8,
    month_code: &'a str,
    day: u8,
    day_of_week: u16,
    day_of_year: u16,
    week_of_year: Option<u8>,
    year_of_week: Option<i32>,
    days_in_week: u16,
    days_in_month: u16,
    days_in_year: u16,
    months_in_year: u16,
    in_leap_year: bool,
    era: Option<String>,
    era_year: Option<i32>,
    calendar_id: &'a str,
}

#[derive(Serialize)]
struct TimeFieldsSnapshot {
    hour: u8,
    minute: u8,
    second: u8,
    millisecond: u16,
    microsecond: u16,
    nanosecond: u16,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InstantSnapshot {
    epoch_nanoseconds: String,
    epoch_milliseconds: i64,
    iso: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PlainDateSnapshot<'a> {
    #[serde(flatten)]
    date: CalendarDateSnapshot<'a>,
    iso: String,
}

#[derive(Serialize)]
struct PlainTimeSnapshot {
    #[serde(flatten)]
    time: TimeFieldsSnapshot,
    iso: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PlainDateTimeSnapshot<'a> {
    #[serde(flatten)]
    date: CalendarDateSnapshot<'a>,
    #[serde(flatten)]
    time: TimeFieldsSnapshot,
    iso: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PlainYearMonthSnapshot<'a> {
    year: i32,
    month: u8,
    month_code: &'a str,
    days_in_month: u16,
    days_in_year: u16,
    months_in_year: u16,
    in_leap_year: bool,
    era: Option<String>,
    era_year: Option<i32>,
    calendar_id: &'a str,
    iso: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PlainMonthDaySnapshot<'a> {
    month_code: &'a str,
    day: u8,
    calendar_id: &'a str,
    iso: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ZonedDateTimeSnapshot<'a> {
    epoch_nanoseconds: String,
    epoch_milliseconds: i64,
    #[serde(flatten)]
    date: CalendarDateSnapshot<'a>,
    #[serde(flatten)]
    time: TimeFieldsSnapshot,
    hours_in_day: f64,
    offset: String,
    offset_nanoseconds: i64,
    time_zone_id: String,
    iso: String,
}

#[derive(Serialize)]
struct DurationSnapshot {
    years: i64,
    months: i64,
    weeks: i64,
    days: i64,
    hours: i64,
    minutes: i64,
    seconds: i64,
    milliseconds: i64,
    microseconds: i128,
    nanoseconds: i128,
    sign: i8,
    blank: bool,
    iso: String,
}

macro_rules! date_snapshot {
    ($value:expr) => {
        CalendarDateSnapshot {
            year: $value.year(),
            month: $value.month(),
            month_code: $value.month_code().as_str(),
            day: $value.day(),
            day_of_week: $value.day_of_week(),
            day_of_year: $value.day_of_year(),
            week_of_year: $value.week_of_year(),
            year_of_week: $value.year_of_week(),
            days_in_week: $value.days_in_week(),
            days_in_month: $value.days_in_month(),
            days_in_year: $value.days_in_year(),
            months_in_year: $value.months_in_year(),
            in_leap_year: $value.in_leap_year(),
            era: $value.era().map(|era| era.as_str().to_owned()),
            era_year: $value.era_year(),
            calendar_id: $value.calendar().identifier(),
        }
    };
}

macro_rules! time_snapshot {
    ($value:expr) => {
        TimeFieldsSnapshot {
            hour: $value.hour(),
            minute: $value.minute(),
            second: $value.second(),
            millisecond: $value.millisecond(),
            microsecond: $value.microsecond(),
            nanosecond: $value.nanosecond(),
        }
    };
}

pub fn instant_to_json(instant: &Instant) -> RpcResult<Value> {
    to_json(&InstantSnapshot {
        epoch_nanoseconds: instant.as_i128().to_string(),
        epoch_milliseconds: instant.epoch_milliseconds(),
        iso: instant
            .to_ixdtf_string(None, ToStringRoundingOptions::default())
            .unwrap_or_default(),
    })
}

pub fn plain_date_to_json(date: &PlainDate) -> RpcResult<Value> {
    to_json(&PlainDateSnapshot {
        date: date_snapshot!(date),
        iso: date.to_ixdtf_string(DisplayCalendar::Auto),
    })
}

pub fn plain_time_to_json(time: &PlainTime) -> RpcResult<Value> {
    to_json(&PlainTimeSnapshot {
        time: time_snapshot!(time),
        iso: time
            .to_ixdtf_string(ToStringRoundingOptions::default())
            .unwrap_or_default(),
    })
}

pub fn plain_date_time_to_json(date_time: &PlainDateTime) -> RpcResult<Value> {
    to_json(&PlainDateTimeSnapshot {
        date: date_snapshot!(date_time),
        time: time_snapshot!(date_time),
        iso: date_time
            .to_ixdtf_string(ToStringRoundingOptions::default(), DisplayCalendar::Auto)
            .unwrap_or_default(),
    })
}

pub fn plain_year_month_to_json(year_month: &PlainYearMonth) -> RpcResult<Value> {
    to_json(&PlainYearMonthSnapshot {
        year: year_month.year(),
        month: year_month.month(),
        month_code: year_month.month_code().as_str(),
        days_in_month: year_month.days_in_month(),
        days_in_year: year_month.days_in_year(),
        months_in_year: year_month.months_in_year(),
        in_leap_year: year_month.in_leap_year(),
        era: year_month.era().map(|era| era.as_str().to_owned()),
        era_year: year_month.era_year(),
        calendar_id: year_month.calendar().identifier(),
        iso: year_month.to_ixdtf_string(DisplayCalendar::Auto),
    })
}

pub fn plain_month_day_to_json(month_day: &PlainMonthDay) -> RpcResult<Value> {
    to_json(&PlainMonthDaySnapshot {
        month_code: month_day.month_code().as_str(),
        day: month_day.day(),
        calendar_id: month_day.calendar().identifier(),
        iso: month_day.to_ixdtf_string(DisplayCalendar::Auto),
    })
}

pub fn zoned_date_time_to_json(zoned: &ZonedDateTime) -> RpcResult<Value> {
    to_json(&ZonedDateTimeSnapshot {
        epoch_nanoseconds: zoned.epoch_nanoseconds().as_i128().to_string(),
        epoch_milliseconds: zoned.epoch_milliseconds(),
        date: date_snapshot!(zoned),
        time: time_snapshot!(zoned),
        hours_in_day: zoned.hours_in_day().map_err(temporal_error)?,
        offset: zoned.offset(),
        offset_nanoseconds: zoned.offset_nanoseconds(),
        time_zone_id: zoned.time_zone().identifier().map_err(temporal_error)?,
        iso: zoned
            .to_ixdtf_string(
                DisplayOffset::Auto,
                DisplayTimeZone::Auto,
                DisplayCalendar::Auto,
                ToStringRoundingOptions::default(),
            )
            .map_err(temporal_error)?,
    })
}

pub fn duration_to_json(duration: &Duration) -> RpcResult<Value> {
    let sign = match duration.sign() {
        Sign::Negative => -1,
        Sign::Zero => 0,
        Sign::Positive => 1,
    };
    to_json(&DurationSnapshot {
        years: duration.years(),
        months: duration.months(),
        weeks: duration.weeks(),
        days: duration.days(),
        hours: duration.hours(),
        minutes: duration.minutes(),
        seconds: duration.seconds(),
        milliseconds: duration.milliseconds(),
        microseconds: duration.microseconds(),
        nanoseconds: duration.nanoseconds(),
        sign,
        blank: duration.is_zero(),
        iso: duration
            .as_temporal_string(ToStringRoundingOptions::default())
            .unwrap_or_default(),
    })
}
