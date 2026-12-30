//! Persistent key-value storage backing `ttunlov:io/keyvalues` and `localStorage`.
//!
//! `localStorage` persists entries inside `<data>/.ttunlov-webstorage/storage.redb` using an
//! embedded `redb` database for ACID durability across process restarts (`sessionStorage` lives
//! in a per-runtime JavaScript `Map` in `stdlib/web/storage.ts`).

use std::collections::{BTreeMap, VecDeque};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use redb::{
    CompactionMode, Database, ReadableDatabase, ReadableTable, TableDefinition, TableError,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ttunlov_host_runtime::{
    JsWakeNotifier, current_js_wake_notifier, lock_unpoisoned, resolve_application_directory,
};
use ttunlov_interop::{InteropError, RpcRequest, RpcResult, define_host_channel};

const STORAGE_DIRECTORY_NAME: &str = ".ttunlov-webstorage";
const STORAGE_DATABASE_FILE_NAME: &str = "storage.redb";
const STORAGE_TABLE: TableDefinition<&str, &str> = TableDefinition::new("entries");

pub(crate) fn open_redb_database(directory: &Path, file_name: &str) -> io::Result<Database> {
    fs::create_dir_all(directory)?;
    let database_path = directory.join(file_name);
    Database::create(&database_path).map_err(io::Error::other)
}

fn quota_error(message: impl Into<String>) -> InteropError {
    InteropError::new("QuotaExceededError", message)
}

/// Ordered string key-value store backed by an embedded `redb` database (with an in-memory
/// fallback if the platform data directory is unavailable).
#[derive(Debug)]
pub struct PersistentStorageStore {
    database: Option<Database>,
    entries: BTreeMap<String, String>,
}

impl PersistentStorageStore {
    /// Opens or creates a persistent `redb`-backed store inside `storage_directory`.
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] if the directory or database cannot be created or read.
    pub fn open_persistent(storage_directory: &Path) -> io::Result<Self> {
        let database = open_redb_database(storage_directory, STORAGE_DATABASE_FILE_NAME)?;
        let entries = load_entries_from_database(&database)?;
        Ok(Self {
            database: Some(database),
            entries,
        })
    }

    /// Returns the stored value for `key`, or `None` if absent.
    #[must_use]
    pub fn get_item(&self, key: &str) -> Option<&str> {
        self.entries.get(key).map(String::as_str)
    }

    /// Sets `key` to `value`, returning the previous value if one existed.
    ///
    /// # Errors
    ///
    /// Returns an [`InteropError`] (`"QuotaExceededError"`) if durable persistence fails.
    pub fn set_item(&mut self, key: String, value: String) -> Result<Option<String>, InteropError> {
        if let Some(database) = &self.database {
            let write_transaction = database.begin_write().map_err(|error| {
                quota_error(format!("Failed to begin storage transaction: {error}"))
            })?;
            {
                let mut table = write_transaction
                    .open_table(STORAGE_TABLE)
                    .map_err(|error| {
                        quota_error(format!("Failed to open storage table: {error}"))
                    })?;
                table
                    .insert(key.as_str(), value.as_str())
                    .map_err(|error| {
                        quota_error(format!("Failed to write storage entry: {error}"))
                    })?;
            }
            write_transaction.commit().map_err(|error| {
                quota_error(format!("Failed to commit storage transaction: {error}"))
            })?;
        }
        Ok(self.entries.insert(key, value))
    }

    /// Removes `key` if present, returning its previous value.
    ///
    /// # Errors
    ///
    /// Returns an [`InteropError`] (`"QuotaExceededError"`) if durable persistence fails.
    pub fn remove_item(&mut self, key: &str) -> Result<Option<String>, InteropError> {
        if !self.entries.contains_key(key) {
            return Ok(None);
        }
        if let Some(database) = &self.database {
            let write_transaction = database.begin_write().map_err(|error| {
                quota_error(format!("Failed to begin storage transaction: {error}"))
            })?;
            {
                let mut table = write_transaction
                    .open_table(STORAGE_TABLE)
                    .map_err(|error| {
                        quota_error(format!("Failed to open storage table: {error}"))
                    })?;
                table.remove(key).map_err(|error| {
                    quota_error(format!("Failed to remove storage entry: {error}"))
                })?;
            }
            write_transaction.commit().map_err(|error| {
                quota_error(format!("Failed to commit storage transaction: {error}"))
            })?;
        }
        Ok(self.entries.remove(key))
    }

    /// Removes all entries from the store.
    ///
    /// # Errors
    ///
    /// Returns an [`InteropError`] (`"QuotaExceededError"`) if durable persistence fails.
    pub fn clear(&mut self) -> Result<(), InteropError> {
        if let Some(database) = &self.database {
            let write_transaction = database.begin_write().map_err(|error| {
                quota_error(format!("Failed to begin storage transaction: {error}"))
            })?;
            if let Err(error) = write_transaction.delete_table(STORAGE_TABLE) {
                return Err(quota_error(format!(
                    "Failed to clear storage table: {error}"
                )));
            }
            write_transaction.commit().map_err(|error| {
                quota_error(format!("Failed to commit storage transaction: {error}"))
            })?;
        }
        self.entries.clear();
        Ok(())
    }

    /// Returns the key at zero-based `index`, or `None` if out of bounds.
    #[must_use]
    pub fn key(&self, index: usize) -> Option<&str> {
        self.entries.keys().nth(index).map(String::as_str)
    }

    /// Returns the number of stored entries.
    #[must_use]
    pub fn length(&self) -> usize {
        self.entries.len()
    }

    /// Returns all stored keys in deterministic sorted order.
    #[must_use]
    pub fn keys(&self) -> Vec<String> {
        self.entries.keys().cloned().collect()
    }

    /// Compacts the underlying `redb` database file when backed by disk.
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] if database compaction fails.
    pub fn compact(&mut self) -> io::Result<()> {
        let Some(database) = &mut self.database else {
            return Ok(());
        };
        database
            .compact(CompactionMode::Balanced)
            .map_err(io::Error::other)?;
        Ok(())
    }
}

