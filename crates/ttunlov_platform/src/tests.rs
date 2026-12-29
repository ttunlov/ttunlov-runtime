use serde_json::json;
use ttunlov_interop::RpcRequest;

use crate::environment::{EnvironmentOverlay, dispatch_platform_environment_rpc_with};
use crate::operating_system::{
    architecture, dispatch_platform_operating_system_rpc, hostname, kernel_release,
    network_interfaces, operating_system, operating_system_version, parse_os_release_version,
    parse_passwd_entry_for_uid, target_triple, uptime_seconds, user_info,
};
use crate::path::{dispatch_platform_path_rpc, snapshot_platform_paths};

#[test]
fn set_get_has_remove_round_trip() {
    let overlay = EnvironmentOverlay::new();
    let variable_name = "TTUNLOV_TEST_ENV_ROUND_TRIP_1";

    assert_eq!(overlay.get(variable_name).expect("get missing"), None);
    assert!(!overlay.has(variable_name).expect("has missing"));

    overlay
        .set(variable_name, "hello-world")
        .expect("set variable");
    assert_eq!(
        overlay.get(variable_name).expect("get set").as_deref(),
        Some("hello-world")
    );
    assert!(overlay.has(variable_name).expect("has set"));

    assert!(overlay.remove(variable_name).expect("remove existing"));
    assert!(!overlay.remove(variable_name).expect("remove absent"));
    assert_eq!(overlay.get(variable_name).expect("get removed"), None);
}

#[test]
fn environment_rpc_operations_get_set_remove_and_to_object() {
    let overlay = EnvironmentOverlay::new();
    let variable_name = "TTUNLOV_TEST_ENV_RPC_SNAPSHOT_1";

    let mut set_request = RpcRequest {
        operation: "set",
        payload: json!({ "name": variable_name, "value": "42" }),
        bytes: &[],
    };
    dispatch_platform_environment_rpc_with(&overlay, &mut set_request).expect("rpc set");

    let mut get_request = RpcRequest {
        operation: "get",
        payload: json!({ "name": variable_name }),
        bytes: &[],
    };
    let get_response =
        dispatch_platform_environment_rpc_with(&overlay, &mut get_request).expect("rpc get");
    assert_eq!(get_response["value"], json!("42"));

    let mut object_request = RpcRequest {
        operation: "to_object",
        payload: json!({}),
        bytes: &[],
    };
    let object_response = dispatch_platform_environment_rpc_with(&overlay, &mut object_request)
        .expect("rpc to_object");
    assert_eq!(object_response["variables"][variable_name], json!("42"));

    let mut remove_request = RpcRequest {
        operation: "remove",
        payload: json!({ "name": variable_name }),
        bytes: &[],
    };
    let remove_response =
        dispatch_platform_environment_rpc_with(&overlay, &mut remove_request).expect("rpc remove");
    assert_eq!(remove_response["removed"], json!(true));
}

#[test]
fn environment_rejects_invalid_names_values_and_unknown_operations() {
    let overlay = EnvironmentOverlay::new();

    for invalid_name in ["", "BAD=NAME", "BAD\0NAME"] {
        let error = overlay
            .get(invalid_name)
            .expect_err("invalid name must fail");
        assert_eq!(error.name, "EnvironmentError");
    }

    let value_error = overlay
        .set("TTUNLOV_TEST_ENV_VALID", "bad\0value")
        .expect_err("NUL value must fail");
    assert_eq!(value_error.name, "EnvironmentError");

    let mut unknown_request = RpcRequest {
        operation: "explode",
        payload: json!({}),
        bytes: &[],
    };
    let unknown_error = dispatch_platform_environment_rpc_with(&overlay, &mut unknown_request)
        .expect_err("unknown operation must fail");
    assert_eq!(unknown_error.name, "TypeError");
}

#[test]
fn static_identity_helpers_return_valid_values() {
    assert!(matches!(
        operating_system(),
        "linux" | "macos" | "windows" | "android" | "ios"
    ));
    assert!(matches!(
        architecture(),
        "x86-64" | "x86" | "arm64" | "arm32"
    ));
    assert!(target_triple().contains('-'));
}

#[test]
fn host_queries_succeed_and_return_non_empty_metadata() {
    assert_ne!(kernel_release().expect("kernel release"), "");
    assert_ne!(operating_system_version().expect("os version"), "");
    assert_ne!(hostname().expect("hostname"), "");
    let _uptime = uptime_seconds().expect("uptime seconds");

    let interfaces = network_interfaces().expect("network interfaces");
    assert!(
        interfaces
            .iter()
            .any(|entry| entry.is_internal && entry.address == "127.0.0.1"),
        "expected IPv4 loopback address in network interfaces"
    );

    let current_user = user_info();
    assert_ne!(current_user.username, "");
    #[cfg(target_os = "linux")]
    {
        assert!(current_user.uid.is_some());
        assert!(current_user.gid.is_some());
    }
}

