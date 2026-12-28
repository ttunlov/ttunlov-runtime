//! Merged native platform capabilities for `ttunlov:platform/environment`,
//! `ttunlov:platform/operating-system`, and `ttunlov:platform/path`.

pub mod environment;
pub mod operating_system;
pub mod path;

#[cfg(unix)]
mod unix_network;

pub use environment::{global_environment_snapshot, ttunlov_register_platform_environment};
pub use operating_system::ttunlov_register_platform_operating_system;
pub use path::ttunlov_register_platform_path;

#[cfg(test)]
mod tests;