fn load_entries_from_database(database: &Database) -> io::Result<BTreeMap<String, String>> {
    let mut entries = BTreeMap::new();
    let read_transaction = database.begin_read().map_err(io::Error::other)?;
    let table = match read_transaction.open_table(STORAGE_TABLE) {
        Ok(table) => table,
        Err(TableError::TableDoesNotExist(_)) => return Ok(entries),
        Err(error) => return Err(io::Error::other(error)),
    };
    for pair in table.iter().map_err(io::Error::other)? {
        let (key, value) = pair.map_err(io::Error::other)?;
        entries.insert(key.value().to_owned(), value.value().to_owned());
    }
    Ok(entries)
}

fn default_local_storage_directory() -> Option<PathBuf> {
    let data_root = resolve_application_directory("data").ok()?;
    Some(data_root.join(STORAGE_DIRECTORY_NAME))
}

fn global_local_storage() -> &'static Mutex<PersistentStorageStore> {
    static LOCAL_STORAGE: OnceLock<Mutex<PersistentStorageStore>> = OnceLock::new();
    LOCAL_STORAGE.get_or_init(|| {
        let store = default_local_storage_directory()
            .and_then(|directory_path| {
                PersistentStorageStore::open_persistent(&directory_path).ok()
            })
            .unwrap_or_else(|| PersistentStorageStore {
                database: None,
                entries: BTreeMap::new(),
            });
        Mutex::new(store)
    })
}

const STORAGE_EVENT_URL: &str = "ttunlov://local";

fn default_storage_event_url() -> String {
    STORAGE_EVENT_URL.to_owned()
}

fn default_storage_area() -> String {
    "local".to_owned()
}

/// Serialized `StorageEvent` payload delivered to sibling runtimes after a `localStorage` mutation.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageEventRecord {
    /// Changed key name, or `None` when `clear()` was called.
    pub key: Option<String>,
    /// Previous value before the mutation, or `None` if absent or cleared.
    pub old_value: Option<String>,
    /// New value after the mutation, or `None` if removed or cleared.
    pub new_value: Option<String>,
    /// Origin URL associated with the storage area.
    #[serde(default = "default_storage_event_url")]
    pub url: String,
    /// Storage area identifier (`"local"`).
    #[serde(default = "default_storage_area")]
    pub storage_area: String,
}

impl StorageEventRecord {
    /// Serializes this event record into its canonical JSON representation.
    #[must_use]
    pub fn to_json(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }

