//! Operation dispatcher for `__native.js_temporal_call(operation, payloadJson)`.

use core::cmp::Ordering;

use serde_json::{Value, json};
use temporal_rs::fields::DateTimeFields;
use temporal_rs::options::{OffsetDisambiguation, Overflow};
use temporal_rs::partial::PartialDuration;
use temporal_rs::{
    Duration, Instant, PlainDate, PlainDateTime, PlainMonthDay, PlainTime, PlainYearMonth,
    Temporal, TemporalError, ZonedDateTime,
};

use ttunlov_interop::InteropError;

use crate::parse::{
    TemporalFieldsInput, duration_to_json, from_json, instant_to_json, json_number_as_i64,
    parse_calendar, parse_difference_settings, parse_disambiguation, parse_display_calendar,
    parse_display_offset, parse_display_time_zone, parse_duration, parse_i128_string,
    parse_instant, parse_offset_disambiguation, parse_overflow, parse_partial_duration,
    parse_plain_date, parse_plain_date_time, parse_plain_month_day, parse_plain_time,
    parse_plain_year_month, parse_relative_to, parse_rounding_options, parse_time_zone,
    parse_to_string_options, parse_transition_direction, parse_unit, parse_zoned_date_time,
    plain_date_time_to_json, plain_date_to_json, plain_month_day_to_json, plain_time_to_json,
    plain_year_month_to_json, temporal_error, zoned_date_time_to_json,
};
use crate::timezone::{host_local_time_zone, host_local_time_zone_id};

/// Private adapter so `?` converts both `temporal_rs::TemporalError` and `InteropError`
/// without duplicating `.map_err(temporal_error)` on every dispatch arm.
struct TemporalDispatchError(InteropError);

impl From<TemporalError> for TemporalDispatchError {
    fn from(error: TemporalError) -> Self {
        Self(temporal_error(error))
    }
}

impl From<InteropError> for TemporalDispatchError {
    fn from(error: InteropError) -> Self {
        Self(error)
    }
}

type RpcResult<T> = Result<T, TemporalDispatchError>;

pub(crate) fn dispatch_temporal_value(
    operation: &str,
    payload: &Value,
) -> Result<Value, InteropError> {
    dispatch_temporal_inner(operation, payload).map_err(|error| error.0)
}

fn dispatch_temporal_inner(operation: &str, payload: &Value) -> RpcResult<Value> {
    match operation.split_once('.') {
        Some(("now", method)) => handle_now(method, payload),
        Some(("instant", method)) => handle_instant(method, payload),
        Some(("plainDate", method)) => handle_plain_date(method, payload),
        Some(("plainTime", method)) => handle_plain_time(method, payload),
        Some(("plainDateTime", method)) => handle_plain_date_time(method, payload),
        Some(("plainYearMonth", method)) => handle_plain_year_month(method, payload),
        Some(("plainMonthDay", method)) => handle_plain_month_day(method, payload),
        Some(("zonedDateTime", method)) => handle_zoned_date_time(method, payload),
        Some(("duration", method)) => handle_duration(method, payload),
        _ => Err(InteropError::type_error(format!("Unknown Temporal RPC op: {operation}")).into()),
    }
}

fn ordering_to_json(ordering: Ordering) -> Value {
    match ordering {
        Ordering::Less => json!(-1),
        Ordering::Equal => json!(0),
        Ordering::Greater => json!(1),
    }
}

fn req<'a>(payload: &'a Value, field_name: &str) -> RpcResult<&'a Value> {
    payload.get(field_name).ok_or_else(|| {
        TemporalDispatchError(InteropError::type_error(format!(
            "Missing required field `{field_name}`"
        )))
    })
}

fn opt_field<'a>(payload: &'a Value, field_name: &str) -> Option<&'a Value> {
    payload.get(field_name).filter(|entry| !entry.is_null())
}

fn opt_option<'a>(payload: &'a Value, key: &str) -> Option<&'a Value> {
    payload.get("options").and_then(|options| options.get(key))
}

fn required_i32(payload: &Value, field_name: &str) -> RpcResult<i32> {
    let number = json_number_as_i64(req(payload, field_name)?).ok_or_else(|| {
        TemporalDispatchError(InteropError::type_error(format!(
            "Field `{field_name}` must be a number"
        )))
    })?;
    i32::try_from(number).map_err(|_| {
        TemporalDispatchError(InteropError::range_error(format!(
            "`{field_name}` out of range"
        )))
    })
}

