use std::sync::{Arc, Mutex};

use serde_json::Value;

use crate::{
    BatteryStatus, DEFAULT_LOCALE, InteropError, LocalePreferences, NAVIGATOR_EVENT_QUEUE,
    NavigatorBackend, NavigatorEvent, NavigatorService, NotificationBackend, NotificationRequest,
    desktop_ac_battery_status, dispatch_navigator_operation, lock_unpoisoned,
    normalize_posix_locale_to_bcp47, parse_linux_battery_status,
    parse_locale_preferences_from_values,
};

struct MockNavigatorBackend {
    clipboard: Mutex<String>,
    wake_lock_cookies: Mutex<Vec<u32>>,
    next_cookie: Mutex<u32>,
}

impl MockNavigatorBackend {
    fn new() -> Self {
        Self {
            clipboard: Mutex::new(String::new()),
            wake_lock_cookies: Mutex::new(Vec::new()),
            next_cookie: Mutex::new(10),
        }
    }
}

impl NavigatorBackend for MockNavigatorBackend {
    fn hardware_concurrency(&self) -> usize {
        8
    }

    fn is_online(&self) -> bool {
        true
    }

    fn locale_preferences(&self) -> LocalePreferences {
        LocalePreferences {
            language: "en-US".to_owned(),
            languages: vec!["en-US".to_owned()],
        }
    }

    fn read_clipboard_text(&self) -> Result<String, InteropError> {
        Ok(lock_unpoisoned(&self.clipboard).clone())
    }

    fn write_clipboard_text(&self, text: &str) -> Result<(), InteropError> {
        *lock_unpoisoned(&self.clipboard) = text.to_owned();
        Ok(())
    }

    fn acquire_screen_wake_lock(&self, _application_name: &str, _reason: &str) -> Option<u32> {
        let mut next = lock_unpoisoned(&self.next_cookie);
        let cookie = *next;
        *next += 1;
        lock_unpoisoned(&self.wake_lock_cookies).push(cookie);
        Some(cookie)
    }

    fn release_screen_wake_lock(&self, cookie: u32) {
        lock_unpoisoned(&self.wake_lock_cookies).retain(|active| *active != cookie);
    }

    fn query_battery(&self) -> BatteryStatus {
        desktop_ac_battery_status()
    }

    fn start_passive_observers(&self, _on_event: Arc<dyn Fn(NavigatorEvent) + Send + Sync>) {}
}

struct MockNotificationBackend {
    closed_platform_ids: Mutex<Vec<u32>>,
    next_platform_id: Mutex<u32>,
}

impl MockNotificationBackend {
    fn new() -> Self {
        Self {
            closed_platform_ids: Mutex::new(Vec::new()),
            next_platform_id: Mutex::new(100),
        }
    }
}

impl NotificationBackend for MockNotificationBackend {
    fn show_notification(
        &self,
        request: &NotificationRequest,
        on_event: Arc<dyn Fn(NavigatorEvent) + Send + Sync>,
    ) -> Option<u32> {
        let mut next = lock_unpoisoned(&self.next_platform_id);
        let platform_id = *next;
        *next += 1;
        on_event(NavigatorEvent::Notification {
            id: request.id,
            event: "show".to_owned(),
            message: None,
        });
        Some(platform_id)
    }

    fn close_notification(&self, platform_identifier: u32) {
        lock_unpoisoned(&self.closed_platform_ids).push(platform_identifier);
    }
}

static TEST_EVENT_QUEUE_GUARD: Mutex<()> = Mutex::new(());

fn create_test_service() -> (std::sync::MutexGuard<'static, ()>, NavigatorService) {
    // Serialize tests that drain the process-global NAVIGATOR_EVENT_QUEUE.
    let guard = lock_unpoisoned(&TEST_EVENT_QUEUE_GUARD);
    let _ = NAVIGATOR_EVENT_QUEUE.drain_json_array();
    (
        guard,
        NavigatorService::new(
            Box::new(MockNavigatorBackend::new()),
            Box::new(MockNotificationBackend::new()),
        ),
    )
}

#[test]
fn normalizes_posix_locales_to_bcp47() {
    assert_eq!(
        normalize_posix_locale_to_bcp47("en_US.UTF-8").as_deref(),
        Some("en-US")
    );
    assert_eq!(
        normalize_posix_locale_to_bcp47("fr_ca.utf8@euro").as_deref(),
        Some("fr-CA")
    );
    assert_eq!(
        normalize_posix_locale_to_bcp47("zh_Hans_CN.UTF-8").as_deref(),
        Some("zh-Hans-CN")
    );
    assert_eq!(normalize_posix_locale_to_bcp47("C"), None);
    assert_eq!(normalize_posix_locale_to_bcp47("POSIX"), None);
    assert_eq!(normalize_posix_locale_to_bcp47("   "), None);
}

#[test]
fn parses_locale_preferences_with_precedence_and_deduplication() {
    let preferences = parse_locale_preferences_from_values(
        Some("de_DE.UTF-8"),
        Some("fr_FR.UTF-8"),
        Some("en_US.UTF-8"),
        Some("de_DE:en_GB:fr_FR:C"),
    );
    assert_eq!(preferences.language, "de-DE");
    assert_eq!(preferences.languages, vec!["de-DE", "en-GB", "fr-FR"]);

    let fallback = parse_locale_preferences_from_values(Some("C"), None, Some("POSIX"), Some(""));
    assert_eq!(fallback.language, DEFAULT_LOCALE);
    assert_eq!(fallback.languages, vec![DEFAULT_LOCALE]);
}

