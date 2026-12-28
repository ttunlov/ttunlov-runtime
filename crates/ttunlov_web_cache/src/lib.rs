//! Persistent disk-backed `CacheStorage` and `Cache` implementation for `globalThis.caches`.
//!
//! Stores named caches inside `<cache_dir>/<effective_project_identifier()>/.ttunlov-http-cache/cache.redb`
//! using a cached embedded `redb` database so manifests and response bodies commit atomically
//! across restarts without reopening the database file on every RPC call.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use redb::{Database, ReadableDatabase, ReadableTable, TableDefinition, TableError};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ttunlov_host_runtime::hex::encode_hexadecimal;
use ttunlov_host_runtime::{lock_unpoisoned, resolve_application_directory};
use ttunlov_interop::{BinaryRpcResult, InteropError, RpcRequest, RpcResult, define_host_channel};

fn open_redb_database(directory: &Path, file_name: &str) -> io::Result<Database> {
    fs::create_dir_all(directory)?;
    let database_path = directory.join(file_name);
    Database::create(&database_path).map_err(io::Error::other)
}

#[cfg(test)]
mod tests;

const HTTP_CACHE_DIRECTORY_NAME: &str = ".ttunlov-http-cache";
const CACHE_DATABASE_FILE_NAME: &str = "cache.redb";
const CACHE_MANIFESTS_TABLE: TableDefinition<&str, &str> = TableDefinition::new("manifests");
const CACHE_BODIES_TABLE: TableDefinition<&str, &[u8]> = TableDefinition::new("bodies");

static CACHE_DATABASE: OnceLock<Mutex<Option<Database>>> = OnceLock::new();
static NEXT_ENTRY_SEQUENCE: AtomicU64 = AtomicU64::new(1);

fn cached_database_slot() -> &'static Mutex<Option<Database>> {
    CACHE_DATABASE.get_or_init(|| Mutex::new(None))
}

/// Case-preserving HTTP header name/value pair serialized across the JS/Rust boundary.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct HttpHeaderPair {
    /// Header field name.
    pub name: String,
    /// Header field value.
    pub value: String,
}

/// On-disk metadata manifest for a single named `Cache`.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
struct CacheManifest {
    name: String,
    entries: Vec<StoredCacheEntry>,
}

/// Single persisted `Request`/`Response` pair inside a [`CacheManifest`].
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredCacheEntry {
    /// Entry key identifier used to name its body record.
    pub entry_id: String,
    /// Request URL string.
    pub request_url: String,
    /// Uppercase HTTP request method.
    pub request_method: String,
    /// Stored request headers (for `Vary` evaluation).
    pub request_headers: Vec<HttpHeaderPair>,
    /// HTTP status code of the stored response.
    pub status: u16,
    /// HTTP status reason phrase.
    pub status_text: String,
    /// Response headers.
    pub response_headers: Vec<HttpHeaderPair>,
    /// Response URL.
    pub response_url: String,
}

/// Returned entry including body bytes encoded as lowercase hexadecimal.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchedCacheEntry {
    /// Request URL string.
    pub request_url: String,
    /// Uppercase HTTP request method.
    pub request_method: String,
    /// Stored request headers.
    pub request_headers: Vec<HttpHeaderPair>,
    /// HTTP status code.
    pub status: u16,
    /// HTTP status reason phrase.
    pub status_text: String,
    /// Response headers.
    pub response_headers: Vec<HttpHeaderPair>,
    /// Response URL.
    pub response_url: String,
    /// Lowercase hexadecimal representation of the raw response body bytes.
    pub body_hex: String,
}

