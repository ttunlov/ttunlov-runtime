use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::json;
use ttunlov_host_runtime::NativeRegistry;

use super::{
    ChannelBroker, rpc::dispatch_runtime_channels_value, ttunlov_register_runtime_channels,
};

#[test]
fn registers_runtime_channels_binding() {
    let mut registry = NativeRegistry::new();
    // SAFETY: `registry` is valid for the duration of registration.
    unsafe { ttunlov_register_runtime_channels(registry.as_raw_ptr()) };
    assert!(registry.contains("runtime_channels_call"));
}

#[test]
fn message_channel_queues_until_started_and_triggers_wake_hook() {
    let broker = ChannelBroker::new();
    let (port_one, port_two) = broker.create_channel();
    let wake_count = Arc::new(AtomicUsize::new(0));
    let wake_count_clone = Arc::clone(&wake_count);
    broker.set_port_wake_hook(
        port_two,
        Arc::new(move || {
            wake_count_clone.fetch_add(1, Ordering::Relaxed);
        }),
    );

    let payload = r#"{"greeting":"hello"}"#.to_owned();
    broker
        .post_port_message(port_one, payload.clone())
        .expect("post message succeeds");

    // Messages remain queued until `start_port` is called.
    assert_eq!(broker.poll_port_messages(port_two), Vec::<String>::new());
    assert_eq!(wake_count.load(Ordering::Relaxed), 0);

    broker.start_port(port_two);
    assert_eq!(wake_count.load(Ordering::Relaxed), 1);

    let delivered = broker.poll_port_messages(port_two);
    assert_eq!(delivered, vec![payload]);
    assert_eq!(broker.poll_port_messages(port_two), Vec::<String>::new());
}

#[test]
fn broadcast_channel_excludes_sender_and_supports_remote_relay() {
    let broker = ChannelBroker::new();
    let sender_handle = broker.broadcast_open("events");
    let sibling_handle = broker.broadcast_open("events");
    let unrelated_handle = broker.broadcast_open("other");

    let relayed: Arc<Mutex<Vec<(String, String)>>> = Arc::new(Mutex::new(Vec::new()));
    let relayed_clone = Arc::clone(&relayed);
    broker.set_broadcast_relay_hook(Some(Arc::new(move |channel_name, payload_json| {
        relayed_clone
            .lock()
            .expect("lock")
            .push((channel_name.to_owned(), payload_json.to_owned()));
    })));

    let local_message = r#"{"source":"local"}"#;
    broker
        .broadcast_post(sender_handle, local_message)
        .expect("broadcast post");

    assert_eq!(broker.broadcast_poll(sender_handle), Vec::<String>::new());
    assert_eq!(
        broker.broadcast_poll(sibling_handle),
        vec![local_message.to_owned()]
    );
    assert_eq!(
        broker.broadcast_poll(unrelated_handle),
        Vec::<String>::new()
    );
    assert_eq!(
        *relayed.lock().expect("lock"),
        vec![("events".to_owned(), local_message.to_owned())]
    );

    let remote_message = r#"{"source":"remote"}"#;
    broker.deliver_remote_broadcast("events", remote_message);
    assert_eq!(
        broker.broadcast_poll(sender_handle),
        vec![remote_message.to_owned()]
    );
    assert_eq!(
        broker.broadcast_poll(sibling_handle),
        vec![remote_message.to_owned()]
    );
    assert_eq!(relayed.lock().expect("lock").len(), 1);

    broker.broadcast_close(sender_handle);
    assert!(broker.broadcast_post(sender_handle, "1").is_err());
}

#[test]
fn rpc_dispatcher_round_trips_ports_and_broadcasts() {
    let broker = ChannelBroker::new();
    let created = dispatch_runtime_channels_value(&broker, "channel_create", &json!({}))
        .expect("channel_create");
    let port_one = created["port1"].as_u64().expect("port1");
    let port_two = created["port2"].as_u64().expect("port2");

    dispatch_runtime_channels_value(&broker, "port_start", &json!({ "portId": port_two }))
        .expect("port_start");
    dispatch_runtime_channels_value(
        &broker,
        "port_post_message",
        &json!({ "portId": port_one, "payloadJson": r#"{"ok":true}"# }),
    )
    .expect("port_post_message");

    let polled = dispatch_runtime_channels_value(
        &broker,
        "port_poll_messages",
        &json!({ "portId": port_two }),
    )
    .expect("port_poll_messages");
    let messages = polled["messages"].as_array().expect("messages array");
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0]["payloadJson"].as_str(), Some(r#"{"ok":true}"#));
}