    /// Serializes this event record into a compact JSON string for IPC framing.
    #[must_use]
    pub fn to_json_string(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| "null".to_owned())
    }

    /// Parses a JSON-encoded [`StorageEventRecord`] received over cross-process IPC.
    #[must_use]
    pub fn from_json_str(raw: &str) -> Option<Self> {
        serde_json::from_str(raw).ok()
    }
}

/// Relay hook installed by `ttunlov_concurrency_processes` to forward local `StorageEvent`
/// mutations across `fork()` child process IPC links.
pub type StorageEventRelayHook = Arc<dyn Fn(&StorageEventRecord) + Send + Sync>;

struct StorageEventBus {
    next_subscriber_id: AtomicU64,
    subscribers: Mutex<BTreeMap<u64, VecDeque<StorageEventRecord>>>,
    subscriber_notifiers: Mutex<BTreeMap<u64, JsWakeNotifier>>,
    relay_hook: Mutex<Option<StorageEventRelayHook>>,
}

fn global_storage_event_bus() -> &'static StorageEventBus {
    static BUS: OnceLock<StorageEventBus> = OnceLock::new();
    BUS.get_or_init(|| StorageEventBus {
        next_subscriber_id: AtomicU64::new(1),
        subscribers: Mutex::new(BTreeMap::new()),
        subscriber_notifiers: Mutex::new(BTreeMap::new()),
        relay_hook: Mutex::new(None),
    })
}

/// Registers or clears the cross-process relay hook invoked for local `localStorage` mutations.
pub fn set_storage_event_relay_hook(hook: Option<StorageEventRelayHook>) {
    *lock_unpoisoned(&global_storage_event_bus().relay_hook) = hook;
}

fn emit_local_storage_event(origin_subscriber_id: Option<u64>, event: &StorageEventRecord) {
    fan_out_storage_event(origin_subscriber_id, event);
    let relay = lock_unpoisoned(&global_storage_event_bus().relay_hook).clone();
    if let Some(hook) = relay {
        hook(event);
    }
}

fn fan_out_storage_event(origin_subscriber_id: Option<u64>, event: &StorageEventRecord) {
    let bus = global_storage_event_bus();
    let notified_ids: Vec<u64> = {
        let mut subscribers = lock_unpoisoned(&bus.subscribers);
        let mut ids = Vec::new();
        for (&subscriber_id, queue) in subscribers.iter_mut() {
            if origin_subscriber_id == Some(subscriber_id) {
                continue;
            }
            queue.push_back(event.clone());
            ids.push(subscriber_id);
        }
        ids
    };
    let notifiers: Vec<(u64, JsWakeNotifier)> = {
        let map = lock_unpoisoned(&bus.subscriber_notifiers);
        notified_ids
            .into_iter()
            .filter_map(|id| map.get(&id).map(|notifier| (id, Arc::clone(notifier))))
            .collect()
    };
    for (subscriber_id, notifier) in notifiers {
        notifier("__ttunlov_storage_event_wake", subscriber_id);
    }
}

/// Applies a remote `StorageEvent` from another OS process to the local in-memory cache
/// (without rewriting the WAL or re-invoking the relay hook) and queues it for all local
/// `"storage"` event subscribers.
pub fn deliver_remote_storage_event(event: &StorageEventRecord) {
    {
        let mut store = lock_unpoisoned(global_local_storage());
        match (&event.key, &event.new_value) {
            (Some(key), Some(new_value)) => {
                store.entries.insert(key.clone(), new_value.clone());
            }
            (Some(key), None) => {
                store.entries.remove(key);
            }
            (None, _) => {
                store.entries.clear();
            }
        }
    }
    fan_out_storage_event(None, event);
}

fn subscribe_storage_events() -> u64 {
    let bus = global_storage_event_bus();
    let subscriber_id = bus.next_subscriber_id.fetch_add(1, Ordering::Relaxed);
    lock_unpoisoned(&bus.subscribers).insert(subscriber_id, VecDeque::new());
    if let Some(notifier) = current_js_wake_notifier() {
        lock_unpoisoned(&bus.subscriber_notifiers).insert(subscriber_id, notifier);
    }
    subscriber_id
}

