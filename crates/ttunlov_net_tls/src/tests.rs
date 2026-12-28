use super::*;

#[test]
fn rejects_invalid_pem_certificate_and_key() {
    assert_eq!(
        parse_certificate_chain_pem("not a pem"),
        Err(TlsError::MissingCertificate)
    );
    assert_eq!(
        parse_private_key_pem("not a key"),
        Err(TlsError::MissingPrivateKey)
    );
}

#[test]
fn rejects_invalid_server_configuration() {
    let configuration = TlsServerConfiguration {
        cert_pem: "invalid".to_owned(),
        key_pem: "invalid".to_owned(),
        alpn_protocols: None,
    };
    let result = build_server_config(&configuration);
    assert_eq!(
        result.expect_err("invalid cert"),
        TlsError::MissingCertificate
    );
}

#[test]
fn parses_dns_and_ip_server_names() {
    assert!(parse_server_name("localhost").is_ok());
    assert!(parse_server_name("127.0.0.1").is_ok());
    assert!(parse_server_name("").is_err());
}
