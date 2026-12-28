//! Thread-safe `std`-only queue for serialized JSON events delivered from background workers
//! to a JS host thread via [`JsWakeNotifier`].

use std::collections::VecDeque;
use std::sync::Mutex;

use crate::{JsWakeNotifier, lock_unpoisoned};

/// Bounded-overhead FIFO queue storing pre-serialized JSON event payloads destined for JS.
///
/// Designed for `static` declaration without `OnceLock`:
///
/// ```
/// use ttunlov_host_runtime::JsEventQueue;
///
/// static EVENT_QUEUE: JsEventQueue = JsEventQueue::new("__dispatch_events");
/// ```
pub struct JsEventQueue {
    wake_callback_name: &'static str,
    queue: Mutex<VecDeque<String>>,
}

impl JsEventQueue {
    /// Creates an empty queue that notifies `wake_callback_name` when events are pushed.
    #[must_use]
    pub const fn new(wake_callback_name: &'static str) -> Self {
        Self {
            wake_callback_name,
            queue: Mutex::new(VecDeque::new()),
        }
    }

    /// Enqueues `event_json` and, if `wake_notifier` is present, wakes the owning JS thread
    /// after releasing the queue lock.
    pub fn push_serialized(
        &self,
        wake_notifier: Option<&JsWakeNotifier>,
        event_json: String,
        argument: u64,
    ) {
        {
            let mut queue_guard = lock_unpoisoned(&self.queue);
            queue_guard.push_back(event_json);
        }
        if let Some(notifier) = wake_notifier {
            notifier(self.wake_callback_name, argument);
        }
    }

    /// Drains all queued serialized JSON events in FIFO order and returns them as a JSON array.
    ///
    /// Returns `"[]"` when the queue is empty.
    #[must_use]
    pub fn drain_json_array(&self) -> String {
        let mut queue_guard = lock_unpoisoned(&self.queue);
        if queue_guard.is_empty() {
            return String::from("[]");
        }
        let estimated_capacity: usize = queue_guard
            .iter()
            .map(|entry| entry.len().saturating_add(1))
            .sum::<usize>()
            .saturating_add(2);
        let mut json_array = String::with_capacity(estimated_capacity);
        json_array.push('[');
        for (entry_index, entry) in queue_guard.drain(..).enumerate() {
            if entry_index > 0 {
                json_array.push(',');
            }
            json_array.push_str(&entry);
        }
        json_array.push(']');
        json_array
    }
}

#[cfg(test)]
#[path = "event_queue_tests.rs"]
mod tests;