/// Query options mirroring `CacheQueryOptions`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheMatchOptions {
    /// When `true`, matches regardless of HTTP request method.
    #[serde(default)]
    pub ignore_method: bool,
    /// When `true`, ignores the URL query string during matching.
    #[serde(default)]
    pub ignore_search: bool,
    /// When `true`, ignores `Vary` headers during matching.
    #[serde(default)]
    pub ignore_vary: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CacheNameRequest {
    cache_name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachePutRequest {
    cache_name: String,
    request_url: String,
    request_method: String,
    #[serde(default)]
    request_headers: Vec<HttpHeaderPair>,
    status: u16,
    #[serde(default)]
    status_text: String,
    #[serde(default)]
    response_headers: Vec<HttpHeaderPair>,
    #[serde(default)]
    response_url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CacheQueryRequest {
    cache_name: String,
    request_url: Option<String>,
    request_method: Option<String>,
    #[serde(default)]
    request_headers: Vec<HttpHeaderPair>,
    #[serde(default)]
    options: CacheMatchOptions,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CacheDeleteRequest {
    cache_name: String,
    request_url: String,
    request_method: Option<String>,
    #[serde(default)]
    request_headers: Vec<HttpHeaderPair>,
    #[serde(default)]
    options: CacheMatchOptions,
}

define_host_channel!(
    register_fn = ttunlov_register_web_cache,
    binding_name = c"web_cache_call",
    handler = handle_web_cache_rpc,
    binary_binding_name = c"web_cache_binary_call",
    binary_handler = handle_web_cache_binary_rpc,
);

fn cache_io_result<T>(result: io::Result<T>, encode: impl FnOnce(T) -> Value) -> RpcResult {
    result
        .map(encode)
        .map_err(|error| InteropError::type_error(error.to_string()))
}

pub(crate) fn handle_web_cache_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "caches_open" => {
            let parsed: CacheNameRequest = request.into_deserialize()?;
            cache_io_result(
                cache_storage_open(&parsed.cache_name),
                |()| json!({ "opened": true }),
            )
        }
        "caches_has" => {
            let parsed: CacheNameRequest = request.into_deserialize()?;
            Ok(json!({ "has": cache_storage_has(&parsed.cache_name) }))
        }
        "caches_keys" => cache_io_result(cache_storage_keys(), |names| json!({ "keys": names })),
        "caches_delete" => {
            let parsed: CacheNameRequest = request.into_deserialize()?;
            cache_io_result(
                cache_storage_delete(&parsed.cache_name),
                |deleted| json!({ "deleted": deleted }),
            )
        }
        "cache_match" | "cache_match_all" => {
            let is_single_match = request.operation == "cache_match";
            let parsed: CacheQueryRequest = request.into_deserialize()?;
            cache_io_result(
                cache_match_all(
                    &parsed.cache_name,
                    parsed.request_url.as_deref(),
                    parsed.request_method.as_deref(),
                    &parsed.request_headers,
                    &parsed.options,
                ),
                |mut entries| {
                    if is_single_match {
                        let first = if entries.is_empty() {
                            None
                        } else {
                            Some(entries.remove(0))
                        };
                        json!({ "entry": first })
                    } else {
                        json!({ "entries": entries })
                    }
                },
            )
        }
        "cache_delete" => {
            let parsed: CacheDeleteRequest = request.into_deserialize()?;
            cache_io_result(
                cache_delete(
                    &parsed.cache_name,
                    &parsed.request_url,
                    parsed.request_method.as_deref(),
                    &parsed.request_headers,
                    &parsed.options,
                ),
                |deleted| json!({ "deleted": deleted }),
            )
        }
        "cache_keys" => {
            let parsed: CacheQueryRequest = request.into_deserialize()?;
            cache_io_result(
                cache_keys(
                    &parsed.cache_name,
                    parsed.request_url.as_deref(),
                    parsed.request_method.as_deref(),
                    &parsed.request_headers,
                    &parsed.options,
                ),
                |entries| json!({ "entries": entries }),
            )
        }
        other => Err(InteropError::new(
            "Error",
            format!("Unknown web_cache_call operation '{other}'"),
        )),
    }
}

pub(crate) fn handle_web_cache_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    match request.operation {
        "cache_put" => {
            let input_bytes = request.bytes;
            let parsed: CachePutRequest = request.into_deserialize()?;
            cache_put(CachePutEntry {
                cache_name: &parsed.cache_name,
                request_url: &parsed.request_url,
                request_method: &parsed.request_method,
                request_headers: parsed.request_headers,
                status: parsed.status,
                status_text: &parsed.status_text,
                response_headers: parsed.response_headers,
                response_url: &parsed.response_url,
                body_bytes: input_bytes,
            })
            .map_err(|error| InteropError::type_error(error.to_string()))?;
            Ok(Vec::new())
        }
        other => Err(InteropError::new(
            "Error",
            format!("Unknown web_cache_binary_call operation '{other}'"),
        )),
    }
}

