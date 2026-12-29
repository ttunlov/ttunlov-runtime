//! Native operating system identity, version, hostname, uptime, network interface, and user
//! metadata RPCs for `ttunlov:platform/operating-system`.

use std::env;
use std::fs;

use serde::Serialize;
use serde_json::json;
use ttunlov_interop::{InteropError, RpcRequest, RpcResult};

/// Assigned IP address entry on a host network interface.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct NetworkInterfaceAddress {
    /// Interface name (for example `"lo"`, `"eth0"`, `"en0"`).
    pub name: String,
    /// IP address family (`"IPv4"` or `"IPv6"`).
    pub family: &'static str,
    /// Formatted IP address string.
    pub address: String,
    /// Formatted subnet mask string.
    pub netmask: String,
    /// CIDR notation (`"<address>/<prefix>"`), or `null` if the netmask is non-contiguous.
    #[serde(rename = "CIDR")]
    pub cidr: Option<String>,
    /// Lowercase colon-separated MAC address (`"00:00:00:00:00:00"` when unavailable).
    #[serde(rename = "MACAddress")]
    pub mac_address: String,
    /// Whether this address belongs to a loopback interface.
    #[serde(rename = "isInternal")]
    pub is_internal: bool,
    /// Optional IPv6 scope identifier.
    #[serde(rename = "scopeID", skip_serializing_if = "Option::is_none")]
    pub scope_id: Option<u32>,
}

/// Identity metadata for the current operating system user.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct UserInfo {
    /// Current login username.
    pub username: String,
    /// Home directory path, or `null` when unavailable.
    #[serde(rename = "homeDirectory")]
    pub home_directory: Option<String>,
    /// Login shell path on Unix, or `null` on Windows and when unavailable.
    pub shell: Option<String>,
    /// Numeric user ID on Unix, or `null` on Windows.
    #[serde(rename = "UID")]
    pub uid: Option<u32>,
    /// Numeric primary group ID on Unix, or `null` on Windows.
    #[serde(rename = "GID")]
    pub gid: Option<u32>,
}

/// Returns the normalized operating system identifier (`"linux"`, `"macos"`, `"windows"`,
/// `"android"`, or `"ios"`).
#[must_use]
pub const fn operating_system() -> &'static str {
    env::consts::OS
}

/// Returns the normalized CPU architecture identifier (`"x86-64"`, `"x86"`, `"arm64"`, or `"arm32"`).
#[must_use]
pub fn architecture() -> &'static str {
    match env::consts::ARCH {
        "x86_64" => "x86-64",
        "x86" => "x86",
        "aarch64" => "arm64",
        "arm" => "arm32",
        other => other,
    }
}

/// Returns the compile-time LLVM / Rust target triple for this binary.
#[must_use]
pub const fn target_triple() -> &'static str {
    env!("TTUNLOV_TARGET_TRIPLE")
}

/// Returns the kernel release string (for example `"6.12.5-200.fc41.x86_64"` on Linux).
///
/// # Errors
///
/// Returns an `OperatingSystemError` if the host OS release query fails.
pub fn kernel_release() -> Result<String, InteropError> {
    #[cfg(target_os = "linux")]
    {
        let uname = rustix::system::uname();
        Ok(uname.release().to_string_lossy().into_owned())
    }
    #[cfg(not(target_os = "linux"))]
    {
        Ok(env::consts::OS.to_owned())
    }
}

/// Parses a human-readable operating system version from `/etc/os-release` content.
#[must_use]
pub fn parse_os_release_version(contents: &str) -> Option<String> {
    let mut pretty_name: Option<String> = None;
    let mut name: Option<String> = None;
    let mut version: Option<String> = None;

    for raw_line in contents.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, raw_value)) = line.split_once('=') else {
            continue;
        };
        let unquoted = raw_value
            .trim()
            .trim_matches('"')
            .trim_matches('\'')
            .to_owned();
        if unquoted.is_empty() {
            continue;
        }
        match key.trim() {
            "PRETTY_NAME" => pretty_name = Some(unquoted),
            "NAME" => name = Some(unquoted),
            "VERSION" => version = Some(unquoted),
            _ => {}
        }
    }

    if let Some(pretty) = pretty_name {
        return Some(pretty);
    }
    match (name, version) {
        (Some(os_name), Some(os_version)) => Some(format!("{os_name} {os_version}")),
        (Some(os_name), None) => Some(os_name),
        _ => None,
    }
}

/// Returns a human-readable operating system product version string.
///
/// # Errors
///
/// Returns an `OperatingSystemError` if the fallback kernel release query fails.
pub fn operating_system_version() -> Result<String, InteropError> {
    #[cfg(target_os = "linux")]
    {
        if let Ok(contents) = fs::read_to_string("/etc/os-release")
            && let Some(parsed) = parse_os_release_version(&contents)
        {
            return Ok(parsed);
        }
        let uname = rustix::system::uname();
        Ok(format!(
            "{} {}",
            uname.sysname().to_string_lossy(),
            uname.release().to_string_lossy()
        ))
    }
    #[cfg(not(target_os = "linux"))]
    {
        kernel_release()
    }
}