fn optional_int<T: TryFrom<i64>>(
    payload: &Value,
    field_name: &str,
    default_value: T,
) -> RpcResult<T> {
    let Some(field_json) = opt_field(payload, field_name) else {
        return Ok(default_value);
    };
    let number = json_number_as_i64(field_json).ok_or_else(|| {
        TemporalDispatchError(InteropError::type_error(format!(
            "Field `{field_name}` must be a number"
        )))
    })?;
    T::try_from(number).map_err(|_| {
        TemporalDispatchError(InteropError::range_error(format!(
            "`{field_name}` out of range"
        )))
    })
}

fn with_fields(payload: &Value, error_message: &str) -> RpcResult<TemporalFieldsInput> {
    let value = req(payload, "fields")?;
    if !value.is_object() {
        return Err(InteropError::type_error(error_message).into());
    }
    from_json(value, error_message).map_err(Into::into)
}

fn optional_plain_time(payload: &Value) -> RpcResult<Option<PlainTime>> {
    opt_field(payload, "plainTime")
        .map(|entry| parse_plain_time(entry, None))
        .transpose()
        .map_err(Into::into)
}

fn handle_now(method: &str, payload: &Value) -> RpcResult<Value> {
    if method == "timeZoneId" {
        return Ok(json!(host_local_time_zone_id()));
    }
    let now = Temporal::utc_now();
    if method == "instant" {
        return instant_to_json(&now.instant()?).map_err(Into::into);
    }
    let time_zone = opt_field(payload, "timeZone")
        .map(parse_time_zone)
        .transpose()?
        .unwrap_or_else(host_local_time_zone);
    match method {
        "zonedDateTimeISO" => {
            zoned_date_time_to_json(&now.zoned_date_time_iso(Some(time_zone))?).map_err(Into::into)
        }
        "plainDateTimeISO" => {
            plain_date_time_to_json(&now.plain_date_time_iso(Some(time_zone))?).map_err(Into::into)
        }
        "plainDateISO" => {
            plain_date_to_json(&now.plain_date_iso(Some(time_zone))?).map_err(Into::into)
        }
        "plainTimeISO" => {
            plain_time_to_json(&now.plain_time_iso(Some(time_zone))?).map_err(Into::into)
        }
        _ => Err(InteropError::type_error(format!("Unknown Temporal.Now op: {method}")).into()),
    }
}

fn handle_instant(method: &str, payload: &Value) -> RpcResult<Value> {
    match method {
        "from" => Ok(instant_to_json(&parse_instant(req(payload, "item")?)?)?),
        "fromEpochMilliseconds" => {
            let ms = req(payload, "ms")?
                .as_i64()
                .ok_or_else(|| InteropError::range_error("epochMilliseconds must be integer"))?;
            Ok(instant_to_json(&Instant::from_epoch_milliseconds(ms)?)?)
        }
        "fromEpochNanoseconds" => {
            let ns = parse_i128_string(req(payload, "ns")?, "epochNanoseconds")?;
            Ok(instant_to_json(&Instant::try_new(ns)?)?)
        }
        "add" => Ok(instant_to_json(
            &parse_instant(req(payload, "self")?)?
                .add(&parse_duration(req(payload, "duration")?)?)?,
        )?),
        "subtract" => Ok(instant_to_json(
            &parse_instant(req(payload, "self")?)?
                .subtract(&parse_duration(req(payload, "duration")?)?)?,
        )?),
        "until" => Ok(duration_to_json(
            &parse_instant(req(payload, "self")?)?.until(
                &parse_instant(req(payload, "other")?)?,
                parse_difference_settings(payload.get("options"))?,
            )?,
        )?),
        "since" => Ok(duration_to_json(
            &parse_instant(req(payload, "self")?)?.since(
                &parse_instant(req(payload, "other")?)?,
                parse_difference_settings(payload.get("options"))?,
            )?,
        )?),
        "round" => Ok(instant_to_json(
            &parse_instant(req(payload, "self")?)?
                .round(parse_rounding_options(req(payload, "roundTo")?)?)?,
        )?),
        "compare" => Ok(ordering_to_json(
            parse_instant(req(payload, "one")?)?.cmp(&parse_instant(req(payload, "two")?)?),
        )),
        "equals" => Ok(json!(
            parse_instant(req(payload, "self")?)? == parse_instant(req(payload, "other")?)?
        )),
        "toString" => {
            let instant = parse_instant(req(payload, "self")?)?;
            let time_zone = opt_option(payload, "timeZone")
                .filter(|entry| !entry.is_null())
                .map(parse_time_zone)
                .transpose()?;
            Ok(json!(instant.to_ixdtf_string(
                time_zone,
                parse_to_string_options(payload.get("options"))?
            )?))
        }
        "toZonedDateTimeISO" => Ok(zoned_date_time_to_json(
            &parse_instant(req(payload, "self")?)?
                .to_zoned_date_time_iso(parse_time_zone(req(payload, "timeZone")?)?)?,
        )?),
        _ => Err(TemporalDispatchError(InteropError::type_error(format!(
            "Unknown Instant op: {method}"
        )))),
    }
}