/// Resolves the persistent HTTP cache root directory using platform cache conventions
/// (`<cache_dir>/<project_id>/.ttunlov-http-cache/`).
///
/// # Errors
///
/// Returns an [`io::Error`] if the platform cache directory cannot be determined.
pub fn resolve_http_cache_root() -> io::Result<PathBuf> {
    let base_cache_directory = resolve_application_directory("cache")
        .map_err(|error| io::Error::new(io::ErrorKind::NotFound, error))?;
    Ok(base_cache_directory.join(HTTP_CACHE_DIRECTORY_NAME))
}

fn cache_database_path() -> io::Result<PathBuf> {
    Ok(resolve_http_cache_root()?.join(CACHE_DATABASE_FILE_NAME))
}

fn with_existing_database<T>(
    operation: impl FnOnce(&Database) -> io::Result<T>,
) -> io::Result<Option<T>> {
    let mut slot = lock_unpoisoned(cached_database_slot());
    if slot.is_none() {
        let database_path = cache_database_path()?;
        if !database_path.is_file() {
            return Ok(None);
        }
        let database = Database::open(&database_path).map_err(io::Error::other)?;
        *slot = Some(database);
    }
    let Some(database) = slot.as_ref() else {
        return Ok(None);
    };
    operation(database).map(Some)
}

fn with_or_create_database<T>(operation: impl FnOnce(&Database) -> io::Result<T>) -> io::Result<T> {
    let mut slot = lock_unpoisoned(cached_database_slot());
    if slot.is_none() {
        let root = resolve_http_cache_root()?;
        let database = open_redb_database(&root, CACHE_DATABASE_FILE_NAME)?;
        *slot = Some(database);
    }
    let database = slot
        .as_ref()
        .ok_or_else(|| io::Error::other("Cache database slot unexpectedly empty"))?;
    operation(database)
}

fn read_manifest_from_db(
    database: &Database,
    cache_name: &str,
) -> io::Result<Option<CacheManifest>> {
    let read_transaction = database.begin_read().map_err(io::Error::other)?;
    let table = match read_transaction.open_table(CACHE_MANIFESTS_TABLE) {
        Ok(table) => table,
        Err(TableError::TableDoesNotExist(_)) => return Ok(None),
        Err(error) => return Err(io::Error::other(error)),
    };
    let Some(raw_manifest) = table.get(cache_name).map_err(io::Error::other)? else {
        return Ok(None);
    };
    let manifest =
        serde_json::from_str::<CacheManifest>(raw_manifest.value()).map_err(io::Error::other)?;
    Ok(Some(manifest))
}

/// Opens or creates a named cache entry in `cache.redb` and persists its manifest.
///
/// # Errors
///
/// Returns an [`io::Error`] if the cache database or manifest cannot be created.
pub fn cache_storage_open(cache_name: &str) -> io::Result<()> {
    with_or_create_database(|database| {
        let write_transaction = database.begin_write().map_err(io::Error::other)?;
        {
            let mut manifests = write_transaction
                .open_table(CACHE_MANIFESTS_TABLE)
                .map_err(io::Error::other)?;
            if manifests
                .get(cache_name)
                .map_err(io::Error::other)?
                .is_none()
            {
                let manifest = CacheManifest {
                    name: cache_name.to_owned(),
                    entries: Vec::new(),
                };
                let serialized = serde_json::to_string(&manifest).map_err(io::Error::other)?;
                manifests
                    .insert(cache_name, serialized.as_str())
                    .map_err(io::Error::other)?;
            }
        }
        write_transaction.commit().map_err(io::Error::other)?;
        Ok(())
    })
}

