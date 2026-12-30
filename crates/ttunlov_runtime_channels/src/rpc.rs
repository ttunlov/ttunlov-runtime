//! JSON RPC dispatcher bridging `"runtime_channels_call"` calls from JavaScript into
//! [`ChannelBroker`].

use std::sync::Arc;

use serde_json::{Value, json};
use ttunlov_host_runtime::current_js_wake_notifier;
use ttunlov_interop::InteropError;

use crate::broker::ChannelBroker;

pub(crate) fn dispatch_runtime_channels_value(
    broker: &ChannelBroker,
    operation: &str,
    payload: &Value,
) -> Result<Value, InteropError> {
    match operation {
        "channel_create" => {
            let (port_one, port_two) = broker.create_channel();
            Ok(json!({ "port1": port_one, "port2": port_two }))
        }
        "port_post_message" => {
            let port_id = require_u64(payload, "portId")?;
            let payload_json = extract_payload_json(payload);
            broker.post_port_message(port_id, payload_json)?;
            Ok(Value::Null)
        }
        "port_poll_messages" => {
            let port_id = require_u64(payload, "portId")?;
            let messages: Vec<Value> = broker
                .poll_port_messages(port_id)
                .iter()
                .map(|payload_json| serialize_message(payload_json))
                .collect();
            Ok(json!({ "messages": messages }))
        }
        "port_start" => dispatch_port_start(broker, payload),
        "port_close" => {
            let port_id = require_u64(payload, "portId")?;
            broker.close_port(port_id);
            Ok(Value::Null)
        }
        "broadcast_open" => dispatch_broadcast_open(broker, payload),
        "broadcast_post" => {
            let handle_id = require_u64(payload, "handleId")?;
            let payload_json = extract_payload_json(payload);
            broker.broadcast_post(handle_id, &payload_json)?;
            Ok(Value::Null)
        }
        "broadcast_poll" => {
            let handle_id = require_u64(payload, "handleId")?;
            let messages: Vec<Value> = broker
                .broadcast_poll(handle_id)
                .iter()
                .map(|payload_json| serialize_message(payload_json))
                .collect();
            Ok(json!({ "messages": messages }))
        }
        "broadcast_close" => {
            let handle_id = require_u64(payload, "handleId")?;
            broker.broadcast_close(handle_id);
            Ok(Value::Null)
        }
        unknown => Err(InteropError::type_error(format!(
            "Unknown runtime_channels operation '{unknown}'"
        ))),
    }
}

fn dispatch_port_start(broker: &ChannelBroker, payload: &Value) -> Result<Value, InteropError> {
    let port_id = require_u64(payload, "portId")?;
    if let Some(notifier) = current_js_wake_notifier() {
        broker.set_port_wake_hook(
            port_id,
            Arc::new(move || notifier("__ttunlov_channels_port_wake", port_id)),
        );
    }
    broker.start_port(port_id);
    Ok(Value::Null)
}

fn dispatch_broadcast_open(broker: &ChannelBroker, payload: &Value) -> Result<Value, InteropError> {
    let channel_name = require_string(payload, "name")?;
    let handle_id = broker.broadcast_open(channel_name);
    if let Some(notifier) = current_js_wake_notifier() {
        broker.set_broadcast_wake_hook(
            handle_id,
            Arc::new(move || notifier("__ttunlov_channels_broadcast_wake", handle_id)),
        );
    }
    Ok(json!({ "handleId": handle_id }))
}

fn require_u64(payload: &Value, field_name: &str) -> Result<u64, InteropError> {
    payload
        .get(field_name)
        .and_then(Value::as_u64)
        .ok_or_else(|| InteropError::type_error(format!("Missing numeric field '{field_name}'")))
}

fn require_string<'a>(payload: &'a Value, field_name: &str) -> Result<&'a str, InteropError> {
    payload
        .get(field_name)
        .and_then(Value::as_str)
        .ok_or_else(|| InteropError::type_error(format!("Missing string field '{field_name}'")))
}

fn extract_payload_json(payload: &Value) -> String {
    payload
        .get("payloadJson")
        .and_then(Value::as_str)
        .unwrap_or("null")
        .to_owned()
}

fn serialize_message(payload_json: &str) -> Value {
    json!({ "payloadJson": payload_json })
}