fn handle_plain_date(method: &str, payload: &Value) -> RpcResult<Value> {
    match method {
        "new" => Ok(plain_date_to_json(&PlainDate::try_new(
            required_i32(payload, "year")?,
            optional_int(payload, "month", 1u8)?,
            optional_int(payload, "day", 1u8)?,
            parse_calendar(payload.get("calendar"))?,
        )?)?),
        "from" => Ok(plain_date_to_json(&parse_plain_date(
            req(payload, "item")?,
            payload.get("options"),
        )?)?),
        "add" => Ok(plain_date_to_json(
            &parse_plain_date(req(payload, "self")?, None)?.add(
                &parse_duration(req(payload, "duration")?)?,
                Some(parse_overflow(opt_option(payload, "overflow"))?),
            )?,
        )?),
        "subtract" => Ok(plain_date_to_json(
            &parse_plain_date(req(payload, "self")?, None)?.subtract(
                &parse_duration(req(payload, "duration")?)?,
                Some(parse_overflow(opt_option(payload, "overflow"))?),
            )?,
        )?),
        "with" => Ok(plain_date_to_json(
            &parse_plain_date(req(payload, "self")?, None)?.with(
                with_fields(payload, "with() requires an object")?.into_calendar_fields()?,
                Some(parse_overflow(opt_option(payload, "overflow"))?),
            )?,
        )?),
        "withCalendar" => Ok(plain_date_to_json(
            &parse_plain_date(req(payload, "self")?, None)?
                .with_calendar(parse_calendar(Some(req(payload, "calendar")?))?),
        )?),
        "until" => Ok(duration_to_json(
            &parse_plain_date(req(payload, "self")?, None)?.until(
                &parse_plain_date(req(payload, "other")?, None)?,
                parse_difference_settings(payload.get("options"))?,
            )?,
        )?),
        "since" => Ok(duration_to_json(
            &parse_plain_date(req(payload, "self")?, None)?.since(
                &parse_plain_date(req(payload, "other")?, None)?,
                parse_difference_settings(payload.get("options"))?,
            )?,
        )?),
        "compare" => Ok(ordering_to_json(
            parse_plain_date(req(payload, "one")?, None)?
                .compare_iso(&parse_plain_date(req(payload, "two")?, None)?),
        )),
        "equals" => Ok(json!(
            parse_plain_date(req(payload, "self")?, None)?
                == parse_plain_date(req(payload, "other")?, None)?
        )),
        "toString" => Ok(json!(
            parse_plain_date(req(payload, "self")?, None)?
                .to_ixdtf_string(parse_display_calendar(opt_option(payload, "calendarName"))?)
        )),
        "toPlainDateTime" => Ok(plain_date_time_to_json(
            &parse_plain_date(req(payload, "self")?, None)?
                .to_plain_date_time(optional_plain_time(payload)?)?,
        )?),
        "toPlainYearMonth" => Ok(plain_year_month_to_json(
            &parse_plain_date(req(payload, "self")?, None)?.to_plain_year_month()?,
        )?),
        "toPlainMonthDay" => Ok(plain_month_day_to_json(
            &parse_plain_date(req(payload, "self")?, None)?.to_plain_month_day()?,
        )?),
        "toZonedDateTime" => Ok(zoned_date_time_to_json(
            &parse_plain_date(req(payload, "self")?, None)?.to_zoned_date_time(
                parse_time_zone(req(payload, "timeZone")?)?,
                optional_plain_time(payload)?,
            )?,
        )?),
        _ => Err(TemporalDispatchError(InteropError::type_error(format!(
            "Unknown PlainDate op: {method}"
        )))),
    }
}

