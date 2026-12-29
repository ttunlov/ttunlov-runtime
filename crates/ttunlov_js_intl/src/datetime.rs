//! `Intl.DateTimeFormat` backed by `icu_datetime`, `icu_calendar`, and `icu_time` (`compiled_data`).

use icu_calendar::Date;
use icu_datetime::fieldsets::{T, YMD, YMDT};
use icu_datetime::options::Length;
use icu_datetime::{DateTimeFormatter, DateTimeFormatterPreferences};
use icu_time::{DateTime, Time};
use serde_json::{Value, json};

use ttunlov_interop::InteropError;

use crate::locale::resolve_primary_locale;
use crate::rpc::{RpcResult, option_str, tag_range_parts};

const MILLISECONDS_PER_DAY: i64 = 86_400_000;
const MILLISECONDS_PER_SECOND: i64 = 1_000;
const NANOSECONDS_PER_MILLISECOND: u32 = 1_000_000;
const SECONDS_PER_HOUR: i64 = 3_600;
const SECONDS_PER_MINUTE: i64 = 60;
const UNIX_EPOCH_DAYS_TO_CIVIL_ERA: i64 = 719_468;
const DAYS_PER_FOUR_HUNDRED_YEAR_ERA: i64 = 146_097;
const DEFAULT_YEAR: i32 = 1970;
const DEFAULT_MONTH: u8 = 1;
const DEFAULT_DAY: u8 = 1;

/// Dispatches `dateTimeFormat.*` RPC operations.
///
/// # Errors
///
/// Returns an [`IntlRpcError`] if options, locale tags, or date inputs are invalid.
pub fn handle_datetime_format(operation: &str, payload: &Value) -> RpcResult<Value> {
    match operation {
        "resolvedOptions" => handle_resolved_options(payload),
        "format" | "formatToParts" => {
            let date_input = payload
                .get("value")
                .ok_or_else(|| InteropError::type_error("format expects a date value"))?;
            let (formatted_text, formatted_parts) = format_datetime_input(payload, date_input)?;
            if operation == "format" {
                Ok(json!(formatted_text))
            } else {
                Ok(json!(formatted_parts))
            }
        }
        "formatRange" | "formatRangeToParts" => handle_format_range(operation, payload),
        unknown_operation => Err(InteropError::type_error(format!(
            "Unknown Intl.DateTimeFormat op: {unknown_operation}"
        ))),
    }
}

struct ParsedDateTime {
    year: i32,
    month: u8,
    day: u8,
    hour: u8,
    minute: u8,
    second: u8,
    subsecond_nanoseconds: u32,
    has_date: bool,
    has_time: bool,
}

fn handle_resolved_options(payload: &Value) -> RpcResult<Value> {
    let locale = resolve_primary_locale(payload.get("locales"))?;
    let time_zone = option_str(payload, "timeZone").unwrap_or("UTC");
    let calendar = option_str(payload, "calendar").unwrap_or("gregory");
    Ok(json!({
        "locale": locale.to_string(),
        "calendar": calendar,
        "numberingSystem": "latn",
        "timeZone": time_zone,
        "dateStyle": option_str(payload, "dateStyle"),
        "timeStyle": option_str(payload, "timeStyle"),
    }))
}

fn handle_format_range(operation: &str, payload: &Value) -> RpcResult<Value> {
    let start_input = payload
        .get("start")
        .ok_or_else(|| InteropError::type_error("formatRange expects start"))?;
    let end_input = payload
        .get("end")
        .ok_or_else(|| InteropError::type_error("formatRange expects end"))?;
    let (start_text, start_parts) = format_datetime_input(payload, start_input)?;
    let (end_text, end_parts) = format_datetime_input(payload, end_input)?;

    if operation == "formatRange" {
        if start_text == end_text {
            return Ok(json!(start_text));
        }
        return Ok(json!(format!("{start_text} – {end_text}")));
    }

    let mut range_parts = Vec::new();
    if start_text == end_text {
        tag_range_parts(&mut range_parts, start_parts, "shared");
        return Ok(json!(range_parts));
    }
    tag_range_parts(&mut range_parts, start_parts, "startRange");
    range_parts.push(json!({"type": "literal", "value": " – ", "source": "shared"}));
    tag_range_parts(&mut range_parts, end_parts, "endRange");
    Ok(json!(range_parts))
}