#[test]
fn parses_os_release_and_passwd_formats() {
    let os_release = "\
NAME=\"Fedora Linux\"
VERSION=\"41 (Workstation Edition)\"
PRETTY_NAME=\"Fedora Linux 41 (Workstation Edition)\"
";
    assert_eq!(
        parse_os_release_version(os_release).as_deref(),
        Some("Fedora Linux 41 (Workstation Edition)")
    );

    let fallback_os_release = "NAME=Alpine\nVERSION=3.21\n";
    assert_eq!(
        parse_os_release_version(fallback_os_release).as_deref(),
        Some("Alpine 3.21")
    );

    let passwd = "\
root:x:0:0:root:/root:/bin/bash
alice:x:1000:1000:Alice:/home/alice:/bin/zsh
";
    assert_eq!(
        parse_passwd_entry_for_uid(passwd, 1000),
        Some((
            "alice".to_owned(),
            Some("/home/alice".to_owned()),
            Some("/bin/zsh".to_owned()),
        ))
    );
    assert_eq!(parse_passwd_entry_for_uid(passwd, 9999), None);
}

#[test]
fn operating_system_rpc_dispatcher_handles_all_operations_and_rejects_unknown() {
    for operation in [
        "static_info",
        "hostname",
        "uptime_seconds",
        "network_interfaces",
        "user_info",
    ] {
        let mut request = RpcRequest {
            operation,
            payload: json!({}),
            bytes: &[],
        };
        let response = dispatch_platform_operating_system_rpc(&mut request)
            .expect("valid RPC operation must succeed");
        assert!(response.is_object());
    }

    let mut unknown_request = RpcRequest {
        operation: "unknown_op",
        payload: json!({}),
        bytes: &[],
    };
    let unknown_error = dispatch_platform_operating_system_rpc(&mut unknown_request)
        .expect_err("unknown operation must fail");
    assert_eq!(unknown_error.name, "TypeError");
}

#[cfg(unix)]
#[test]
fn unix_network_helpers_format_mac_and_cidr_prefixes() {
    use std::net::{Ipv4Addr, Ipv6Addr};

    use crate::unix_network::{format_mac_bytes, ipv4_prefix_length, ipv6_prefix_length};

    assert_eq!(
        format_mac_bytes(&[0x00, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e]),
        "00:1a:2b:3c:4d:5e"
    );
    assert_eq!(
        ipv4_prefix_length(Ipv4Addr::new(255, 255, 255, 0)),
        Some(24)
    );
    assert_eq!(ipv4_prefix_length(Ipv4Addr::new(255, 0, 255, 0)), None);
    assert_eq!(
        ipv6_prefix_length(Ipv6Addr::new(0xffff, 0xffff, 0xffff, 0xffff, 0, 0, 0, 0)),
        Some(64)
    );
}

#[test]
fn path_snapshot_returns_non_empty_application_and_platform_tokens() {
    let snapshot = snapshot_platform_paths();
    assert_ne!(snapshot.application.data, "");
    assert_ne!(snapshot.application.config, "");
    assert_ne!(snapshot.application.state, "");
    assert_ne!(snapshot.application.cache, "");
    assert_ne!(snapshot.temporary, "");
}

#[test]
fn path_rpc_dispatcher_handles_snapshot_cwd_and_rejects_unknown() {
    let mut snapshot_request = RpcRequest {
        operation: "snapshot",
        payload: json!({}),
        bytes: &[],
    };
    let snapshot_response =
        dispatch_platform_path_rpc(&mut snapshot_request).expect("snapshot RPC");
    assert!(snapshot_response["application"]["data"].is_string());

    let mut cwd_request = RpcRequest {
        operation: "current_working_directory",
        payload: json!({}),
        bytes: &[],
    };
    let cwd_response = dispatch_platform_path_rpc(&mut cwd_request).expect("cwd RPC");
    assert!(cwd_response["path"].as_str().is_some_and(|p| !p.is_empty()));

    let mut unknown_request = RpcRequest {
        operation: "unknown_op",
        payload: json!({}),
        bytes: &[],
    };
    let unknown_error =
        dispatch_platform_path_rpc(&mut unknown_request).expect_err("unknown op must fail");
    assert_eq!(unknown_error.name, "TypeError");
}