fn handle_plain_time(method: &str, payload: &Value) -> RpcResult<Value> {
    match method {
        "new" => Ok(plain_time_to_json(&PlainTime::try_new(
            optional_int(payload, "hour", 0u8)?,
            optional_int(payload, "minute", 0u8)?,
            optional_int(payload, "second", 0u8)?,
            optional_int(payload, "millisecond", 0u16)?,
            optional_int(payload, "microsecond", 0u16)?,
            optional_int(payload, "nanosecond", 0u16)?,
        )?)?),
        "from" => Ok(plain_time_to_json(&parse_plain_time(
            req(payload, "item")?,
            payload.get("options"),
        )?)?),
        "add" => Ok(plain_time_to_json(
            &parse_plain_time(req(payload, "self")?, None)?
                .add(&parse_duration(req(payload, "duration")?)?)?,
        )?),
        "subtract" => Ok(plain_time_to_json(
            &parse_plain_time(req(payload, "self")?, None)?
                .subtract(&parse_duration(req(payload, "duration")?)?)?,
        )?),
        "with" => Ok(plain_time_to_json(
            &parse_plain_time(req(payload, "self")?, None)?.with(
                with_fields(payload, "with() requires an object")?.partial_time()?,
                Some(parse_overflow(opt_option(payload, "overflow"))?),
            )?,
        )?),
        "round" => Ok(plain_time_to_json(
            &parse_plain_time(req(payload, "self")?, None)?
                .round(parse_rounding_options(req(payload, "roundTo")?)?)?,
        )?),
        "until" => Ok(duration_to_json(
            &parse_plain_time(req(payload, "self")?, None)?.until(
                &parse_plain_time(req(payload, "other")?, None)?,
                parse_difference_settings(payload.get("options"))?,
            )?,
        )?),
        "since" => Ok(duration_to_json(
            &parse_plain_time(req(payload, "self")?, None)?.since(
                &parse_plain_time(req(payload, "other")?, None)?,
                parse_difference_settings(payload.get("options"))?,
            )?,
        )?),
        "compare" => Ok(ordering_to_json(
            parse_plain_time(req(payload, "one")?, None)?
                .cmp(&parse_plain_time(req(payload, "two")?, None)?),
        )),
        "equals" => Ok(json!(
            parse_plain_time(req(payload, "self")?, None)?
                == parse_plain_time(req(payload, "other")?, None)?
        )),
        "toString" => Ok(json!(
            parse_plain_time(req(payload, "self")?, None)?
                .to_ixdtf_string(parse_to_string_options(payload.get("options"))?)?
        )),
        _ => Err(TemporalDispatchError(InteropError::type_error(format!(
            "Unknown PlainTime op: {method}"
        )))),
    }
}