/// Returns `true` if a persistent cache with `cache_name` exists.
#[must_use]
pub fn cache_storage_has(cache_name: &str) -> bool {
    with_existing_database(|database| read_manifest_from_db(database, cache_name))
        .ok()
        .flatten()
        .flatten()
        .is_some()
}

/// Lists all persisted cache names.
///
/// # Errors
///
/// Returns an [`io::Error`] if the cache database cannot be read.
pub fn cache_storage_keys() -> io::Result<Vec<String>> {
    let result = with_existing_database(|database| {
        let read_transaction = database.begin_read().map_err(io::Error::other)?;
        let table = match read_transaction.open_table(CACHE_MANIFESTS_TABLE) {
            Ok(table) => table,
            Err(TableError::TableDoesNotExist(_)) => return Ok(Vec::new()),
            Err(error) => return Err(io::Error::other(error)),
        };
        let mut names = Vec::new();
        for pair in table.iter().map_err(io::Error::other)? {
            let (_key, raw_manifest) = pair.map_err(io::Error::other)?;
            if let Ok(manifest) = serde_json::from_str::<CacheManifest>(raw_manifest.value()) {
                names.push(manifest.name);
            }
        }
        names.sort();
        Ok(names)
    })?;
    Ok(result.unwrap_or_default())
}

/// Deletes a named persistent cache and all of its stored response bodies.
///
/// # Errors
///
/// Returns an [`io::Error`] if updating the cache database fails.
pub fn cache_storage_delete(cache_name: &str) -> io::Result<bool> {
    let result = with_existing_database(|database| {
        let Some(manifest) = read_manifest_from_db(database, cache_name)? else {
            return Ok(false);
        };
        let write_transaction = database.begin_write().map_err(io::Error::other)?;
        {
            let mut manifests = write_transaction
                .open_table(CACHE_MANIFESTS_TABLE)
                .map_err(io::Error::other)?;
            manifests.remove(cache_name).map_err(io::Error::other)?;
        }
        if !manifest.entries.is_empty() {
            let mut bodies = write_transaction
                .open_table(CACHE_BODIES_TABLE)
                .map_err(io::Error::other)?;
            for entry in manifest.entries {
                bodies
                    .remove(entry.entry_id.as_str())
                    .map_err(io::Error::other)?;
            }
        }
        write_transaction.commit().map_err(io::Error::other)?;
        Ok(true)
    })?;
    Ok(result.unwrap_or(false))
}

/// Input payload for [`cache_put`].
pub struct CachePutEntry<'a> {
    pub cache_name: &'a str,
    pub request_url: &'a str,
    pub request_method: &'a str,
    pub request_headers: Vec<HttpHeaderPair>,
    pub status: u16,
    pub status_text: &'a str,
    pub response_headers: Vec<HttpHeaderPair>,
    pub response_url: &'a str,
    pub body_bytes: &'a [u8],
}