/// Returns the host machine's network hostname.
///
/// # Errors
///
/// Returns an `OperatingSystemError` if the hostname cannot be determined.
pub fn hostname() -> Result<String, InteropError> {
    #[cfg(target_os = "linux")]
    {
        let uname = rustix::system::uname();
        Ok(uname.nodename().to_string_lossy().into_owned())
    }
    #[cfg(not(target_os = "linux"))]
    {
        env::var("HOSTNAME")
            .or_else(|_| env::var("COMPUTERNAME"))
            .map_err(|_| {
                InteropError::new(
                    "OperatingSystemError",
                    "Unable to determine host machine hostname",
                )
            })
    }
}

/// Returns whole seconds elapsed since the host operating system booted.
///
/// # Errors
///
/// Returns an `OperatingSystemError` if system uptime cannot be queried.
pub fn uptime_seconds() -> Result<u64, InteropError> {
    #[cfg(target_os = "linux")]
    {
        let info = rustix::system::sysinfo();
        if let Ok(seconds) = u64::try_from(info.uptime) {
            return Ok(seconds);
        }
        Err(InteropError::new(
            "OperatingSystemError",
            "Host reported negative system uptime",
        ))
    }
    #[cfg(not(target_os = "linux"))]
    {
        Ok(0)
    }
}

/// Enumerates all assigned IPv4 and IPv6 addresses across host network interfaces.
///
/// # Errors
///
/// Returns an `OperatingSystemError` if interface enumeration fails.
pub fn network_interfaces() -> Result<Vec<NetworkInterfaceAddress>, InteropError> {
    #[cfg(unix)]
    {
        crate::unix_network::enumerate_network_interfaces()
    }
    #[cfg(not(unix))]
    {
        Ok(Vec::new())
    }
}

/// Parses a matching `/etc/passwd` line for `target_uid` into `(username, home_directory, shell)`.
#[must_use]
pub fn parse_passwd_entry_for_uid(
    contents: &str,
    target_uid: u32,
) -> Option<(String, Option<String>, Option<String>)> {
    for line in contents.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut fields = trimmed.split(':');
        let username = fields.next()?;
        let _password = fields.next()?;
        let uid_field = fields.next()?;
        let _gid_field = fields.next()?;
        let _gecos = fields.next()?;
        let home_field = fields.next()?;
        let shell_field = fields.next()?;

        if uid_field.parse::<u32>().ok() == Some(target_uid) {
            let home_directory = (!home_field.is_empty()).then(|| home_field.to_owned());
            let shell = (!shell_field.is_empty()).then(|| shell_field.to_owned());
            return Some((username.to_owned(), home_directory, shell));
        }
    }
    None
}

/// Returns identity metadata for the current operating system user.
#[must_use]
pub fn user_info() -> UserInfo {
    #[cfg(target_os = "linux")]
    {
        let uid = rustix::process::getuid().as_raw();
        let gid = rustix::process::getgid().as_raw();
        if let Ok(contents) = fs::read_to_string("/etc/passwd")
            && let Some((username, home_directory, shell)) =
                parse_passwd_entry_for_uid(&contents, uid)
        {
            return UserInfo {
                username,
                home_directory: home_directory.or_else(|| env::var("HOME").ok()),
                shell: shell.or_else(|| env::var("SHELL").ok()),
                uid: Some(uid),
                gid: Some(gid),
            };
        }
        UserInfo {
            username: env::var("USER")
                .or_else(|_| env::var("LOGNAME"))
                .unwrap_or_default(),
            home_directory: env::var("HOME").ok(),
            shell: env::var("SHELL").ok(),
            uid: Some(uid),
            gid: Some(gid),
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        UserInfo {
            username: env::var("USER")
                .or_else(|_| env::var("USERNAME"))
                .unwrap_or_default(),
            home_directory: env::var("HOME").or_else(|_| env::var("USERPROFILE")).ok(),
            shell: env::var("SHELL").ok(),
            uid: None,
            gid: None,
        }
    }
}

/// Dispatches a `ttunlov:platform/operating-system` RPC request.
///
/// # Errors
///
/// Returns an [`InteropError`] if the operation is unknown or an OS query fails.
pub fn dispatch_platform_operating_system_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "static_info" => Ok(json!({
            "operatingSystem": operating_system(),
            "architecture": architecture(),
            "targetTriple": target_triple(),
            "kernelRelease": kernel_release()?,
            "version": operating_system_version()?,
        })),
        "hostname" => Ok(json!({ "hostname": hostname()? })),
        "uptime_seconds" => Ok(json!({ "uptimeSeconds": uptime_seconds()? })),
        "network_interfaces" => Ok(json!({ "interfaces": network_interfaces()? })),
        "user_info" => Ok(json!({ "user": user_info() })),
        unknown => Err(InteropError::type_error(format!(
            "Unknown platform_operating_system operation '{unknown}'"
        ))),
    }
}

ttunlov_interop::define_host_channel! {
    register_fn = ttunlov_register_platform_operating_system,
    binding_name = c"platform_operating_system_call",
    handler = dispatch_platform_operating_system_rpc,
}
