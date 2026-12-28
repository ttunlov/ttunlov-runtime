//! Shared monotonic and wall-clock origin helpers for Web capability crates.

use std::ffi::c_void;
use std::sync::OnceLock;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

/// Process-wide monotonic and Unix-epoch wall-clock origin (`performance.timeOrigin`).
#[derive(Clone, Copy, Debug)]
pub struct ClockOrigin {
    monotonic_origin: Instant,
    wall_origin_microseconds: u64,
}

impl ClockOrigin {
    /// Returns the shared process-wide [`ClockOrigin`], initializing it on first call.
    #[must_use]
    pub fn global() -> &'static Self {
        static ORIGIN: OnceLock<ClockOrigin> = OnceLock::new();
        ORIGIN.get_or_init(|| {
            let monotonic_origin = Instant::now();
            let wall_origin_microseconds = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |duration| {
                    u64::try_from(duration.as_micros()).unwrap_or(u64::MAX)
                });
            Self {
                monotonic_origin,
                wall_origin_microseconds,
            }
        })
    }

    /// Returns monotonic elapsed microseconds since the shared process clock origin.
    #[must_use]
    pub fn monotonic_micros(&self) -> u64 {
        let elapsed_microseconds = self.monotonic_origin.elapsed().as_micros();
        u64::try_from(elapsed_microseconds).unwrap_or(u64::MAX)
    }

    /// Returns the Unix epoch `timeOrigin` in microseconds.
    #[must_use]
    pub const fn time_origin_micros(&self) -> u64 {
        self.wall_origin_microseconds
    }
}

/// Returns monotonic elapsed microseconds since [`ClockOrigin::global`].
#[must_use]
pub fn monotonic_micros() -> u64 {
    ClockOrigin::global().monotonic_micros()
}

/// Returns the Unix epoch `timeOrigin` in microseconds from [`ClockOrigin::global`].
#[must_use]
pub fn time_origin_micros() -> u64 {
    ClockOrigin::global().time_origin_micros()
}

/// C ABI `u64` host callback returning [`monotonic_micros`].
///
/// # Safety
///
/// Follows the [`crate::HostU64Fn`] C ABI signature; ignores all raw pointer arguments.
pub unsafe extern "C" fn host_monotonic_us(
    _callback_context: *mut c_void,
    _arguments: *const u64,
    _argument_count: usize,
) -> u64 {
    monotonic_micros()
}

/// C ABI `u64` host callback returning [`time_origin_micros`].
///
/// # Safety
///
/// Follows the [`crate::HostU64Fn`] C ABI signature; ignores all raw pointer arguments.
pub unsafe extern "C" fn host_time_origin_us(
    _callback_context: *mut c_void,
    _arguments: *const u64,
    _argument_count: usize,
) -> u64 {
    time_origin_micros()
}
