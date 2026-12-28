use super::{HostTimeZoneProvider, LinuxTimeZoneProvider};

#[test]
fn validates_known_iana_identifiers_and_rejects_invalid_ones() {
    assert_eq!(
        LinuxTimeZoneProvider::validate_iana(":America/New_York").as_deref(),
        Some("America/New_York")
    );
    assert_eq!(
        LinuxTimeZoneProvider::validate_iana("UTC").as_deref(),
        Some("UTC")
    );
    assert!(LinuxTimeZoneProvider::validate_iana("Not/A_Real_Zone").is_none());
}

#[test]
fn resolves_valid_host_iana_timezone() {
    let time_zone_identifier = LinuxTimeZoneProvider.local_iana_time_zone();
    assert_ne!(time_zone_identifier, "");
    assert!(temporal_rs::TimeZone::try_from_str(&time_zone_identifier).is_ok());
}