fn handle_plain_date_time(method: &str, payload: &Value) -> RpcResult<Value> {
    match method {
        "new" => Ok(plain_date_time_to_json(&PlainDateTime::try_new(
            required_i32(payload, "year")?,
            optional_int(payload, "month", 1u8)?,
            optional_int(payload, "day", 1u8)?,
            optional_int(payload, "hour", 0u8)?,
            optional_int(payload, "minute", 0u8)?,
            optional_int(payload, "second", 0u8)?,
            optional_int(payload, "millisecond", 0u16)?,
            optional_int(payload, "microsecond", 0u16)?,
            optional_int(payload, "nanosecond", 0u16)?,
            parse_calendar(payload.get("calendar"))?,
        )?)?),
        "from" => Ok(plain_date_time_to_json(&parse_plain_date_time(
            req(payload, "item")?,
            payload.get("options"),
        )?)?),
        "add" => Ok(plain_date_time_to_json(
            &parse_plain_date_time(req(payload, "self")?, None)?.add(
                &parse_duration(req(payload, "duration")?)?,
                Some(parse_overflow(opt_option(payload, "overflow"))?),
            )?,
        )?),
        "subtract" => Ok(plain_date_time_to_json(
            &parse_plain_date_time(req(payload, "self")?, None)?.subtract(
                &parse_duration(req(payload, "duration")?)?,
                Some(parse_overflow(opt_option(payload, "overflow"))?),
            )?,
        )?),
        "with" => {
            let input = with_fields(payload, "with() requires an object")?;
            let time = input.partial_time()?;
            let fields = DateTimeFields {
                calendar_fields: input.into_calendar_fields()?,
                time,
            };
            Ok(plain_date_time_to_json(
                &parse_plain_date_time(req(payload, "self")?, None)?.with(
                    fields,
                    Some(parse_overflow(opt_option(payload, "overflow"))?),
                )?,
            )?)
        }
        "withCalendar" => Ok(plain_date_time_to_json(
            &parse_plain_date_time(req(payload, "self")?, None)?
                .with_calendar(parse_calendar(Some(req(payload, "calendar")?))?),
        )?),
        "withPlainTime" => Ok(plain_date_time_to_json(
            &parse_plain_date_time(req(payload, "self")?, None)?
                .with_time(optional_plain_time(payload)?)?,
        )?),
        "round" => Ok(plain_date_time_to_json(
            &parse_plain_date_time(req(payload, "self")?, None)?
                .round(parse_rounding_options(req(payload, "roundTo")?)?)?,
        )?),
        "until" => Ok(duration_to_json(
            &parse_plain_date_time(req(payload, "self")?, None)?.until(
                &parse_plain_date_time(req(payload, "other")?, None)?,
                parse_difference_settings(payload.get("options"))?,
            )?,
        )?),
        "since" => Ok(duration_to_json(
            &parse_plain_date_time(req(payload, "self")?, None)?.since(
                &parse_plain_date_time(req(payload, "other")?, None)?,
                parse_difference_settings(payload.get("options"))?,
            )?,
        )?),
        "compare" => Ok(ordering_to_json(
            parse_plain_date_time(req(payload, "one")?, None)?
                .compare_iso(&parse_plain_date_time(req(payload, "two")?, None)?),
        )),
        "equals" => Ok(json!(
            parse_plain_date_time(req(payload, "self")?, None)?
                == parse_plain_date_time(req(payload, "other")?, None)?
        )),
        "toString" => Ok(json!(
            parse_plain_date_time(req(payload, "self")?, None)?.to_ixdtf_string(
                parse_to_string_options(payload.get("options"))?,
                parse_display_calendar(opt_option(payload, "calendarName"))?,
            )?
        )),
        "toPlainDate" => Ok(plain_date_to_json(
            &parse_plain_date_time(req(payload, "self")?, None)?.to_plain_date(),
        )?),
        "toPlainTime" => Ok(plain_time_to_json(
            &parse_plain_date_time(req(payload, "self")?, None)?.to_plain_time(),
        )?),
        "toZonedDateTime" => Ok(zoned_date_time_to_json(
            &parse_plain_date_time(req(payload, "self")?, None)?.to_zoned_date_time(
                parse_time_zone(req(payload, "timeZone")?)?,
                parse_disambiguation(opt_option(payload, "disambiguation"))?,
            )?,
        )?),
        _ => Err(TemporalDispatchError(InteropError::type_error(format!(
            "Unknown PlainDateTime op: {method}"
        )))),
    }
}

fn handle_plain_year_month(method: &str, payload: &Value) -> RpcResult<Value> {
    match method {
        "new" => {
            let reference_iso_day = opt_field(payload, "referenceISODay")
                .map(|field| {
                    let raw = field.as_u64().ok_or_else(|| {
                        InteropError::range_error("`referenceISODay` must be an unsigned integer")
                    })?;
                    u8::try_from(raw)
                        .map_err(|_| InteropError::range_error("`referenceISODay` out of range"))
                })
                .transpose()?;
            Ok(plain_year_month_to_json(&PlainYearMonth::try_new(
                required_i32(payload, "year")?,
                optional_int(payload, "month", 1u8)?,
                reference_iso_day,
                parse_calendar(payload.get("calendar"))?,
            )?)?)
        }
        "from" => Ok(plain_year_month_to_json(&parse_plain_year_month(
            req(payload, "item")?,
            payload.get("options"),
        )?)?),
        "add" => Ok(plain_year_month_to_json(
            &parse_plain_year_month(req(payload, "self")?, None)?.add(
                &parse_duration(req(payload, "duration")?)?,
                parse_overflow(opt_option(payload, "overflow"))?,
            )?,
        )?),
        "subtract" => Ok(plain_year_month_to_json(
            &parse_plain_year_month(req(payload, "self")?, None)?.subtract(
                &parse_duration(req(payload, "duration")?)?,
                parse_overflow(opt_option(payload, "overflow"))?,
            )?,
        )?),
        "with" => Ok(plain_year_month_to_json(
            &parse_plain_year_month(req(payload, "self")?, None)?.with(
                with_fields(payload, "with() requires an object")?.into_year_month_fields()?,
                Some(parse_overflow(opt_option(payload, "overflow"))?),
            )?,
        )?),
        "until" => Ok(duration_to_json(
            &parse_plain_year_month(req(payload, "self")?, None)?.until(
                &parse_plain_year_month(req(payload, "other")?, None)?,
                parse_difference_settings(payload.get("options"))?,
            )?,
        )?),
        "since" => Ok(duration_to_json(
            &parse_plain_year_month(req(payload, "self")?, None)?.since(
                &parse_plain_year_month(req(payload, "other")?, None)?,
                parse_difference_settings(payload.get("options"))?,
            )?,
        )?),
        "compare" => Ok(ordering_to_json(
            parse_plain_year_month(req(payload, "one")?, None)?
                .compare_iso(&parse_plain_year_month(req(payload, "two")?, None)?),
        )),
        "equals" => Ok(json!(
            parse_plain_year_month(req(payload, "self")?, None)?
                == parse_plain_year_month(req(payload, "other")?, None)?
        )),
        "toString" => Ok(json!(
            parse_plain_year_month(req(payload, "self")?, None)?
                .to_ixdtf_string(parse_display_calendar(opt_option(payload, "calendarName"))?)
        )),
        "toPlainDate" => {
            let day_value = req(payload, "day")?;
            let day_fields: TemporalFieldsInput = if day_value.is_object() {
                from_json(day_value, "toPlainDate requires { day }")?
            } else {
                return Err(InteropError::type_error("toPlainDate requires { day }").into());
            };
            Ok(plain_date_to_json(
                &parse_plain_year_month(req(payload, "self")?, None)?
                    .to_plain_date(Some(day_fields.into_calendar_fields()?))?,
            )?)
        }
        _ => Err(TemporalDispatchError(InteropError::type_error(format!(
            "Unknown PlainYearMonth op: {method}"
        )))),
    }
}

