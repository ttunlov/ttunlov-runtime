use super::*;

#[test]
fn resolves_advertised_candidate_address_with_optional_public_ip() {
    let local_address: SocketAddr = "127.0.0.1:45000".parse().expect("valid local addr");
    assert_eq!(
        resolve_advertised_candidate_address(local_address, None).expect("default addr"),
        local_address
    );
    let public_address = resolve_advertised_candidate_address(local_address, Some("203.0.113.10"))
        .expect("public addr");
    assert_eq!(
        public_address,
        "203.0.113.10:45000".parse::<SocketAddr>().expect("valid")
    );
    assert!(resolve_advertised_candidate_address(local_address, Some("not-an-ip")).is_err());
}

#[test]
fn rejects_invalid_sdp_with_signaling_error() {
    let local_address: SocketAddr = "127.0.0.1:45001".parse().expect("valid local addr");
    let mut server_state = ServerState {
        server_id: 1,
        local_address,
        advertised_candidate_address: local_address,
        peers: HashMap::new(),
        next_peer_id: 1,
        wake_notifier: None,
    };
    let invalid_sdp = validate_and_accept_offer(&mut server_state, "invalid-sdp");
    assert_eq!(
        invalid_sdp.expect_err("reject invalid sdp").0,
        "RTCSignalingError"
    );
}

#[test]
fn rejects_unknown_rpc_operation() {
    let response = dispatch_net_webrtc_rpc("unknown_op", "{}");
    assert!(response.contains("Unknown net_webrtc_call operation"));
}