#[test]
fn returns_desktop_ac_battery_defaults() {
    let status = desktop_ac_battery_status();
    assert!(status.charging);
    assert_eq!(status.charging_time, Some(0.0));
    assert_eq!(status.discharging_time, None);
    assert!((status.level - 1.0).abs() < f64::EPSILON);
}

#[test]
fn parses_linux_sysfs_discharging_and_charging_battery() {
    let discharging = parse_linux_battery_status(
        Some("Discharging\n"),
        Some(50.0),
        Some(20_000_000.0),
        Some(40_000_000.0),
        Some(10_000_000.0),
    );
    assert!(!discharging.charging);
    assert!((discharging.level - 0.5).abs() < f64::EPSILON);
    assert_eq!(discharging.charging_time, None);
    assert_eq!(discharging.discharging_time, Some(7200.0));

    let charging = parse_linux_battery_status(
        Some("Charging"),
        Some(75.0),
        Some(30_000_000.0),
        Some(40_000_000.0),
        Some(20_000_000.0),
    );
    assert!(charging.charging);
    assert!((charging.level - 0.75).abs() < f64::EPSILON);
    assert_eq!(charging.charging_time, Some(1800.0));
    assert_eq!(charging.discharging_time, None);
}

#[test]
fn clipboard_round_trips_text() {
    let (_guard, service) = create_test_service();
    let initial = dispatch_navigator_operation(&service, "clipboard_read_text", "{}");
    assert_eq!(initial.unwrap()["text"], "");

    let write_result = dispatch_navigator_operation(
        &service,
        "clipboard_write_text",
        r#"{"text":"hello navigator"}"#,
    );
    assert!(write_result.is_ok());

    let read_back = dispatch_navigator_operation(&service, "clipboard_read_text", "{}");
    assert_eq!(read_back.unwrap()["text"], "hello navigator");
}

#[test]
fn wake_lock_acquires_and_releases_once() {
    let (_guard, service) = create_test_service();
    let lock_id = service.acquire_wake_lock();
    assert!(service.release_wake_lock(lock_id));
    assert!(!service.release_wake_lock(lock_id));

    let events: Vec<Value> = serde_json::from_str(&NAVIGATOR_EVENT_QUEUE.drain_json_array())
        .expect("event queue must serialize valid JSON");
    assert_eq!(events.len(), 1);
    assert_eq!(events[0]["type"], "wakelockrelease");
    assert_eq!(events[0]["id"], lock_id);
}

#[test]
fn queues_online_offline_and_language_change_events() {
    let (_guard, service) = create_test_service();
    assert!(!service.set_online_override(Some(false)));
    assert!(!service.set_online_override(Some(false)));
    assert!(service.set_online_override(Some(true)));

    service.set_locale_override(LocalePreferences {
        language: "ja-JP".to_owned(),
        languages: vec!["ja-JP".to_owned(), "en-US".to_owned()],
    });

    let events: Vec<Value> = serde_json::from_str(&NAVIGATOR_EVENT_QUEUE.drain_json_array())
        .expect("event queue must serialize valid JSON");
    assert_eq!(events.len(), 3);
    assert_eq!(events[0]["type"], "offline");
    assert_eq!(events[1]["type"], "online");
    assert_eq!(events[2]["type"], "languagechange");
    assert_eq!(events[2]["language"], "ja-JP");
}

#[test]
fn notification_lifecycle_and_tag_replacement() {
    let (_guard, service) = create_test_service();
    let first = dispatch_navigator_operation(
        &service,
        "notification_show",
        r#"{"title":"Build","body":"Started","tag":"build-status"}"#,
    )
    .expect("first notification should succeed");
    let first_id = first["id"].as_u64().expect("notification id");

    let second = dispatch_navigator_operation(
        &service,
        "notification_show",
        r#"{"title":"Build","body":"Finished","tag":"build-status"}"#,
    )
    .expect("second notification should succeed");
    let second_id = second["id"].as_u64().expect("notification id");
    assert_ne!(first_id, second_id);

    assert!(service.close_notification(second_id));
    assert!(!service.close_notification(first_id));

    let events: Vec<Value> = serde_json::from_str(&NAVIGATOR_EVENT_QUEUE.drain_json_array())
        .expect("event queue must serialize valid JSON");
    assert_eq!(events.len(), 4);
    assert_eq!(events[0]["event"], "show");
    assert_eq!(events[0]["id"], first_id);
    assert_eq!(events[1]["event"], "close");
    assert_eq!(events[1]["id"], first_id);
    assert_eq!(events[2]["event"], "show");
    assert_eq!(events[2]["id"], second_id);
    assert_eq!(events[3]["event"], "close");
    assert_eq!(events[3]["id"], second_id);
}

#[test]
fn rpc_dispatcher_returns_ok_and_error_envelopes() {
    let (_guard, service) = create_test_service();
    let battery =
        dispatch_navigator_operation(&service, "get_battery", "{}").expect("battery snapshot");
    assert!(battery["charging"].is_boolean());
    let level = battery["level"].as_f64().expect("battery level");
    assert!((0.0..=1.0).contains(&level));

    let error = dispatch_navigator_operation(&service, "does_not_exist", "{}")
        .expect_err("unknown op must fail");
    assert_eq!(error.name, "TypeError");
}