fn format_datetime_input(payload: &Value, date_input: &Value) -> RpcResult<(String, Vec<Value>)> {
    let locale = resolve_primary_locale(payload.get("locales"))?;
    let options = payload.get("options").and_then(Value::as_object);
    let parsed_date_time = parse_datetime_input(date_input)?;

    let date_style = option_str(payload, "dateStyle");
    let time_style = option_str(payload, "timeStyle");

    let should_include_date = if date_style.is_some() {
        true
    } else if time_style.is_some() {
        false
    } else {
        parsed_date_time.has_date
            || options.is_some_and(|fields| {
                fields.contains_key("year")
                    || fields.contains_key("month")
                    || fields.contains_key("day")
            })
    };
    let should_include_time = if time_style.is_some() {
        true
    } else if date_style.is_some() {
        false
    } else {
        let has_explicit_time_option = options.is_some_and(|fields| {
            fields.contains_key("hour")
                || fields.contains_key("minute")
                || fields.contains_key("second")
        });
        has_explicit_time_option || (!parsed_date_time.has_date && parsed_date_time.has_time)
    };

    let preferences = DateTimeFormatterPreferences::from(&locale);
    let iso_date = Date::try_new_iso(
        parsed_date_time.year,
        parsed_date_time.month,
        parsed_date_time.day,
    )
    .map_err(|error| InteropError::range_error(format!("Invalid date: {error}")))?;
    let time = Time::try_new(
        parsed_date_time.hour,
        parsed_date_time.minute,
        parsed_date_time.second,
        parsed_date_time.subsecond_nanoseconds,
    )
    .map_err(|error| InteropError::range_error(format!("Invalid time: {error}")))?;
    let iso_date_time = DateTime {
        date: iso_date,
        time,
    };

    let formatted_text = if should_include_date && should_include_time {
        let length = parse_length(date_style.or(time_style));
        let formatter =
            DateTimeFormatter::try_new(preferences, YMDT::for_length(length)).map_err(|error| {
                InteropError::range_error(format!("DateTimeFormatter error: {error}"))
            })?;
        formatter.format(&iso_date_time).to_string()
    } else if should_include_time && !should_include_date {
        let length = parse_length(time_style);
        let formatter = DateTimeFormatter::try_new(preferences, T::hms().with_length(length))
            .map_err(|error| {
                InteropError::range_error(format!("DateTimeFormatter error: {error}"))
            })?;
        formatter.format(&time).to_string()
    } else {
        let length = parse_length(date_style);
        let formatter =
            DateTimeFormatter::try_new(preferences, YMD::for_length(length)).map_err(|error| {
                InteropError::range_error(format!("DateTimeFormatter error: {error}"))
            })?;
        formatter.format(&iso_date).to_string()
    };

    let formatted_parts =
        build_datetime_parts(&parsed_date_time, should_include_date, should_include_time);
    Ok((formatted_text, formatted_parts))
}

fn parse_datetime_input(date_input: &Value) -> RpcResult<ParsedDateTime> {
    if let Some(epoch_milliseconds) = date_input.as_f64() {
        if !epoch_milliseconds.is_finite() {
            return Err(InteropError::range_error("Invalid time value"));
        }
        #[expect(
            clippy::cast_possible_truncation,
            reason = "ECMAScript epoch milliseconds are finite integer-bounded f64 values"
        )]
        return Ok(epoch_milliseconds_to_utc(epoch_milliseconds as i64));
    }
    let Some(fields) = date_input.as_object() else {
        return Err(InteropError::type_error("Invalid date/time value"));
    };

    let Some(kind) = fields.get("kind").and_then(Value::as_str) else {
        return Err(InteropError::type_error("Unsupported date/time object"));
    };
    if kind == "epochMs" {
        let epoch_milliseconds = fields
            .get("epochMs")
            .and_then(Value::as_f64)
            .ok_or_else(|| InteropError::range_error("Invalid time value"))?;
        if !epoch_milliseconds.is_finite() {
            return Err(InteropError::range_error("Invalid time value"));
        }
        #[expect(
            clippy::cast_possible_truncation,
            reason = "ECMAScript epoch milliseconds are finite integer-bounded f64 values"
        )]
        return Ok(epoch_milliseconds_to_utc(epoch_milliseconds as i64));
    }

    let millisecond = optional_u32(fields, "millisecond", 0);
    let has_date = !matches!(kind, "PlainTime");
    let has_time = matches!(
        kind,
        "PlainTime" | "PlainDateTime" | "ZonedDateTime" | "Instant"
    );
    Ok(ParsedDateTime {
        year: optional_i32(fields, "year", DEFAULT_YEAR),
        month: optional_u8(fields, "month", DEFAULT_MONTH),
        day: optional_u8(fields, "day", DEFAULT_DAY),
        hour: optional_u8(fields, "hour", 0),
        minute: optional_u8(fields, "minute", 0),
        second: optional_u8(fields, "second", 0),
        subsecond_nanoseconds: millisecond.saturating_mul(NANOSECONDS_PER_MILLISECOND),
        has_date,
        has_time,
    })
}

