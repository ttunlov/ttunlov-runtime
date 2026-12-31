//! Thread-safe numeric handle table backed by an atomic monotonic counter and
//! poison-safe `Mutex<HashMap<u64, Entry>>`.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::lock_unpoisoned;

/// Assigns unique non-zero `u64` identifiers starting at `1` to opaque runtime entries.
pub struct HandleTable<Entry> {
    next_identifier: AtomicU64,
    entries: Mutex<HashMap<u64, Entry>>,
}

impl<Entry> Default for HandleTable<Entry> {
    fn default() -> Self {
        Self::new()
    }
}

impl<Entry> HandleTable<Entry> {
    /// Creates an empty [`HandleTable`] whose first inserted handle has ID `1`.
    #[must_use]
    pub fn new() -> Self {
        Self {
            next_identifier: AtomicU64::new(1),
            entries: Mutex::new(HashMap::new()),
        }
    }

    /// Inserts `entry`, returning its newly allocated non-zero handle identifier.
    pub fn insert(&self, entry: Entry) -> u64 {
        let identifier = self.next_identifier.fetch_add(1, Ordering::Relaxed);
        lock_unpoisoned(&self.entries).insert(identifier, entry);
        identifier
    }

    /// Clones the entry associated with `identifier`, if present.
    #[must_use]
    pub fn get_cloned(&self, identifier: u64) -> Option<Entry>
    where
        Entry: Clone,
    {
        lock_unpoisoned(&self.entries).get(&identifier).cloned()
    }

    /// Runs `operation` with a shared reference to the entry for `identifier`, if present.
    pub fn with_entry<Output>(
        &self,
        identifier: u64,
        operation: impl FnOnce(&Entry) -> Output,
    ) -> Option<Output> {
        let guard = lock_unpoisoned(&self.entries);
        guard.get(&identifier).map(operation)
    }

    /// Runs `operation` with an exclusive reference to the entry for `identifier`, if present.
    pub fn with_entry_mut<Output>(
        &self,
        identifier: u64,
        operation: impl FnOnce(&mut Entry) -> Output,
    ) -> Option<Output> {
        let mut guard = lock_unpoisoned(&self.entries);
        guard.get_mut(&identifier).map(operation)
    }

    /// Removes and returns the entry associated with `identifier`, if present.
    pub fn remove(&self, identifier: u64) -> Option<Entry> {
        lock_unpoisoned(&self.entries).remove(&identifier)
    }

    /// Removes all entries from the table.
    pub fn clear(&self) {
        lock_unpoisoned(&self.entries).clear();
    }

    /// Removes and returns all live entries currently stored in the table.
    pub fn drain_values(&self) -> Vec<Entry> {
        lock_unpoisoned(&self.entries)
            .drain()
            .map(|(_, entry)| entry)
            .collect()
    }

    /// Returns the number of live entries in the table.
    #[must_use]
    pub fn len(&self) -> usize {
        lock_unpoisoned(&self.entries).len()
    }

    /// Returns `true` when the table contains no live entries.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        lock_unpoisoned(&self.entries).is_empty()
    }
}

#[cfg(test)]
#[path = "handle_table_tests.rs"]
mod tests;
