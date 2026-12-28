use std::fs;

use serde_json::Value;
use ttunlov_host_runtime::NativeRegistry;
use ttunlov_interop::RpcRequest;

use super::{PersistentStorageStore, handle_web_storage_rpc, ttunlov_register_web_storage};

fn call_storage(operation: &str, payload: &str) -> Value {
    let mut request = RpcRequest::parse(operation, payload, &[]).expect("valid request");
    handle_web_storage_rpc(&mut request).expect("storage rpc ok")
}

#[test]
fn registers_web_storage_binding() {
    let mut registry = NativeRegistry::new();
    // SAFETY: `registry` is valid for the duration of the call.
    unsafe { ttunlov_register_web_storage(registry.as_raw_ptr()) };
    assert!(registry.contains("web_storage_call"));
}

#[test]
fn persistent_store_survives_reopen_and_compaction() {
    let storage_directory = std::env::temp_dir().join(format!(
        "ttunlov_io_keyvalues_persist_{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&storage_directory);

    {
        let mut store =
            PersistentStorageStore::open_persistent(storage_directory.clone()).expect("open");
        assert_eq!(
            store
                .set_item("theme".to_owned(), "dark".to_owned())
                .expect("set"),
            None
        );
        assert_eq!(
            store
                .set_item("lang".to_owned(), "en".to_owned())
                .expect("set"),
            None
        );
        assert_eq!(
            store.remove_item("lang").expect("remove").as_deref(),
            Some("en")
        );
        assert_eq!(store.length(), 1);
        store.compact().expect("compact");
        assert_eq!(
            store
                .set_item("font".to_owned(), "mono".to_owned())
                .expect("set"),
            None
        );
    }

    assert!(storage_directory.join("storage.redb").is_file());

    {
        let reopened =
            PersistentStorageStore::open_persistent(storage_directory.clone()).expect("reopen");
        assert_eq!(reopened.length(), 2);
        assert_eq!(reopened.get_item("theme"), Some("dark"));
        assert_eq!(reopened.get_item("font"), Some("mono"));
        assert_eq!(reopened.get_item("lang"), None);
    }

    let _ = fs::remove_dir_all(&storage_directory);
}

#[test]
fn local_storage_rpc_round_trips_entries() {
    let _ = call_storage("clear", "{}");
    let _ = call_storage("set_item", r#"{"key":"token","value":"abc"}"#);
    let read = call_storage("get_item", r#"{"key":"token"}"#);
    assert_eq!(read["value"].as_str(), Some("abc"));
    let length = call_storage("length", "{}");
    assert_eq!(length["length"].as_u64(), Some(1));
    let _ = call_storage("clear", "{}");
}
