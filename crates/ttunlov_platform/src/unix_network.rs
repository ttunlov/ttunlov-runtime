//! Unix `getifaddrs` network interface enumeration for `ttunlov:platform/operating-system`.

use std::collections::HashMap;
use std::ffi::CStr;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::ptr;

use ttunlov_interop::InteropError;

use crate::operating_system::NetworkInterfaceAddress;

struct IfAddrsGuard {
    head: *mut libc::ifaddrs,
}

impl Drop for IfAddrsGuard {
    fn drop(&mut self) {
        if !self.head.is_null() {
            // SAFETY: `self.head` was returned by `libc::getifaddrs` and has not been freed.
            unsafe {
                libc::freeifaddrs(self.head);
            }
        }
    }
}

/// Enumerates all IPv4 and IPv6 addresses assigned to host network interfaces via `getifaddrs`.
///
/// # Errors
///
/// Returns an `OperatingSystemError` if `getifaddrs` fails.
pub fn enumerate_network_interfaces() -> Result<Vec<NetworkInterfaceAddress>, InteropError> {
    let mut head: *mut libc::ifaddrs = ptr::null_mut();
    // SAFETY: `head` is a valid out-pointer for `getifaddrs`.
    let status = unsafe { libc::getifaddrs(&raw mut head) };
    if status != 0 {
        return Err(InteropError::new(
            "OperatingSystemError",
            format!(
                "Failed to enumerate network interfaces: {}",
                std::io::Error::last_os_error()
            ),
        ));
    }
    let guard = IfAddrsGuard { head };

    let mut mac_addresses: HashMap<String, String> = HashMap::new();
    let mut cursor = guard.head;
    while !cursor.is_null() {
        // SAFETY: `cursor` traverses the valid linked list returned by `getifaddrs`.
        let entry = unsafe { &*cursor };
        if let Some((name, mac)) = extract_mac_address(entry) {
            mac_addresses.insert(name, mac);
        }
        cursor = entry.ifa_next;
    }

    let mut addresses = Vec::new();
    let mut cursor = guard.head;
    while !cursor.is_null() {
        // SAFETY: `cursor` traverses the valid linked list returned by `getifaddrs`.
        let entry = unsafe { &*cursor };
        if let Some(record) = extract_ip_address(entry, &mac_addresses) {
            addresses.push(record);
        }
        cursor = entry.ifa_next;
    }

    Ok(addresses)
}

#[cfg(target_os = "linux")]
fn extract_mac_address(entry: &libc::ifaddrs) -> Option<(String, String)> {
    if entry.ifa_name.is_null() || entry.ifa_addr.is_null() {
        return None;
    }
    // SAFETY: `ifa_addr` is non-null and points to a `sockaddr` header.
    let family = i32::from(unsafe { (*entry.ifa_addr).sa_family });
    if family != libc::AF_PACKET {
        return None;
    }
    // SAFETY: `sa_family == AF_PACKET` guarantees `ifa_addr` points to a `sockaddr_ll`.
    let link_address = unsafe { &*entry.ifa_addr.cast::<libc::sockaddr_ll>() };
    let length = usize::from(link_address.sll_halen).min(link_address.sll_addr.len());
    if length == 0 {
        return None;
    }
    // SAFETY: `ifa_name` is a valid NUL-terminated C string from `getifaddrs`.
    let name = unsafe { CStr::from_ptr(entry.ifa_name) }
        .to_string_lossy()
        .into_owned();
    Some((name, format_mac_bytes(&link_address.sll_addr[..length])))
}

#[cfg(not(target_os = "linux"))]
fn extract_mac_address(_entry: &libc::ifaddrs) -> Option<(String, String)> {
    None
}

