use super::*;

#[test]
fn roundtrips_quic_varints() {
    for value in [
        0u64,
        1,
        63,
        64,
        16_383,
        16_384,
        1_073_741_823,
        1_073_741_824,
    ] {
        let mut buffer = Vec::new();
        encode_quic_varint(value, &mut buffer);
        let (decoded, consumed) = decode_quic_varint(&buffer).expect("decode varint");
        assert_eq!(decoded, value);
        assert_eq!(consumed, buffer.len());
    }
}

#[test]
fn rejects_unknown_rpc_operation() {
    let response = dispatch_web_webtransport_rpc("unknown_op", "{}");
    assert!(response.contains("Unknown web_webtransport_call operation"));
}
