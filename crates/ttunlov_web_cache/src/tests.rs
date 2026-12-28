use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};
use ttunlov_host_runtime::NativeRegistry;
use ttunlov_interop::{RpcRequest, dispatch_json_channel};

use super::{
    CacheMatchOptions, CachePutEntry, HttpHeaderPair, cache_delete, cache_keys, cache_match_all,
    cache_put, cache_storage_delete, cache_storage_has, cache_storage_keys, cache_storage_open,
    handle_web_cache_binary_rpc, handle_web_cache_rpc, ttunlov_register_web_cache,
};

static TEST_CACHE_SEQUENCE: AtomicU64 = AtomicU64::new(1);

fn unique_cache_name(prefix: &str) -> String {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock after epoch")
        .as_nanos();
    let sequence = TEST_CACHE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    format!("ttunlov_test_{prefix}_{stamp}_{sequence}")
}

fn call_cache_json(operation: &str, payload: &str) -> Value {
    let raw = dispatch_json_channel(operation, payload, handle_web_cache_rpc);
    serde_json::from_str(&raw).expect("cache RPC response is valid JSON")
}

#[test]
fn registers_web_cache_bindings() {
    let mut registry = NativeRegistry::new();
    // SAFETY: `registry` is valid for the duration of the call.
    unsafe { ttunlov_register_web_cache(registry.as_raw_ptr()) };
    assert!(registry.contains("web_cache_call"));
    assert!(registry.contains("web_cache_binary_call"));
}

#[test]
fn cache_storage_open_put_match_keys_and_delete_round_trip() {
    let cache_name = unique_cache_name("round_trip");
    let default_options = CacheMatchOptions::default();

    cache_storage_open(&cache_name).expect("open cache");
    assert!(cache_storage_has(&cache_name));
    assert!(
        cache_storage_keys()
            .expect("list caches")
            .contains(&cache_name)
    );

    let url = "https://example.test/api/items";
    cache_put(CachePutEntry {
        cache_name: &cache_name,
        request_url: url,
        request_method: "get",
        request_headers: Vec::new(),
        status: 200,
        status_text: "OK",
        response_headers: vec![HttpHeaderPair {
            name: "content-type".to_owned(),
            value: "text/plain".to_owned(),
        }],
        response_url: url,
        body_bytes: b"hello",
    })
    .expect("put entry");

    let matched = cache_match_all(&cache_name, Some(url), Some("GET"), &[], &default_options)
        .expect("match entry");
    assert_eq!(matched.len(), 1);
    assert_eq!(matched[0].status, 200);
    assert_eq!(matched[0].body_hex, "68656c6c6f");

    let keys = cache_keys(&cache_name, None, None, &[], &default_options).expect("list cache keys");
    assert_eq!(keys.len(), 1);
    assert_eq!(keys[0].request_url, url);

    assert!(
        cache_delete(&cache_name, url, Some("GET"), &[], &default_options).expect("delete entry")
    );
    assert!(
        cache_match_all(&cache_name, Some(url), Some("GET"), &[], &default_options)
            .expect("match after delete")
            .is_empty()
    );
    assert!(cache_storage_delete(&cache_name).expect("delete cache"));
    assert!(!cache_storage_has(&cache_name));
}

#[test]
fn cache_match_honors_ignore_search_ignore_method_and_ignore_vary() {
    let cache_name = unique_cache_name("options");
    let stored_url = "https://example.test/data?version=1";
    let query_url_other_search = "https://example.test/data?version=2";

    cache_put(CachePutEntry {
        cache_name: &cache_name,
        request_url: stored_url,
        request_method: "GET",
        request_headers: vec![HttpHeaderPair {
            name: "Accept-Encoding".to_owned(),
            value: "gzip".to_owned(),
        }],
        status: 200,
        status_text: "OK",
        response_headers: vec![HttpHeaderPair {
            name: "Vary".to_owned(),
            value: "Accept-Encoding".to_owned(),
        }],
        response_url: stored_url,
        body_bytes: b"ok",
    })
    .expect("put varied entry");

    let strict = CacheMatchOptions::default();
    assert!(
        cache_match_all(
            &cache_name,
            Some(query_url_other_search),
            Some("GET"),
            &[],
            &strict
        )
        .expect("strict search mismatch")
        .is_empty()
    );

    let ignore_search_and_vary = CacheMatchOptions {
        ignore_search: true,
        ignore_vary: true,
        ignore_method: false,
    };
    assert_eq!(
        cache_match_all(
            &cache_name,
            Some(query_url_other_search),
            Some("GET"),
            &[],
            &ignore_search_and_vary,
        )
        .expect("ignore search + vary")
        .len(),
        1
    );

    assert!(
        cache_match_all(
            &cache_name,
            Some(query_url_other_search),
            Some("POST"),
            &[],
            &ignore_search_and_vary,
        )
        .expect("method mismatch")
        .is_empty()
    );

    let ignore_all = CacheMatchOptions {
        ignore_method: true,
        ignore_search: true,
        ignore_vary: true,
    };
    assert_eq!(
        cache_match_all(
            &cache_name,
            Some(query_url_other_search),
            Some("POST"),
            &[],
            &ignore_all,
        )
        .expect("ignore all")
        .len(),
        1
    );

    let _ = cache_storage_delete(&cache_name);
}

#[test]
fn cache_storage_persists_via_rpc() {
    let cache_name = unique_cache_name("rpc_persist");
    let url = "https://example.test/persisted";

    let open = call_cache_json(
        "caches_open",
        &json!({ "cacheName": cache_name }).to_string(),
    );
    assert_eq!(open["ok"]["opened"], true);

    let put_meta = json!({
        "cacheName": cache_name,
        "requestUrl": url,
        "requestMethod": "GET",
        "status": 201,
        "statusText": "Created"
    })
    .to_string();
    let mut put_request = RpcRequest::parse("cache_put", &put_meta, b"cache").expect("parse");
    let put = handle_web_cache_binary_rpc(&mut put_request).expect("binary cache_put");
    assert!(put.is_empty());

    let matched = call_cache_json(
        "cache_match",
        &json!({
            "cacheName": cache_name,
            "requestUrl": url,
            "requestMethod": "GET"
        })
        .to_string(),
    );
    assert_eq!(matched["ok"]["entry"]["status"], 201);
    assert_eq!(matched["ok"]["entry"]["bodyHex"], "6361636865");

    let delete = call_cache_json(
        "caches_delete",
        &json!({ "cacheName": cache_name }).to_string(),
    );
    assert_eq!(delete["ok"]["deleted"], true);
}

#[test]
fn cache_storage_rejects_malformed_rpc_payloads() {
    for operation in ["caches_open", "cache_match", "cache_delete"] {
        let response = call_cache_json(operation, "{bad json");
        assert_eq!(response["err"]["name"], "SyntaxError");
    }
    assert!(RpcRequest::parse("cache_put", "{bad json", b"").is_err());
}