/// Writes or replaces a `Request`/`Response` entry inside `entry.cache_name`.
///
/// # Errors
///
/// Returns an [`io::Error`] if body writing or manifest update fails.
pub fn cache_put(entry: CachePutEntry<'_>) -> io::Result<()> {
    let CachePutEntry {
        cache_name,
        request_url,
        request_method,
        request_headers,
        status,
        status_text,
        response_headers,
        response_url,
        body_bytes,
    } = entry;
    let entry_id = format!(
        "{}-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos()),
        NEXT_ENTRY_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    );
    with_or_create_database(|database| {
        let write_transaction = database.begin_write().map_err(io::Error::other)?;
        {
            let mut manifests = write_transaction
                .open_table(CACHE_MANIFESTS_TABLE)
                .map_err(io::Error::other)?;
            let mut bodies = write_transaction
                .open_table(CACHE_BODIES_TABLE)
                .map_err(io::Error::other)?;

            let mut manifest = match manifests.get(cache_name).map_err(io::Error::other)? {
                Some(raw_manifest) => serde_json::from_str::<CacheManifest>(raw_manifest.value())
                    .unwrap_or_else(|_| CacheManifest {
                        name: cache_name.to_owned(),
                        entries: Vec::new(),
                    }),
                None => CacheManifest {
                    name: cache_name.to_owned(),
                    entries: Vec::new(),
                },
            };

            let normalized_method = request_method.to_ascii_uppercase();
            let old_entry_ids: Vec<String> = manifest
                .entries
                .iter()
                .filter(|entry| {
                    entry.request_url == request_url && entry.request_method == normalized_method
                })
                .map(|entry| entry.entry_id.clone())
                .collect();
            manifest.entries.retain(|entry| {
                !(entry.request_url == request_url && entry.request_method == normalized_method)
            });

            for old_id in old_entry_ids {
                bodies.remove(old_id.as_str()).map_err(io::Error::other)?;
            }

            bodies
                .insert(entry_id.as_str(), body_bytes)
                .map_err(io::Error::other)?;
            manifest.entries.push(StoredCacheEntry {
                entry_id,
                request_url: request_url.to_owned(),
                request_method: normalized_method,
                request_headers,
                status,
                status_text: status_text.to_owned(),
                response_headers,
                response_url: response_url.to_owned(),
            });

            let serialized = serde_json::to_string(&manifest).map_err(io::Error::other)?;
            manifests
                .insert(cache_name, serialized.as_str())
                .map_err(io::Error::other)?;
        }
        write_transaction.commit().map_err(io::Error::other)?;
        Ok(())
    })
}

/// Returns all entries matching `request_url` / `request_method` / `request_headers` in `cache_name`.
///
/// # Errors
///
/// Returns an [`io::Error`] if the cache database cannot be read.
pub fn cache_match_all(
    cache_name: &str,
    request_url: Option<&str>,
    request_method: Option<&str>,
    request_headers: &[HttpHeaderPair],
    options: &CacheMatchOptions,
) -> io::Result<Vec<MatchedCacheEntry>> {
    let result = with_existing_database(|database| {
        let read_transaction = database.begin_read().map_err(io::Error::other)?;
        let manifests = match read_transaction.open_table(CACHE_MANIFESTS_TABLE) {
            Ok(table) => table,
            Err(TableError::TableDoesNotExist(_)) => return Ok(Vec::new()),
            Err(error) => return Err(io::Error::other(error)),
        };
        let Some(raw_manifest) = manifests.get(cache_name).map_err(io::Error::other)? else {
            return Ok(Vec::new());
        };
        let manifest = serde_json::from_str::<CacheManifest>(raw_manifest.value())
            .map_err(io::Error::other)?;
        let bodies = match read_transaction.open_table(CACHE_BODIES_TABLE) {
            Ok(table) => Some(table),
            Err(TableError::TableDoesNotExist(_)) => None,
            Err(error) => return Err(io::Error::other(error)),
        };

        let mut matches = Vec::new();
        for entry in &manifest.entries {
            if let Some(target_url) = request_url
                && !entry_matches(entry, target_url, request_method, request_headers, options)
            {
                continue;
            }
            let body_hex = match &bodies {
                Some(table) => table
                    .get(entry.entry_id.as_str())
                    .map_err(io::Error::other)?
                    .map_or_else(String::new, |guard| encode_hexadecimal(guard.value())),
                None => String::new(),
            };
            matches.push(MatchedCacheEntry {
                request_url: entry.request_url.clone(),
                request_method: entry.request_method.clone(),
                request_headers: entry.request_headers.clone(),
                status: entry.status,
                status_text: entry.status_text.clone(),
                response_headers: entry.response_headers.clone(),
                response_url: entry.response_url.clone(),
                body_hex,
            });
        }
        Ok(matches)
    })?;
    Ok(result.unwrap_or_default())
}