fn poll_storage_events(subscriber_id: u64) -> Vec<Value> {
    let mut subscribers = lock_unpoisoned(&global_storage_event_bus().subscribers);
    let Some(queue) = subscribers.get_mut(&subscriber_id) else {
        return Vec::new();
    };
    queue.drain(..).map(|event| event.to_json()).collect()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubscriberIdPayload {
    subscriber_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StorageRequestPayload {
    subscriber_id: Option<u64>,
    key: Option<String>,
    value: Option<String>,
    index: Option<u64>,
}

fn decode_rpc_payload<T: for<'de> Deserialize<'de>>(payload: &Value) -> Result<T, InteropError> {
    serde_json::from_value(payload.clone())
        .map_err(|error| InteropError::type_error(format!("Invalid JSON: {error}")))
}

fn dispatch_storage_event_operation(
    operation: &str,
    payload: &Value,
) -> Result<Option<Value>, InteropError> {
    match operation {
        "subscribe_events" => Ok(Some(json!({ "subscriberId": subscribe_storage_events() }))),
        "poll_events" => {
            let parsed: SubscriberIdPayload = decode_rpc_payload(payload)?;
            Ok(Some(
                json!({ "events": poll_storage_events(parsed.subscriber_id) }),
            ))
        }
        _ => Ok(None),
    }
}

fn dispatch_io_keyvalues_value(operation: &str, payload: &Value) -> RpcResult {
    if let Some(event_response) = dispatch_storage_event_operation(operation, payload)? {
        return Ok(event_response);
    }

    let parsed: StorageRequestPayload = decode_rpc_payload(payload)?;
    let mut store = lock_unpoisoned(global_local_storage());

    match operation {
        "get_item" => {
            let key = parsed
                .key
                .as_deref()
                .ok_or_else(|| InteropError::type_error("Missing key"))?;
            Ok(json!({ "value": store.get_item(key) }))
        }
        "set_item" => {
            let key = parsed
                .key
                .ok_or_else(|| InteropError::type_error("Missing key"))?;
            let value = parsed
                .value
                .ok_or_else(|| InteropError::type_error("Missing value"))?;
            let old_value = store.set_item(key.clone(), value.clone())?;
            drop(store);
            if old_value.as_deref() != Some(value.as_str()) {
                emit_local_storage_event(
                    parsed.subscriber_id,
                    &StorageEventRecord {
                        key: Some(key),
                        old_value: old_value.clone(),
                        new_value: Some(value),
                        url: STORAGE_EVENT_URL.to_owned(),
                        storage_area: "local".to_owned(),
                    },
                );
            }
            Ok(json!({ "oldValue": old_value }))
        }
        "remove_item" => {
            let key = parsed
                .key
                .ok_or_else(|| InteropError::type_error("Missing key"))?;
            let old_value = store.remove_item(&key)?;
            drop(store);
            if old_value.is_some() {
                emit_local_storage_event(
                    parsed.subscriber_id,
                    &StorageEventRecord {
                        key: Some(key),
                        old_value: old_value.clone(),
                        new_value: None,
                        url: STORAGE_EVENT_URL.to_owned(),
                        storage_area: "local".to_owned(),
                    },
                );
            }
            Ok(json!({ "oldValue": old_value }))
        }
        "clear" => {
            let had_entries = store.length() > 0;
            store.clear()?;
            drop(store);
            if had_entries {
                emit_local_storage_event(
                    parsed.subscriber_id,
                    &StorageEventRecord {
                        key: None,
                        old_value: None,
                        new_value: None,
                        url: STORAGE_EVENT_URL.to_owned(),
                        storage_area: "local".to_owned(),
                    },
                );
            }
            Ok(Value::Null)
        }
        "key" => {
            let index = usize::try_from(parsed.index.unwrap_or(u64::MAX)).unwrap_or(usize::MAX);
            Ok(json!({ "key": store.key(index) }))
        }
        "length" => Ok(json!({ "length": store.length() })),
        "keys" => Ok(json!({ "keys": store.keys() })),
        unknown => Err(InteropError::type_error(format!(
            "Unknown io_keyvalues operation '{unknown}'"
        ))),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_io_keyvalues,
    binding_name = c"io_keyvalues_call",
    handler = handle_io_keyvalues_rpc,
);

fn handle_io_keyvalues_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    dispatch_io_keyvalues_value(request.operation, &request.payload)
}

/// Returns the default storage directory path used by `localStorage` when configured.
#[must_use]
pub fn local_storage_directory_path() -> Option<PathBuf> {
    default_local_storage_directory()
}

#[cfg(test)]
mod tests;