fn handle_plain_month_day(method: &str, payload: &Value) -> RpcResult<Value> {
    match method {
        "new" => {
            let reference_iso_year = opt_field(payload, "referenceISOYear")
                .map(|field| {
                    let raw = field.as_i64().ok_or_else(|| {
                        InteropError::range_error("`referenceISOYear` must be an integer")
                    })?;
                    i32::try_from(raw)
                        .map_err(|_| InteropError::range_error("`referenceISOYear` out of range"))
                })
                .transpose()?;
            Ok(plain_month_day_to_json(&PlainMonthDay::new_with_overflow(
                optional_int(payload, "month", 1u8)?,
                optional_int(payload, "day", 1u8)?,
                parse_calendar(payload.get("calendar"))?,
                Overflow::Reject,
                reference_iso_year,
            )?)?)
        }
        "from" => Ok(plain_month_day_to_json(&parse_plain_month_day(
            req(payload, "item")?,
            payload.get("options"),
        )?)?),
        "with" => Ok(plain_month_day_to_json(
            &parse_plain_month_day(req(payload, "self")?, None)?.with(
                with_fields(payload, "with() requires an object")?.into_calendar_fields()?,
                Some(parse_overflow(opt_option(payload, "overflow"))?),
            )?,
        )?),
        "equals" => Ok(json!(
            parse_plain_month_day(req(payload, "self")?, None)?
                == parse_plain_month_day(req(payload, "other")?, None)?
        )),
        "toString" => Ok(json!(
            parse_plain_month_day(req(payload, "self")?, None)?
                .to_ixdtf_string(parse_display_calendar(opt_option(payload, "calendarName"))?)
        )),
        "toPlainDate" => {
            let year_value = req(payload, "year")?;
            let year_fields: TemporalFieldsInput = if year_value.is_object() {
                from_json(year_value, "toPlainDate requires { year }")?
            } else {
                return Err(InteropError::type_error("toPlainDate requires { year }").into());
            };
            Ok(plain_date_to_json(
                &parse_plain_month_day(req(payload, "self")?, None)?
                    .to_plain_date(Some(year_fields.into_calendar_fields()?))?,
            )?)
        }
        _ => Err(TemporalDispatchError(InteropError::type_error(format!(
            "Unknown PlainMonthDay op: {method}"
        )))),
    }
}

fn handle_zoned_date_time(method: &str, payload: &Value) -> RpcResult<Value> {
    match method {
        "new" | "from" | "add" | "subtract" | "with" | "withCalendar" | "withTimeZone"
        | "withPlainTime" => handle_zoned_date_time_mutate(method, payload),
        "round"
        | "until"
        | "since"
        | "compare"
        | "equals"
        | "startOfDay"
        | "getTimeZoneTransition" => handle_zoned_date_time_query(method, payload),
        "toString" | "toInstant" | "toPlainDate" | "toPlainTime" | "toPlainDateTime" => {
            handle_zoned_date_time_convert(method, payload)
        }
        _ => Err(TemporalDispatchError(InteropError::type_error(format!(
            "Unknown ZonedDateTime op: {method}"
        )))),
    }
}