fn extract_ip_address(
    entry: &libc::ifaddrs,
    mac_addresses: &HashMap<String, String>,
) -> Option<NetworkInterfaceAddress> {
    if entry.ifa_name.is_null() || entry.ifa_addr.is_null() {
        return None;
    }
    // SAFETY: `ifa_name` is a valid NUL-terminated C string from `getifaddrs`.
    let name = unsafe { CStr::from_ptr(entry.ifa_name) }
        .to_string_lossy()
        .into_owned();
    let is_internal = (entry.ifa_flags & u32::try_from(libc::IFF_LOOPBACK).unwrap_or(0)) != 0;
    let mac_address = mac_addresses
        .get(&name)
        .cloned()
        .unwrap_or_else(|| "00:00:00:00:00:00".to_owned());

    // SAFETY: `ifa_addr` is non-null and points to a `sockaddr` header.
    let family = i32::from(unsafe { (*entry.ifa_addr).sa_family });
    if family == libc::AF_INET {
        // SAFETY: `sa_family == AF_INET` guarantees `ifa_addr` points to a `sockaddr_in`.
        let socket_address = unsafe { &*entry.ifa_addr.cast::<libc::sockaddr_in>() };
        let address = Ipv4Addr::from(u32::from_be(socket_address.sin_addr.s_addr));
        let netmask = if entry.ifa_netmask.is_null() {
            Ipv4Addr::UNSPECIFIED
        } else {
            // SAFETY: `ifa_netmask` for an `AF_INET` entry is a `sockaddr_in`.
            let mask_address = unsafe { &*entry.ifa_netmask.cast::<libc::sockaddr_in>() };
            Ipv4Addr::from(u32::from_be(mask_address.sin_addr.s_addr))
        };
        let cidr = ipv4_prefix_length(netmask).map(|prefix| format!("{address}/{prefix}"));
        return Some(NetworkInterfaceAddress {
            name,
            family: "IPv4",
            address: address.to_string(),
            netmask: netmask.to_string(),
            cidr,
            mac_address,
            is_internal,
            scope_id: None,
        });
    }

    if family == libc::AF_INET6 {
        // SAFETY: `sa_family == AF_INET6` guarantees `ifa_addr` points to a `sockaddr_in6`.
        let socket_address = unsafe { &*entry.ifa_addr.cast::<libc::sockaddr_in6>() };
        let address = Ipv6Addr::from(socket_address.sin6_addr.s6_addr);
        let netmask = if entry.ifa_netmask.is_null() {
            Ipv6Addr::UNSPECIFIED
        } else {
            // SAFETY: `ifa_netmask` for an `AF_INET6` entry is a `sockaddr_in6`.
            let mask_address = unsafe { &*entry.ifa_netmask.cast::<libc::sockaddr_in6>() };
            Ipv6Addr::from(mask_address.sin6_addr.s6_addr)
        };
        let cidr = ipv6_prefix_length(netmask).map(|prefix| format!("{address}/{prefix}"));
        return Some(NetworkInterfaceAddress {
            name,
            family: "IPv6",
            address: address.to_string(),
            netmask: netmask.to_string(),
            cidr,
            mac_address,
            is_internal,
            scope_id: Some(socket_address.sin6_scope_id),
        });
    }

    None
}

/// Formats raw link-layer address bytes as lowercase colon-separated hexadecimal octets.
#[must_use]
pub fn format_mac_bytes(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|octet| format!("{octet:02x}"))
        .collect::<Vec<String>>()
        .join(":")
}

/// Computes the CIDR prefix length of a contiguous IPv4 netmask, or `None` if non-contiguous.
#[must_use]
pub fn ipv4_prefix_length(netmask: Ipv4Addr) -> Option<u32> {
    let bits = u32::from(netmask);
    let leading_ones = bits.leading_ones();
    if bits.count_ones() == leading_ones {
        Some(leading_ones)
    } else {
        None
    }
}

/// Computes the CIDR prefix length of a contiguous IPv6 netmask, or `None` if non-contiguous.
#[must_use]
pub fn ipv6_prefix_length(netmask: Ipv6Addr) -> Option<u32> {
    let bits = u128::from(netmask);
    let leading_ones = bits.leading_ones();
    if bits.count_ones() == leading_ones {
        Some(leading_ones)
    } else {
        None
    }
}
