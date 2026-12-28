//! Platform-abstracted host OS IANA timezone lookup for `Temporal.Now.timeZoneId()`.

use std::env;
use std::fs;
use std::path::Path;

use temporal_rs::TimeZone;

/// Platform abstraction for resolving the host OS's current IANA timezone identifier.
pub trait HostTimeZoneProvider {
    /// Returns a validated IANA timezone identifier (for example `"America/New_York"` or `"UTC"`).
    fn local_iana_time_zone(&self) -> String;
}

/// Linux IANA timezone resolver checking `TZ`, `/etc/localtime` symlink, and `/etc/timezone`.
#[derive(Clone, Copy, Debug, Default)]
pub struct LinuxTimeZoneProvider;

impl LinuxTimeZoneProvider {
    fn validate_iana(candidate: &str) -> Option<String> {
        let trimmed_candidate = candidate.trim().trim_start_matches(':');
        if trimmed_candidate.is_empty() {
            return None;
        }
        let parsed_time_zone = TimeZone::try_from_str(trimmed_candidate).ok()?;
        let time_zone_identifier = parsed_time_zone.identifier().ok()?;
        Some(time_zone_identifier)
    }

    fn from_localtime_symlink(symlink_path: &Path) -> Option<String> {
        let symlink_target = fs::read_link(symlink_path).ok()?;
        let target_text = symlink_target.to_string_lossy();
        let (_, iana_identifier) = target_text.rsplit_once("zoneinfo/")?;
        Self::validate_iana(iana_identifier)
    }

    fn from_etc_timezone(timezone_file_path: &Path) -> Option<String> {
        let file_contents = fs::read_to_string(timezone_file_path).ok()?;
        Self::validate_iana(&file_contents)
    }
}

impl HostTimeZoneProvider for LinuxTimeZoneProvider {
    fn local_iana_time_zone(&self) -> String {
        if let Ok(time_zone_environment) = env::var("TZ")
            && let Some(valid_identifier) = Self::validate_iana(&time_zone_environment)
        {
            return valid_identifier;
        }
        if let Some(valid_identifier) = Self::from_localtime_symlink(Path::new("/etc/localtime")) {
            return valid_identifier;
        }
        if let Some(valid_identifier) = Self::from_etc_timezone(Path::new("/etc/timezone")) {
            return valid_identifier;
        }
        "UTC".to_owned()
    }
}

/// Resolves the active host OS IANA timezone using the current platform backend.
#[must_use]
pub fn host_local_time_zone_id() -> String {
    LinuxTimeZoneProvider.local_iana_time_zone()
}

/// Resolves the active host OS IANA [`TimeZone`] (falling back to UTC).
#[must_use]
pub fn host_local_time_zone() -> TimeZone {
    let time_zone_identifier = host_local_time_zone_id();
    TimeZone::try_from_str(&time_zone_identifier).unwrap_or(TimeZone::utc())
}

#[cfg(test)]
#[path = "timezone_tests.rs"]
mod tests;