fn optional_i32(fields: &serde_json::Map<String, Value>, field_name: &str, default: i32) -> i32 {
    fields
        .get(field_name)
        .and_then(Value::as_i64)
        .and_then(|number| i32::try_from(number).ok())
        .unwrap_or(default)
}

fn optional_u8(fields: &serde_json::Map<String, Value>, field_name: &str, default: u8) -> u8 {
    fields
        .get(field_name)
        .and_then(Value::as_u64)
        .and_then(|number| u8::try_from(number).ok())
        .unwrap_or(default)
}

fn optional_u32(fields: &serde_json::Map<String, Value>, field_name: &str, default: u32) -> u32 {
    fields
        .get(field_name)
        .and_then(Value::as_u64)
        .and_then(|number| u32::try_from(number).ok())
        .unwrap_or(default)
}

/// Converts Unix epoch milliseconds to UTC civil components (Howard Hinnant's algorithm).
fn epoch_milliseconds_to_utc(epoch_milliseconds: i64) -> ParsedDateTime {
    let days_since_epoch = epoch_milliseconds.div_euclid(MILLISECONDS_PER_DAY);
    let remaining_milliseconds = epoch_milliseconds.rem_euclid(MILLISECONDS_PER_DAY);
    let shifted_days = days_since_epoch + UNIX_EPOCH_DAYS_TO_CIVIL_ERA;
    let era = shifted_days.div_euclid(DAYS_PER_FOUR_HUNDRED_YEAR_ERA);
    let day_of_era = shifted_days.rem_euclid(DAYS_PER_FOUR_HUNDRED_YEAR_ERA);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let base_year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let march_based_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * march_based_month + 2) / 5 + 1;
    let month = if march_based_month < 10 {
        march_based_month + 3
    } else {
        march_based_month - 9
    };
    let year = if month <= 2 { base_year + 1 } else { base_year };

    let seconds_of_day = remaining_milliseconds / MILLISECONDS_PER_SECOND;
    let hour = seconds_of_day / SECONDS_PER_HOUR;
    let minute = (seconds_of_day % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE;
    let second = seconds_of_day % SECONDS_PER_MINUTE;
    let millisecond = remaining_milliseconds % MILLISECONDS_PER_SECOND;

    ParsedDateTime {
        year: i32::try_from(year).unwrap_or(DEFAULT_YEAR),
        month: u8::try_from(month).unwrap_or(DEFAULT_MONTH),
        day: u8::try_from(day).unwrap_or(DEFAULT_DAY),
        hour: u8::try_from(hour).unwrap_or(0),
        minute: u8::try_from(minute).unwrap_or(0),
        second: u8::try_from(second).unwrap_or(0),
        subsecond_nanoseconds: u32::try_from(millisecond)
            .unwrap_or(0)
            .saturating_mul(NANOSECONDS_PER_MILLISECOND),
        has_date: true,
        has_time: true,
    }
}

fn parse_length(style: Option<&str>) -> Length {
    match style {
        Some("short") => Length::Short,
        Some("long" | "full") => Length::Long,
        _ => Length::Medium,
    }
}

fn build_datetime_parts(
    parsed_date_time: &ParsedDateTime,
    should_include_date: bool,
    should_include_time: bool,
) -> Vec<Value> {
    let mut parts = Vec::new();
    if should_include_date {
        parts.push(json!({"type": "year", "value": parsed_date_time.year.to_string()}));
        parts.push(json!({"type": "literal", "value": " "}));
        parts.push(json!({"type": "month", "value": format!("{:02}", parsed_date_time.month)}));
        parts.push(json!({"type": "literal", "value": " "}));
        parts.push(json!({"type": "day", "value": format!("{:02}", parsed_date_time.day)}));
    }
    if should_include_time {
        if !parts.is_empty() {
            parts.push(json!({"type": "literal", "value": " "}));
        }
        parts.push(json!({"type": "hour", "value": format!("{:02}", parsed_date_time.hour)}));
        parts.push(json!({"type": "literal", "value": ":"}));
        parts.push(json!({"type": "minute", "value": format!("{:02}", parsed_date_time.minute)}));
    }
    parts
}
