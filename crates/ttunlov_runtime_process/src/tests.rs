use serde_json::json;
use ttunlov_host_runtime::set_startup_arguments;
use ttunlov_interop::RpcRequest;

use crate::{
    dispatch_runtime_process_rpc, executable_path, get_umask, parent_process_id, process_arguments,
    process_id, process_priority, set_process_priority, set_umask, working_directory,
};

#[test]
fn reads_process_identity_arguments_and_paths() {
    assert!(process_id() > 0);
    #[cfg(unix)]
    assert!(parent_process_id() > 0);

    set_startup_arguments(vec!["--verbose".to_owned(), "input.txt".to_owned()]);
    assert_eq!(process_arguments(), vec!["--verbose", "input.txt"]);

    assert_ne!(executable_path().expect("executable path"), "");
    assert_ne!(working_directory().expect("working directory"), "");
}

#[test]
fn reads_priority_and_validates_bounds() {
    let current_priority = process_priority(None).expect("current priority");
    assert!((-20..=19).contains(&current_priority));

    let out_of_range = set_process_priority(99, None).expect_err("priority 99 must fail");
    assert_eq!(out_of_range.name, "ProcessError");
}

#[cfg(unix)]
#[test]
fn umask_round_trip_and_validation() {
    let original = get_umask().expect("get umask");
    let previous = set_umask(0o027).expect("set umask");
    assert_eq!(previous, original);
    assert_eq!(get_umask().expect("read updated umask"), 0o027);
    let restored_prev = set_umask(original).expect("restore umask");
    assert_eq!(restored_prev, 0o027);

    let invalid = set_umask(0o1000).expect_err("umask > 0o777 must fail");
    assert_eq!(invalid.name, "ProcessError");
}

#[test]
fn rpc_dispatcher_handles_queries_and_rejects_unknown() {
    for operation in [
        "get_pid",
        "get_ppid",
        "get_arguments",
        "get_executable_path",
        "get_working_directory",
        "get_priority",
        "get_umask",
    ] {
        let mut request = RpcRequest {
            operation,
            payload: json!({}),
            bytes: &[],
        };
        let response =
            dispatch_runtime_process_rpc(&mut request).expect("valid process RPC must succeed");
        assert!(response.is_object());
    }

    let mut unknown_request = RpcRequest {
        operation: "explode",
        payload: json!({}),
        bytes: &[],
    };
    let unknown_error = dispatch_runtime_process_rpc(&mut unknown_request)
        .expect_err("unknown operation must fail");
    assert_eq!(unknown_error.name, "TypeError");
}
