use std::io::Write;
use std::sync::Arc;

use ttunlov_host_runtime::NativeRegistry;

use ttunlov_interop::RpcRequest;

use super::{
    BlobBacking, BlobEntry, ObjectUrlRegistry, handle_blob_binary_rpc, handle_blob_rpc,
    ttunlov_register_web_blob,
};

#[test]
fn registers_blob_rpc_binding() {
    let mut native_registry = NativeRegistry::new();
    // SAFETY: `native_registry` is valid.
    unsafe { ttunlov_register_web_blob(native_registry.as_raw_ptr()) };
    assert!(native_registry.contains("web_blob_call"));
}

#[test]
fn owned_and_embedded_static_blobs_slice_and_read() {
    let owned_bytes: Arc<[u8]> = Arc::from(&b"hello owned blob"[..]);
    let owned_entry = BlobEntry::from_owned(owned_bytes, "TEXT/PLAIN");
    assert!(matches!(owned_entry.backing(), BlobBacking::Owned(_)));
    assert_eq!(owned_entry.mime_type(), "text/plain");
    assert_eq!(owned_entry.len(), 16);
    assert_eq!(
        owned_entry.slice(6, 11, None).read_all().expect("slice"),
        b"owned"
    );

    let static_entry = BlobEntry::from_static(b"embedded static bytes", "application/octet-stream");
    assert!(matches!(
        static_entry.backing(),
        BlobBacking::EmbeddedStatic(_)
    ));
    assert_eq!(static_entry.read_range(9, 15).expect("range"), b"static");
    assert_eq!(
        static_entry
            .slice(9, 21, Some("text/plain"))
            .read_range(0, 6)
            .expect("sliced range"),
        b"static"
    );
}

#[test]
fn lazy_file_blob_reads_ranges_and_slices_on_demand() {
    let temporary_file_path =
        std::env::temp_dir().join(format!("ttunlov_web_blob_lazy_{}.bin", std::process::id()));
    {
        let mut file_handle = std::fs::File::create(&temporary_file_path).expect("create temp");
        file_handle
            .write_all(b"0123456789abcdefghijklmnopqrstuvwxyz")
            .expect("write temp");
    }

    let lazy_entry =
        BlobEntry::from_lazy_file(&temporary_file_path, 10, None, "text/plain").expect("lazy blob");
    assert!(matches!(lazy_entry.backing(), BlobBacking::LazyFile { .. }));
    assert_eq!(lazy_entry.len(), 26);
    assert_eq!(lazy_entry.read_range(0, 5).expect("range"), b"abcde");

    let sliced_entry = lazy_entry.slice(3, 8, Some("text/plain"));
    assert_eq!(sliced_entry.read_all().expect("sub read"), b"defgh");

    let _ = std::fs::remove_file(&temporary_file_path);
}

#[test]
fn object_url_registry_creates_and_revokes_blob_ttunlov_urls() {
    let registry = ObjectUrlRegistry::new();
    let object_url = registry.create_object_url(BlobEntry::from_static(b"asset", "text/plain"));
    assert!(object_url.starts_with("blob:ttunlov/"));
    assert_eq!(registry.len(), 1);
    assert_eq!(
        registry
            .get(&object_url)
            .expect("present")
            .read_all()
            .expect("read"),
        b"asset"
    );
    assert!(registry.revoke_object_url(&object_url));
    assert!(!registry.revoke_object_url(&object_url));
    assert!(registry.is_empty());

    let mut create_request =
        RpcRequest::parse("create", r#"{"type":"text/plain"}"#, b"hi").expect("parse");
    let created_bytes = handle_blob_binary_rpc(&mut create_request).expect("create");
    let created_response: serde_json::Value = serde_json::from_slice(&created_bytes).expect("json");
    let blob_handle_id = created_response["id"].as_u64().expect("id");
    let mint_payload = format!(r#"{{"id":{blob_handle_id}}}"#);
    let mut mint_request =
        RpcRequest::parse("create_object_url", &mint_payload, &[]).expect("parse");
    let minted_response = handle_blob_rpc(&mut mint_request).expect("mint");
    let rpc_object_url = minted_response["url"].as_str().expect("url");
    assert!(rpc_object_url.starts_with("blob:ttunlov/"));
    let revoke_payload = format!(r#"{{"url":"{rpc_object_url}"}}"#);
    let mut revoke_request =
        RpcRequest::parse("revoke_object_url", &revoke_payload, &[]).expect("parse");
    let _ = handle_blob_rpc(&mut revoke_request).expect("revoke");
    let mut release_request = RpcRequest::parse("release", &mint_payload, &[]).expect("parse");
    let released = handle_blob_rpc(&mut release_request).expect("release");
    assert_eq!(released["released"], true);
}