/// Deletes matching entries from `cache_name`, returning `true` if any were removed.
///
/// # Errors
///
/// Returns an [`io::Error`] if manifest persistence fails.
pub fn cache_delete(
    cache_name: &str,
    request_url: &str,
    request_method: Option<&str>,
    request_headers: &[HttpHeaderPair],
    options: &CacheMatchOptions,
) -> io::Result<bool> {
    let result = with_existing_database(|database| {
        let Some(mut manifest) = read_manifest_from_db(database, cache_name)? else {
            return Ok(false);
        };
        let mut removed_ids = Vec::new();
        manifest.entries.retain(|entry| {
            if entry_matches(entry, request_url, request_method, request_headers, options) {
                removed_ids.push(entry.entry_id.clone());
                false
            } else {
                true
            }
        });
        if removed_ids.is_empty() {
            return Ok(false);
        }

        let write_transaction = database.begin_write().map_err(io::Error::other)?;
        {
            let mut bodies = write_transaction
                .open_table(CACHE_BODIES_TABLE)
                .map_err(io::Error::other)?;
            for removed_id in removed_ids {
                bodies
                    .remove(removed_id.as_str())
                    .map_err(io::Error::other)?;
            }
            let mut manifests = write_transaction
                .open_table(CACHE_MANIFESTS_TABLE)
                .map_err(io::Error::other)?;
            let serialized = serde_json::to_string(&manifest).map_err(io::Error::other)?;
            manifests
                .insert(cache_name, serialized.as_str())
                .map_err(io::Error::other)?;
        }
        write_transaction.commit().map_err(io::Error::other)?;
        Ok(true)
    })?;
    Ok(result.unwrap_or(false))
}

/// Lists matching stored request metadata entries from `cache_name`.
///
/// # Errors
///
/// Returns an [`io::Error`] if the cache database cannot be read.
pub fn cache_keys(
    cache_name: &str,
    request_url: Option<&str>,
    request_method: Option<&str>,
    request_headers: &[HttpHeaderPair],
    options: &CacheMatchOptions,
) -> io::Result<Vec<StoredCacheEntry>> {
    let result = with_existing_database(|database| {
        let Some(manifest) = read_manifest_from_db(database, cache_name)? else {
            return Ok(Vec::new());
        };
        let entries = manifest
            .entries
            .into_iter()
            .filter(|entry| match request_url {
                Some(target_url) => {
                    entry_matches(entry, target_url, request_method, request_headers, options)
                }
                None => true,
            })
            .collect();
        Ok(entries)
    })?;
    Ok(result.unwrap_or_default())
}

fn strip_query(url: &str) -> &str {
    match url.split_once('?') {
        Some((before_query, _)) => before_query,
        None => url,
    }
}

fn entry_matches(
    entry: &StoredCacheEntry,
    target_url: &str,
    target_method: Option<&str>,
    target_headers: &[HttpHeaderPair],
    options: &CacheMatchOptions,
) -> bool {
    if !options.ignore_method
        && let Some(method) = target_method
        && !entry.request_method.eq_ignore_ascii_case(method)
    {
        return false;
    }

    let url_matches = if options.ignore_search {
        strip_query(&entry.request_url) == strip_query(target_url)
    } else {
        entry.request_url == target_url
    };
    if !url_matches {
        return false;
    }

    if !options.ignore_vary {
        for header in &entry.response_headers {
            if !header.name.eq_ignore_ascii_case("vary") {
                continue;
            }
            for vary_field in header.value.split(',') {
                let field_name = vary_field.trim();
                if field_name.is_empty() {
                    continue;
                }
                if field_name == "*" {
                    return false;
                }
                let stored_value = find_header_value(&entry.request_headers, field_name);
                let query_value = find_header_value(target_headers, field_name);
                if stored_value != query_value {
                    return false;
                }
            }
        }
    }
    true
}

fn find_header_value<'a>(headers: &'a [HttpHeaderPair], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|pair| pair.name.eq_ignore_ascii_case(name))
        .map(|pair| pair.value.as_str())
}
