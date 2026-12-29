//! Pure-Rust Stage-6 target packaging for `ttunlov:toolchain/packaging`.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::json;

use crate::{coded_error_envelope as error_envelope, parse_payload, unknown_operation};

const FAT_MAGIC_BIG_ENDIAN: u32 = 0xCAFE_BABE;
const CPU_TYPE_X86_64: u32 = 0x0100_0007;
const CPU_SUBTYPE_X86_64_ALL: u32 = 3;
const CPU_TYPE_ARM64: u32 = 0x0100_000C;
const CPU_SUBTYPE_ARM64_ALL: u32 = 0;
const MACHO_PAGE_ALIGNMENT_LOG2: u32 = 14;
const MACHO_PAGE_ALIGNMENT_BYTES: usize = 1 << MACHO_PAGE_ALIGNMENT_LOG2;

const WINDOWS_SUBSYSTEM_GUI: u16 = 2;
const WINDOWS_SUBSYSTEM_CONSOLE: u16 = 3;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LinuxPackagePayload {
    executable_path: String,
    output_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WindowsPackagePayload {
    executable_path: String,
    output_path: String,
    subsystem: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MachOSlicePayload {
    architecture: String,
    executable_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MacOSPackagePayload {
    format: String,
    slices: Vec<MachOSlicePayload>,
    output_path: String,
    bundle_identifier: Option<String>,
    display_name: Option<String>,
    version: Option<String>,
    icon_path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct IOSPackagePayload {
    format: String,
    executable_path: String,
    output_path: String,
    bundle_identifier: String,
    display_name: String,
    version: Option<String>,
    minimum_os_version: Option<String>,
}

fn ok_result(output_path: &Path, platform: &str, size_bytes: u64) -> String {
    json!({
        "ok": {
            "outputPath": output_path.display().to_string(),
            "platform": platform,
            "sizeBytes": size_bytes,
        }
    })
    .to_string()
}

fn ensure_parent_directory(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent).map_err(|error| {
            format!(
                "Failed to create parent directory '{}': {error}",
                parent.display()
            )
        })?;
    }
    Ok(())
}

fn copy_file_if_distinct(source: &Path, destination: &Path) -> Result<u64, String> {
    if !source.is_file() {
        return Err(format!(
            "Executable '{}' does not exist or is not a file",
            source.display()
        ));
    }
    ensure_parent_directory(destination)?;
    let same_path =
        fs::canonicalize(source).ok() == fs::canonicalize(destination).ok() && destination.exists();
    if !same_path {
        fs::copy(source, destination).map_err(|error| {
            format!(
                "Failed to copy '{}' to '{}': {error}",
                source.display(),
                destination.display()
            )
        })?;
    }
    let metadata = fs::metadata(destination)
        .map_err(|error| format!("Failed to stat '{}': {error}", destination.display()))?;
    Ok(metadata.len())
}

#[cfg(unix)]
fn mark_executable(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;

    let mut permissions = fs::metadata(path)
        .map_err(|error| {
            format!(
                "Failed to read permissions for '{}': {error}",
                path.display()
            )
        })?
        .permissions();
    permissions.set_mode(0o755);
    fs::set_permissions(path, permissions).map_err(|error| {
        format!(
            "Failed to set executable permissions on '{}': {error}",
            path.display()
        )
    })
}

#[cfg(not(unix))]
fn mark_executable(_path: &Path) -> Result<(), String> {
    Ok(())
}

fn escape_xml(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for character in value.chars() {
        match character {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&apos;"),
            other => escaped.push(other),
        }
    }
    escaped
}

fn normalize_apple_bundle_id(raw: &str) -> String {
    raw.replace('_', "-")
}

fn render_apple_info_plist(
    bundle_identifier: &str,
    display_name: &str,
    version: &str,
    extra_entries: &str,
) -> String {
    let normalized_id = normalize_apple_bundle_id(bundle_identifier);
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
<plist version=\"1.0\">\n\
<dict>\n\
  <key>CFBundleIdentifier</key>\n\
  <string>{}</string>\n\
  <key>CFBundleName</key>\n\
  <string>{}</string>\n\
  <key>CFBundleDisplayName</key>\n\
  <string>{}</string>\n\
  <key>CFBundleExecutable</key>\n\
  <string>{}</string>\n\
  <key>CFBundleVersion</key>\n\
  <string>{}</string>\n\
  <key>CFBundleShortVersionString</key>\n\
  <string>{}</string>\n\
{extra_entries}</dict>\n\
</plist>\n",
        escape_xml(&normalized_id),
        escape_xml(display_name),
        escape_xml(display_name),
        escape_xml(display_name),
        escape_xml(version),
        escape_xml(version),
    )
}

fn align_up(value: usize, alignment: usize) -> usize {
    let remainder = value % alignment;
    if remainder == 0 {
        value
    } else {
        value + (alignment - remainder)
    }
}

fn stitch_fat_macho(slices: &[(u32, u32, Vec<u8>)]) -> Result<Vec<u8>, String> {
    let slice_count = u32::try_from(slices.len())
        .map_err(|_| "Too many Mach-O slices for fat header".to_owned())?;
    let header_size = 8 + slices.len() * 20;
    let mut next_offset = align_up(header_size, MACHO_PAGE_ALIGNMENT_BYTES);

    let mut arch_offsets = Vec::with_capacity(slices.len());
    for (_, _, bytes) in slices {
        arch_offsets.push(next_offset);
        next_offset = align_up(next_offset + bytes.len(), MACHO_PAGE_ALIGNMENT_BYTES);
    }

    let mut output = vec![0u8; next_offset];
    output[0..4].copy_from_slice(&FAT_MAGIC_BIG_ENDIAN.to_be_bytes());
    output[4..8].copy_from_slice(&slice_count.to_be_bytes());

    for (index, (cpu_type, cpu_subtype, bytes)) in slices.iter().enumerate() {
        let entry_offset = 8 + index * 20;
        let file_offset = u32::try_from(arch_offsets[index])
            .map_err(|_| "Mach-O slice offset exceeds 32-bit fat header limit".to_owned())?;
        let file_size = u32::try_from(bytes.len())
            .map_err(|_| "Mach-O slice size exceeds 32-bit fat header limit".to_owned())?;
        output[entry_offset..entry_offset + 4].copy_from_slice(&cpu_type.to_be_bytes());
        output[entry_offset + 4..entry_offset + 8].copy_from_slice(&cpu_subtype.to_be_bytes());
        output[entry_offset + 8..entry_offset + 12].copy_from_slice(&file_offset.to_be_bytes());
        output[entry_offset + 12..entry_offset + 16].copy_from_slice(&file_size.to_be_bytes());
        output[entry_offset + 16..entry_offset + 20]
            .copy_from_slice(&MACHO_PAGE_ALIGNMENT_LOG2.to_be_bytes());
        let start = arch_offsets[index];
        output[start..start + bytes.len()].copy_from_slice(bytes);
    }

    Ok(output)
}

fn patch_pe_subsystem(bytes: &mut [u8], subsystem_code: u16) -> Result<(), String> {
    if bytes.len() < 0x40 || &bytes[0..2] != b"MZ" {
        return Err("Invalid PE executable: missing MZ DOS header".to_owned());
    }
    let pe_offset =
        u32::from_le_bytes([bytes[0x3C], bytes[0x3D], bytes[0x3E], bytes[0x3F]]) as usize;
    if pe_offset + 24 > bytes.len() || &bytes[pe_offset..pe_offset + 4] != b"PE\0\0" {
        return Err("Invalid PE executable: missing PE signature".to_owned());
    }
    let optional_header_offset = pe_offset + 24;
    if optional_header_offset + 70 > bytes.len() {
        return Err("Invalid PE executable: optional header is truncated".to_owned());
    }
    let magic = u16::from_le_bytes([
        bytes[optional_header_offset],
        bytes[optional_header_offset + 1],
    ]);
    if magic != 0x010B && magic != 0x020B {
        return Err(format!(
            "Unsupported PE optional header magic 0x{magic:04x}"
        ));
    }
    let subsystem_offset = optional_header_offset + 68;
    bytes[subsystem_offset..subsystem_offset + 2].copy_from_slice(&subsystem_code.to_le_bytes());
    Ok(())
}

fn handle_package_linux(payload: &LinuxPackagePayload) -> String {
    let source = PathBuf::from(&payload.executable_path);
    let destination = PathBuf::from(&payload.output_path);
    let size_bytes = match copy_file_if_distinct(&source, &destination) {
        Ok(size) => size,
        Err(message) => return error_envelope("PackagingError", "IOError", message),
    };
    if let Err(message) = mark_executable(&destination) {
        return error_envelope("PackagingError", "IOError", message);
    }
    ok_result(&destination, "linux", size_bytes)
}

fn handle_package_windows(payload: &WindowsPackagePayload) -> String {
    let source = PathBuf::from(&payload.executable_path);
    let destination = PathBuf::from(&payload.output_path);
    let mut bytes = match fs::read(&source) {
        Ok(data) => data,
        Err(error) => {
            return error_envelope(
                "PackagingError",
                "IOError",
                format!(
                    "Failed to read Windows executable '{}': {error}",
                    source.display()
                ),
            );
        }
    };
    if let Some(subsystem) = payload.subsystem.as_deref() {
        let code = match subsystem {
            "console" => WINDOWS_SUBSYSTEM_CONSOLE,
            "windows" => WINDOWS_SUBSYSTEM_GUI,
            other => {
                return error_envelope(
                    "TypeError",
                    "InvalidOption",
                    format!("Unsupported Windows subsystem '{other}'"),
                );
            }
        };
        if let Err(message) = patch_pe_subsystem(&mut bytes, code) {
            return error_envelope("PackagingError", "InvalidBinary", message);
        }
    }
    if let Err(message) = ensure_parent_directory(&destination) {
        return error_envelope("PackagingError", "IOError", message);
    }
    if let Err(error) = fs::write(&destination, &bytes) {
        return error_envelope(
            "PackagingError",
            "IOError",
            format!(
                "Failed to write Windows executable '{}': {error}",
                destination.display()
            ),
        );
    }
    ok_result(&destination, "windows", bytes.len() as u64)
}

#[allow(clippy::too_many_lines)]
fn handle_package_macos(payload: &MacOSPackagePayload) -> String {
    if payload.slices.is_empty() || payload.slices.len() > 2 {
        return error_envelope(
            "TypeError",
            "InvalidOption",
            "macOS packaging requires 1 or 2 Mach-O architecture slices",
        );
    }

    let mut loaded_slices: Vec<(u32, u32, Vec<u8>)> = Vec::with_capacity(payload.slices.len());
    for slice_spec in &payload.slices {
        let (cpu_type, cpu_subtype) = match slice_spec.architecture.as_str() {
            "arm64" => (CPU_TYPE_ARM64, CPU_SUBTYPE_ARM64_ALL),
            "x86-64" => (CPU_TYPE_X86_64, CPU_SUBTYPE_X86_64_ALL),
            other => {
                return error_envelope(
                    "TypeError",
                    "InvalidOption",
                    format!("Unsupported macOS architecture '{other}'"),
                );
            }
        };
        let bytes = match fs::read(&slice_spec.executable_path) {
            Ok(data) => data,
            Err(error) => {
                return error_envelope(
                    "PackagingError",
                    "IOError",
                    format!(
                        "Failed to read Mach-O slice '{}': {error}",
                        slice_spec.executable_path
                    ),
                );
            }
        };
        loaded_slices.push((cpu_type, cpu_subtype, bytes));
    }

    let final_binary = if loaded_slices.len() == 1 {
        loaded_slices.remove(0).2
    } else {
        match stitch_fat_macho(&loaded_slices) {
            Ok(stitched) => stitched,
            Err(message) => return error_envelope("PackagingError", "InvalidBinary", message),
        }
    };

    let output_path = PathBuf::from(&payload.output_path);
    match payload.format.as_str() {
        "binary" => {
            if let Err(message) = ensure_parent_directory(&output_path) {
                return error_envelope("PackagingError", "IOError", message);
            }
            if let Err(error) = fs::write(&output_path, &final_binary) {
                return error_envelope(
                    "PackagingError",
                    "IOError",
                    format!(
                        "Failed to write macOS binary '{}': {error}",
                        output_path.display()
                    ),
                );
            }
            if let Err(message) = mark_executable(&output_path) {
                return error_envelope("PackagingError", "IOError", message);
            }
            ok_result(&output_path, "macos", final_binary.len() as u64)
        }
        "app-bundle" => {
            let Some(bundle_id) = payload.bundle_identifier.as_deref() else {
                return error_envelope(
                    "TypeError",
                    "InvalidOption",
                    "bundleIdentifier is required for macOS app-bundle format",
                );
            };
            let Some(display_name) = payload.display_name.as_deref() else {
                return error_envelope(
                    "TypeError",
                    "InvalidOption",
                    "displayName is required for macOS app-bundle format",
                );
            };
            let version = payload.version.as_deref().unwrap_or("1.0.0");
            let contents_dir = output_path.join("Contents");
            let macos_dir = contents_dir.join("MacOS");
            let resources_dir = contents_dir.join("Resources");
            if let Err(error) =
                fs::create_dir_all(&macos_dir).and_then(|()| fs::create_dir_all(&resources_dir))
            {
                return error_envelope(
                    "PackagingError",
                    "IOError",
                    format!("Failed to create macOS bundle directories: {error}"),
                );
            }
            let executable_file = macos_dir.join(display_name);
            if let Err(error) = fs::write(&executable_file, &final_binary) {
                return error_envelope(
                    "PackagingError",
                    "IOError",
                    format!("Failed to write macOS bundle executable: {error}"),
                );
            }
            if let Err(message) = mark_executable(&executable_file) {
                return error_envelope("PackagingError", "IOError", message);
            }
            let mut total_size = final_binary.len() as u64;
            let mut icon_plist_entry = String::new();
            if let Some(icon_path) = payload.icon_path.as_deref() {
                let icon_source = Path::new(icon_path);
                let icon_name = icon_source
                    .file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or("AppIcon.icns");
                let icon_dest = resources_dir.join(icon_name);
                match copy_file_if_distinct(icon_source, &icon_dest) {
                    Ok(copied_bytes) => {
                        total_size += copied_bytes;
                        icon_plist_entry = format!(
                            "  <key>CFBundleIconFile</key>\n  <string>{}</string>\n",
                            escape_xml(icon_name)
                        );
                    }
                    Err(message) => return error_envelope("PackagingError", "IOError", message),
                }
            }
            let extra_entries = format!(
                "  <key>CFBundlePackageType</key>\n\
  <string>APPL</string>\n\
  <key>NSHighResolutionCapable</key>\n\
  <true/>\n\
{icon_plist_entry}"
            );
            let plist = render_apple_info_plist(bundle_id, display_name, version, &extra_entries);
            let plist_path = contents_dir.join("Info.plist");
            if let Err(error) = fs::write(&plist_path, plist.as_bytes()) {
                return error_envelope(
                    "PackagingError",
                    "IOError",
                    format!("Failed to write Info.plist: {error}"),
                );
            }
            total_size += plist.len() as u64;
            ok_result(&output_path, "macos", total_size)
        }
        other => error_envelope(
            "TypeError",
            "InvalidOption",
            format!("Unsupported macOS package format '{other}'"),
        ),
    }
}

fn handle_package_ios(payload: &IOSPackagePayload) -> String {
    let source = PathBuf::from(&payload.executable_path);
    let output_path = PathBuf::from(&payload.output_path);
    match payload.format.as_str() {
        "app-bundle" => {
            if let Err(error) = fs::create_dir_all(&output_path) {
                return error_envelope(
                    "PackagingError",
                    "IOError",
                    format!("Failed to create iOS app bundle directory: {error}"),
                );
            }
            let executable_dest = output_path.join(&payload.display_name);
            let mut total_size = match copy_file_if_distinct(&source, &executable_dest) {
                Ok(size) => size,
                Err(message) => return error_envelope("PackagingError", "IOError", message),
            };
            if let Err(message) = mark_executable(&executable_dest) {
                return error_envelope("PackagingError", "IOError", message);
            }
            let version = payload.version.as_deref().unwrap_or("1.0.0");
            let min_os = payload.minimum_os_version.as_deref().unwrap_or("15.0");
            let extra_entries = format!(
                "  <key>MinimumOSVersion</key>\n\
  <string>{}</string>\n\
  <key>LSRequiresIPhoneOS</key>\n\
  <true/>\n",
                escape_xml(min_os),
            );
            let plist = render_apple_info_plist(
                &payload.bundle_identifier,
                &payload.display_name,
                version,
                &extra_entries,
            );
            let plist_path = output_path.join("Info.plist");
            if let Err(error) = fs::write(&plist_path, plist.as_bytes()) {
                return error_envelope(
                    "PackagingError",
                    "IOError",
                    format!("Failed to write iOS Info.plist: {error}"),
                );
            }
            total_size += plist.len() as u64;
            ok_result(&output_path, "ios", total_size)
        }
        "ipa" => error_envelope(
            "PackagingError",
            "NotImplemented",
            "iOS .ipa archive compression is not yet implemented",
        ),
        other => error_envelope(
            "TypeError",
            "InvalidOption",
            format!("Unsupported iOS package format '{other}'"),
        ),
    }
}

pub(crate) fn dispatch_packaging_rpc(operation: &str, payload_json: &str) -> String {
    match operation {
        "package_linux" => {
            parse_payload(payload_json).map_or_else(|e| e, |payload| handle_package_linux(&payload))
        }
        "package_windows" => parse_payload(payload_json)
            .map_or_else(|e| e, |payload| handle_package_windows(&payload)),
        "package_macos" => {
            parse_payload(payload_json).map_or_else(|e| e, |payload| handle_package_macos(&payload))
        }
        "package_ios" => {
            parse_payload(payload_json).map_or_else(|e| e, |payload| handle_package_ios(&payload))
        }
        "package_android" => error_envelope(
            "PackagingError",
            "NotImplemented",
            "Android APK/AAB binary manifest patching is not yet implemented",
        ),
        other => unknown_operation("toolchain_packaging", other),
    }
}
