//! Desktop `stdout` and `stderr` backend for the Web `console` capability crate.
//!
//! Implements `console.log`, `console.info`, `console.warn`,
//! `console.error`, and `console.debug` formatting and stream routing, registered through
//! [`ttunlov_register_web_console`] via `app_config.c`'s `module_initializers` table.
//!
//! # Examples
//!
//! ```
//! use ttunlov_web_console::{ConsoleLevel, ConsoleStream, write_message};
//!
//! # fn main() -> Result<(), Box<dyn std::error::Error>> {
//! assert_eq!(ConsoleLevel::Log.stream(), ConsoleStream::Stdout);
//! assert_eq!(ConsoleLevel::Error.stream(), ConsoleStream::Stderr);
//!
//! let mut output_buffer = Vec::new();
//! write_message(&mut output_buffer, &["Hello,", "world!"])?;
//! assert_eq!(output_buffer, b"Hello, world!\n");
//! # Ok(())
//! # }
//! ```

use std::io::{self, Write};

/// Target desktop output stream for a [`ConsoleLevel`].
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum ConsoleStream {
    /// Standard output (`console.log`, `console.info`, `console.debug`).
    Stdout,
    /// Standard error (`console.warn`, `console.error`).
    Stderr,
}

/// Supported Web Console severity levels.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum ConsoleLevel {
    /// Standard informational output (`console.log`).
    Log,
    /// Informational output (`console.info`).
    Info,
    /// Warning output (`console.warn`).
    Warn,
    /// Error output (`console.error`).
    Error,
    /// Debug diagnostic output (`console.debug`).
    Debug,
}

impl ConsoleLevel {
    /// Returns the destination [`ConsoleStream`] for this severity level.
    #[must_use]
    pub const fn stream(self) -> ConsoleStream {
        match self {
            Self::Log | Self::Info | Self::Debug => ConsoleStream::Stdout,
            Self::Warn | Self::Error => ConsoleStream::Stderr,
        }
    }
}

/// Writes a formatted console line followed by a trailing newline to `writer`.
///
/// # Errors
///
/// Returns any underlying I/O error produced while writing to `writer`.
pub fn write_message<Writer: Write>(mut writer: Writer, arguments: &[&str]) -> io::Result<()> {
    for (argument_index, argument) in arguments.iter().enumerate() {
        if argument_index > 0 {
            writer.write_all(b" ")?;
        }
        writer.write_all(argument.as_bytes())?;
    }
    writer.write_all(b"\n")
}

/// Emits a console message to desktop `stdout` or `stderr` according to `level`.
///
/// # Errors
///
/// Returns any I/O error encountered while writing to the target standard stream.
pub fn emit(level: ConsoleLevel, arguments: &[&str]) -> io::Result<()> {
    match level.stream() {
        ConsoleStream::Stdout => write_message(io::stdout().lock(), arguments),
        ConsoleStream::Stderr => write_message(io::stderr().lock(), arguments),
    }
}

/// Host handler backing `console.log(...)`.
pub fn log(arguments: &[&str]) {
    let _ = emit(ConsoleLevel::Log, arguments);
}

/// Host handler backing `console.info(...)`.
pub fn info(arguments: &[&str]) {
    let _ = emit(ConsoleLevel::Info, arguments);
}

/// Host handler backing `console.warn(...)`.
pub fn warn(arguments: &[&str]) {
    let _ = emit(ConsoleLevel::Warn, arguments);
}

/// Host handler backing `console.error(...)`.
pub fn error(arguments: &[&str]) {
    let _ = emit(ConsoleLevel::Error, arguments);
}

/// Host handler backing `console.debug(...)`.
pub fn debug(arguments: &[&str]) {
    let _ = emit(ConsoleLevel::Debug, arguments);
}

ttunlov_interop::define_direct_module!(
    register_fn = ttunlov_register_web_console,
    string_fns = [
        (c"web_console_log", host_console_log, log),
        (c"web_console_info", host_console_info, info),
        (c"web_console_warn", host_console_warn, warn),
        (c"web_console_error", host_console_error, error),
        (c"web_console_debug", host_console_debug, debug),
    ],
);

#[cfg(test)]
mod tests;