fn handle_zoned_date_time_mutate(method: &str, payload: &Value) -> RpcResult<Value> {
    match method {
        "new" => Ok(zoned_date_time_to_json(&ZonedDateTime::try_new(
            parse_i128_string(req(payload, "epochNanoseconds")?, "epochNanoseconds")?,
            parse_time_zone(req(payload, "timeZone")?)?,
            parse_calendar(payload.get("calendar"))?,
        )?)?),
        "from" => Ok(zoned_date_time_to_json(&parse_zoned_date_time(
            req(payload, "item")?,
            payload.get("options"),
        )?)?),
        "add" => Ok(zoned_date_time_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?.add(
                &parse_duration(req(payload, "duration")?)?,
                Some(parse_overflow(opt_option(payload, "overflow"))?),
            )?,
        )?),
        "subtract" => Ok(zoned_date_time_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?.subtract(
                &parse_duration(req(payload, "duration")?)?,
                Some(parse_overflow(opt_option(payload, "overflow"))?),
            )?,
        )?),
        "with" => {
            let fields =
                with_fields(payload, "with() requires an object")?.into_zoned_date_time_fields()?;
            Ok(zoned_date_time_to_json(
                &parse_zoned_date_time(req(payload, "self")?, None)?.with(
                    fields,
                    Some(parse_disambiguation(opt_option(payload, "disambiguation"))?),
                    Some(parse_offset_disambiguation(
                        opt_option(payload, "offset"),
                        OffsetDisambiguation::Prefer,
                    )?),
                    Some(parse_overflow(opt_option(payload, "overflow"))?),
                )?,
            )?)
        }
        "withCalendar" => Ok(zoned_date_time_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?
                .with_calendar(parse_calendar(Some(req(payload, "calendar")?))?),
        )?),
        "withTimeZone" => Ok(zoned_date_time_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?
                .with_timezone(parse_time_zone(req(payload, "timeZone")?)?)?,
        )?),
        "withPlainTime" => Ok(zoned_date_time_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?
                .with_plain_time(optional_plain_time(payload)?)?,
        )?),
        _ => Err(TemporalDispatchError(InteropError::type_error(format!(
            "Unknown ZonedDateTime op: {method}"
        )))),
    }
}

fn handle_zoned_date_time_query(method: &str, payload: &Value) -> RpcResult<Value> {
    match method {
        "round" => Ok(zoned_date_time_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?
                .round(parse_rounding_options(req(payload, "roundTo")?)?)?,
        )?),
        "until" => Ok(duration_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?.until(
                &parse_zoned_date_time(req(payload, "other")?, None)?,
                parse_difference_settings(payload.get("options"))?,
            )?,
        )?),
        "since" => Ok(duration_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?.since(
                &parse_zoned_date_time(req(payload, "other")?, None)?,
                parse_difference_settings(payload.get("options"))?,
            )?,
        )?),
        "compare" => Ok(ordering_to_json(
            parse_zoned_date_time(req(payload, "one")?, None)?
                .compare_instant(&parse_zoned_date_time(req(payload, "two")?, None)?),
        )),
        "equals" => Ok(json!(
            parse_zoned_date_time(req(payload, "self")?, None)?
                .equals(&parse_zoned_date_time(req(payload, "other")?, None)?)?
        )),
        "startOfDay" => Ok(zoned_date_time_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?.start_of_day()?,
        )?),
        "getTimeZoneTransition" => {
            let direction = parse_transition_direction(req(payload, "direction")?)?;
            match parse_zoned_date_time(req(payload, "self")?, None)?
                .get_time_zone_transition(direction)?
            {
                Some(transition) => Ok(zoned_date_time_to_json(&transition)?),
                None => Ok(Value::Null),
            }
        }
        _ => Err(TemporalDispatchError(InteropError::type_error(format!(
            "Unknown ZonedDateTime op: {method}"
        )))),
    }
}

