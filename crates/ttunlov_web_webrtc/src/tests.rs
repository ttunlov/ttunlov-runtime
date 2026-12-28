use super::*;

#[test]
fn maps_ice_connection_states() {
    assert_eq!(map_ice_connection_state(IceConnectionState::New), "new");
    assert_eq!(
        map_ice_connection_state(IceConnectionState::Connected),
        "connected"
    );
    assert_eq!(
        map_ice_connection_state(IceConnectionState::Completed),
        "completed"
    );
    assert_eq!(
        map_ice_connection_state(IceConnectionState::Disconnected),
        "disconnected"
    );
}

#[test]
fn builds_channel_config_for_reliability_modes() {
    let retransmits_request = CreateDataChannelRequest {
        peer_id: 1,
        label: "telemetry".to_owned(),
        ordered: Some(false),
        max_retransmits: Some(3),
        max_packet_life_time: None,
        protocol: Some("proto".to_owned()),
        id: Some(7),
    };
    let retransmits_config = build_channel_config(&retransmits_request);
    assert_eq!(retransmits_config.label, "telemetry");
    assert!(!retransmits_config.ordered);
    assert_eq!(retransmits_config.protocol, "proto");
    assert_eq!(retransmits_config.negotiated, Some(7));
    assert!(matches!(
        retransmits_config.reliability,
        Reliability::MaxRetransmits { retransmits: 3 }
    ));
}

#[test]
fn rejects_unknown_rpc_operation() {
    let response = dispatch_web_webrtc_rpc("unknown_op", "{}");
    assert!(response.contains("Unknown web_webrtc_call operation"));
}
