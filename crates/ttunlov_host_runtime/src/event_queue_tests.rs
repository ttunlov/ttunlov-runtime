use std::sync::{Arc, Mutex};

use crate::{JsEventQueue, JsWakeNotifier, lock_unpoisoned};

static STATIC_TEST_QUEUE: JsEventQueue = JsEventQueue::new("__static_test_dispatch");

#[test]
fn empty_queue_drains_empty_json_array() {
    let queue = JsEventQueue::new("__dispatch_empty");
    assert_eq!(queue.drain_json_array(), "[]");
}

#[test]
fn push_serialized_preserves_fifo_order_and_clears_on_drain() {
    let queue = JsEventQueue::new("__dispatch_fifo");
    queue.push_serialized(None, String::from(r#"{"id":1}"#), 1);
    queue.push_serialized(None, String::from(r#"{"id":2}"#), 2);
    queue.push_serialized(None, String::from(r#"{"id":3}"#), 3);

    assert_eq!(queue.drain_json_array(), r#"[{"id":1},{"id":2},{"id":3}]"#);
    assert_eq!(queue.drain_json_array(), "[]");
}

#[test]
fn push_serialized_invokes_wake_notifier_after_enqueue() {
    let queue = JsEventQueue::new("__dispatch_wake");
    let observed_calls: Arc<Mutex<Vec<(&'static str, u64)>>> = Arc::new(Mutex::new(Vec::new()));
    let captured_calls = Arc::clone(&observed_calls);
    let notifier: JsWakeNotifier = Arc::new(move |callback_name, argument| {
        lock_unpoisoned(&captured_calls).push((callback_name, argument));
    });

    queue.push_serialized(Some(&notifier), String::from(r#"{"event":"ready"}"#), 42);

    assert_eq!(
        *lock_unpoisoned(&observed_calls),
        vec![("__dispatch_wake", 42)]
    );
    assert_eq!(queue.drain_json_array(), r#"[{"event":"ready"}]"#);
}

#[test]
fn const_static_queue_is_usable_without_oncelock() {
    let _ = STATIC_TEST_QUEUE.drain_json_array();
    STATIC_TEST_QUEUE.push_serialized(None, String::from(r#""ok""#), 0);
    assert_eq!(STATIC_TEST_QUEUE.drain_json_array(), r#"["ok"]"#);
}