fn handle_zoned_date_time_convert(method: &str, payload: &Value) -> RpcResult<Value> {
    match method {
        "toString" => Ok(json!(
            parse_zoned_date_time(req(payload, "self")?, None)?.to_ixdtf_string(
                parse_display_offset(opt_option(payload, "offset"))?,
                parse_display_time_zone(opt_option(payload, "timeZoneName"))?,
                parse_display_calendar(opt_option(payload, "calendarName"))?,
                parse_to_string_options(payload.get("options"))?,
            )?
        )),
        "toInstant" => Ok(instant_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?.to_instant(),
        )?),
        "toPlainDate" => Ok(plain_date_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?.to_plain_date(),
        )?),
        "toPlainTime" => Ok(plain_time_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?.to_plain_time(),
        )?),
        "toPlainDateTime" => Ok(plain_date_time_to_json(
            &parse_zoned_date_time(req(payload, "self")?, None)?.to_plain_date_time(),
        )?),
        _ => Err(TemporalDispatchError(InteropError::type_error(format!(
            "Unknown ZonedDateTime op: {method}"
        )))),
    }
}

fn handle_duration(method: &str, payload: &Value) -> RpcResult<Value> {
    match method {
        "new" | "from" => Ok(duration_to_json(&parse_duration(req(payload, "item")?)?)?),
        "add" => Ok(duration_to_json(
            &parse_duration(req(payload, "self")?)?
                .add(&parse_duration(req(payload, "other")?)?)?,
        )?),
        "subtract" => Ok(duration_to_json(
            &parse_duration(req(payload, "self")?)?
                .subtract(&parse_duration(req(payload, "other")?)?)?,
        )?),
        "with" => {
            let duration = parse_duration(req(payload, "self")?)?;
            let overrides = parse_partial_duration(req(payload, "fields")?)?;
            let merged = PartialDuration {
                years: Some(overrides.years.unwrap_or_else(|| duration.years())),
                months: Some(overrides.months.unwrap_or_else(|| duration.months())),
                weeks: Some(overrides.weeks.unwrap_or_else(|| duration.weeks())),
                days: Some(overrides.days.unwrap_or_else(|| duration.days())),
                hours: Some(overrides.hours.unwrap_or_else(|| duration.hours())),
                minutes: Some(overrides.minutes.unwrap_or_else(|| duration.minutes())),
                seconds: Some(overrides.seconds.unwrap_or_else(|| duration.seconds())),
                milliseconds: Some(
                    overrides
                        .milliseconds
                        .unwrap_or_else(|| duration.milliseconds()),
                ),
                microseconds: Some(
                    overrides
                        .microseconds
                        .unwrap_or_else(|| duration.microseconds()),
                ),
                nanoseconds: Some(
                    overrides
                        .nanoseconds
                        .unwrap_or_else(|| duration.nanoseconds()),
                ),
            };
            Ok(duration_to_json(&Duration::from_partial_duration(merged)?)?)
        }
        "abs" => Ok(duration_to_json(
            &parse_duration(req(payload, "self")?)?.abs(),
        )?),
        "negated" => Ok(duration_to_json(
            &parse_duration(req(payload, "self")?)?.negated(),
        )?),
        "round" => {
            let round_to = req(payload, "roundTo")?;
            Ok(duration_to_json(
                &parse_duration(req(payload, "self")?)?.round(
                    parse_rounding_options(round_to)?,
                    parse_relative_to(round_to.get("relativeTo"))?,
                )?,
            )?)
        }
        "total" => {
            let total_of = req(payload, "totalOf")?;
            let (unit_text, relative_to) = if let Some(raw_unit) = total_of.as_str() {
                (raw_unit, None)
            } else {
                let raw_unit = total_of
                    .get("unit")
                    .and_then(Value::as_str)
                    .ok_or_else(|| InteropError::type_error("total() requires unit"))?;
                (raw_unit, parse_relative_to(total_of.get("relativeTo"))?)
            };
            let amount = parse_duration(req(payload, "self")?)?
                .total(parse_unit(unit_text)?, relative_to)?;
            Ok(json!(amount.as_inner()))
        }
        "compare" => Ok(ordering_to_json(
            parse_duration(req(payload, "one")?)?.compare(
                &parse_duration(req(payload, "two")?)?,
                parse_relative_to(opt_option(payload, "relativeTo"))?,
            )?,
        )),
        "toString" => Ok(json!(
            parse_duration(req(payload, "self")?)?
                .as_temporal_string(parse_to_string_options(payload.get("options"))?)?
        )),
        _ => Err(TemporalDispatchError(InteropError::type_error(format!(
            "Unknown Duration op: {method}"
        )))),
    }
}
