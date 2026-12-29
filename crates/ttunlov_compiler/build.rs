//! Build script that copies vendored Svelte 5 runtime sources into `OUT_DIR`,
//! applies sorted `patches/svelte/*.patch` files inside `OUT_DIR` without ever
//! mutating `vendor/svelte/`, and generates a static lookup table of all
//! runtime `.js` files.

use std::env;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

fn main() {
    let manifest_directory =
        PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR must be set"));
    let repository_root = manifest_directory
        .parent()
        .and_then(Path::parent)
        .expect("ttunlov_compiler must live under crates/ttunlov_compiler");

    let vendor_svelte_source_directory = repository_root
        .join("vendor")
        .join("svelte")
        .join("packages")
        .join("svelte")
        .join("src");
    assert!(
        vendor_svelte_source_directory.is_dir(),
        "vendored Svelte source directory not found at {}",
        vendor_svelte_source_directory.display()
    );

    let patches_directory = repository_root.join("patches").join("svelte");
    let output_directory = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR must be set"));
    let staged_root = output_directory.join("svelte-src");
    let staged_source_directory = staged_root.join("src");

    if staged_root.exists() {
        fs::remove_dir_all(&staged_root).expect("remove stale staged svelte-src directory");
    }
    fs::create_dir_all(&staged_source_directory).expect("create staged svelte-src/src directory");

    let mut final_relative_paths = Vec::new();
    copy_runtime_js_tree(
        &vendor_svelte_source_directory,
        &vendor_svelte_source_directory,
        &staged_source_directory,
        &mut final_relative_paths,
    );

    if apply_svelte_patches(&patches_directory, &staged_root, &output_directory) {
        final_relative_paths.clear();
        collect_js_files(
            &staged_source_directory,
            &staged_source_directory,
            &mut final_relative_paths,
        );
    }
    final_relative_paths.sort();

    let generated_file = output_directory.join("vendored_svelte_files.rs");
    let generated_source = generate_lookup_table(&staged_source_directory, &final_relative_paths);
    fs::write(&generated_file, generated_source).expect("write vendored_svelte_files.rs");

    generate_mime_guess_table(repository_root, &output_directory);
    generate_html_entities_table(repository_root, &output_directory);
    generate_deunicode_table(&output_directory);
    generate_build_metadata_table(repository_root, &output_directory);
}

fn generate_build_metadata_table(repository_root: &Path, output_directory: &Path) {
    let target_triple = env::var("TARGET").expect("TARGET must be set");
    println!("cargo:rustc-env=TTUNLOV_HOST_TARGET_TRIPLE={target_triple}");
    let manifest_path = repository_root.join("cli").join("ttunlov.toml");
    println!("cargo:rerun-if-changed={}", manifest_path.display());
    println!("cargo:rerun-if-env-changed=TTUNLOV_VERSION");
    println!("cargo:rerun-if-env-changed=TTUNLOV_BUILD_DATE");
    println!("cargo:rerun-if-env-changed=SOURCE_DATE_EPOCH");

    let version = env::var("TTUNLOV_VERSION")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| {
            let manifest_source =
                fs::read_to_string(&manifest_path).expect("read cli/ttunlov.toml for version");
            extract_project_version(&manifest_source)
                .expect("cli/ttunlov.toml must define [project].version")
        });

    let build_date = env::var("TTUNLOV_BUILD_DATE")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .map(|value| {
            let trimmed = value.trim().to_owned();
            assert!(
                trimmed.len() == 8 && trimmed.bytes().all(|byte| byte.is_ascii_digit()),
                "TTUNLOV_BUILD_DATE must be 8 ASCII digits (YYYYMMDD), got '{trimmed}'"
            );
            trimmed
        })
        .unwrap_or_else(|| {
            let unix_seconds = env::var("SOURCE_DATE_EPOCH")
                .ok()
                .and_then(|value| value.trim().parse::<u64>().ok())
                .unwrap_or_else(|| {
                    SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .expect("system clock must be after UNIX_EPOCH")
                        .as_secs()
                });
            format_utc_compact_iso_date(unix_seconds)
        });

    let mut js = String::new();
    let _ = writeln!(
        js,
        "const __ttunlov_build_version = \"{}\";",
        escape_js_string(&version)
    );
    let _ = writeln!(js, "const __ttunlov_build_date = {build_date};");

    let output_path = output_directory.join("build_metadata_table.js");
    fs::write(&output_path, js).expect("write build_metadata_table.js");
}

fn extract_project_version(toml_source: &str) -> Option<String> {
    let mut in_project_section = false;
    for line in toml_source.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            in_project_section = trimmed == "[project]";
            continue;
        }
        if in_project_section
            && let Some((raw_key, raw_value)) = trimmed.split_once('=')
            && raw_key.trim() == "version"
        {
            let value = raw_value.trim();
            if let Some(unquoted) = value
                .strip_prefix('"')
                .and_then(|rest| rest.strip_suffix('"'))
            {
                return Some(unquoted.to_owned());
            }
        }
    }
    None
}

fn format_utc_compact_iso_date(unix_seconds: u64) -> String {
    // Howard Hinnant's civil-from-days algorithm (UTC, proleptic Gregorian calendar).
    let days_since_epoch = i64::try_from(unix_seconds / 86_400).expect("days fit in i64");
    let shifted_days = days_since_epoch + 719_468;
    let era = if shifted_days >= 0 {
        shifted_days
    } else {
        shifted_days - 146_096
    } / 146_097;
    let day_of_era = shifted_days - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let mut year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = if month_prime < 10 {
        month_prime + 3
    } else {
        month_prime - 9
    };
    if month <= 2 {
        year += 1;
    }
    format!("{year:04}{month:02}{day:02}")
}

fn generate_mime_guess_table(repository_root: &Path, output_directory: &Path) {
    let lockfile_path = repository_root
        .join("crates")
        .join("ttunlov_bootstrap_cli")
        .join("Cargo.lock");
    println!("cargo:rerun-if-changed={}", lockfile_path.display());

    let lockfile = fs::read_to_string(&lockfile_path).expect("read bootstrap Cargo.lock");
    let mime_guess_version = extract_lockfile_package_version(&lockfile, "mime_guess")
        .expect("mime_guess in Cargo.lock");

    let mime_types_rs_path = locate_mime_guess_source(&mime_guess_version).unwrap_or_else(|| {
        panic!("could not locate mime_guess-{mime_guess_version}/src/mime_types.rs in CARGO_HOME")
    });
    println!("cargo:rerun-if-changed={}", mime_types_rs_path.display());

    let source =
        fs::read_to_string(&mime_types_rs_path).expect("read mime_guess src/mime_types.rs");
    let entries = parse_mime_types_rs(&source);
    assert!(
        entries.len() > 500,
        "expected >500 entries from mime_guess mime_types.rs, parsed {}",
        entries.len()
    );

    let mut js = String::with_capacity(source.len());
    js.push_str("const __ttunlov_mime_guess_entries = [\n");
    for (extension, mime_types) in &entries {
        let _ = write!(js, "  [\"{}\", [", escape_js_string(extension));
        for (index, mime_type) in mime_types.iter().enumerate() {
            if index > 0 {
                js.push_str(", ");
            }
            let _ = write!(js, "\"{}\"", escape_js_string(mime_type));
        }
        js.push_str("]],\n");
    }
    js.push_str("];\n");

    let output_path = output_directory.join("mime_guess_table.js");
    fs::write(&output_path, js).expect("write mime_guess_table.js");
}

fn generate_html_entities_table(repository_root: &Path, output_directory: &Path) {
    let entities_js_path = repository_root
        .join("vendor")
        .join("svelte")
        .join("packages")
        .join("svelte")
        .join("src")
        .join("compiler")
        .join("phases")
        .join("1-parse")
        .join("utils")
        .join("entities.js");
    println!("cargo:rerun-if-changed={}", entities_js_path.display());

    let source =
        fs::read_to_string(&entities_js_path).expect("read vendor/svelte HTML5 entities.js");

    let mut js = String::with_capacity(source.len());
    js.push_str("const __ttunlov_html_entities = {\n");
    let mut count = 0usize;

    for line in source.lines() {
        let trimmed = line.trim().trim_end_matches(',');
        let Some((raw_key, raw_value)) = trimmed.split_once(':') else {
            continue;
        };
        let key = raw_key.trim();
        let Some(unquoted_key) = key
            .strip_prefix('\'')
            .and_then(|rest| rest.strip_suffix('\''))
        else {
            continue;
        };
        let Some(entity_name) = unquoted_key.strip_suffix(';') else {
            continue;
        };
        let value = raw_value.trim();
        let mut decoded = String::new();
        if let Some(array_body) = value
            .strip_prefix('[')
            .and_then(|rest| rest.strip_suffix(']'))
        {
            for part in array_body.split(',') {
                let code_point: u32 = part.trim().parse().expect("parse entity code point");
                decoded.push(char::from_u32(code_point).expect("valid Unicode scalar"));
            }
        } else {
            let code_point: u32 = value.parse().expect("parse entity code point");
            decoded.push(char::from_u32(code_point).expect("valid Unicode scalar"));
        }

        let _ = writeln!(
            js,
            "  \"{}\": \"{}\",",
            escape_js_string(entity_name),
            escape_js_string(&decoded)
        );
        count += 1;
    }

    assert!(
        count > 2000,
        "expected >2000 HTML5 named entities from vendor/svelte entities.js, parsed {count}"
    );
    js.push_str("};\n");

    let output_path = output_directory.join("html_entities_table.js");
    fs::write(&output_path, js).expect("write html_entities_table.js");
}

fn generate_deunicode_table(output_directory: &Path) {
    let mut js = String::with_capacity(256 * 1024);
    js.push_str("const __ttunlov_deunicode_pages = {\n");
    let mut page_count = 0usize;

    for page_index in 0u32..=0x10FFu32 {
        let base_code_point = page_index << 8;
        let mut page_entries: Vec<&str> = Vec::with_capacity(256);
        let mut has_any = false;
        for offset in 0u32..256u32 {
            let code_point = base_code_point | offset;
            if code_point < 0x80 {
                page_entries.push("");
                continue;
            }
            let transliterated = char::from_u32(code_point)
                .and_then(deunicode::deunicode_char)
                .unwrap_or("");
            if !transliterated.is_empty() {
                has_any = true;
            }
            page_entries.push(transliterated);
        }
        if !has_any {
            continue;
        }
        let joined = page_entries.join("\0");
        let _ = writeln!(js, "  {page_index}: \"{}\",", escape_js_string(&joined));
        page_count += 1;
    }

    assert!(
        page_count > 100,
        "expected >100 non-empty Unicode pages from deunicode, generated {page_count}"
    );
    js.push_str("};\n");

    let output_path = output_directory.join("deunicode_table.js");
    fs::write(&output_path, js).expect("write deunicode_table.js");
}

fn extract_lockfile_package_version(lockfile: &str, package_name: &str) -> Option<String> {
    let target_name = format!("name = \"{package_name}\"");
    let mut in_target_package = false;
    for line in lockfile.lines() {
        let trimmed = line.trim();
        if trimmed == "[[package]]" {
            in_target_package = false;
            continue;
        }
        if trimmed == target_name {
            in_target_package = true;
            continue;
        }
        if in_target_package
            && let Some(rest) = trimmed.strip_prefix("version = \"")
            && let Some(version) = rest.strip_suffix('"')
        {
            return Some(version.to_owned());
        }
    }
    None
}

fn locate_mime_guess_source(version: &str) -> Option<PathBuf> {
    let cargo_home = env::var_os("CARGO_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|home| PathBuf::from(home).join(".cargo")))?;
    let registry_src = cargo_home.join("registry").join("src");
    let package_dir_name = format!("mime_guess-{version}");

    let entries = fs::read_dir(&registry_src).ok()?;
    for entry in entries.flatten() {
        let candidate = entry
            .path()
            .join(&package_dir_name)
            .join("src")
            .join("mime_types.rs");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn parse_mime_types_rs(source: &str) -> Vec<(String, Vec<String>)> {
    // Strip single-line `//` comments so string parsing never sees comment quotes.
    let mut uncommented = String::with_capacity(source.len());
    for line in source.lines() {
        let mut in_string = false;
        let mut escaped = false;
        let mut cut = line.len();
        let bytes = line.as_bytes();
        let mut index = 0;
        while index < bytes.len() {
            let byte = bytes[index];
            if in_string {
                if escaped {
                    escaped = false;
                } else if byte == b'\\' {
                    escaped = true;
                } else if byte == b'"' {
                    in_string = false;
                }
            } else if byte == b'"' {
                in_string = true;
            } else if byte == b'/' && index + 1 < bytes.len() && bytes[index + 1] == b'/' {
                cut = index;
                break;
            }
            index += 1;
        }
        uncommented.push_str(&line[..cut]);
        uncommented.push('\n');
    }

    let start = uncommented
        .find("MIME_TYPES")
        .and_then(|offset| {
            uncommented[offset..]
                .find("= &[")
                .map(|rel| offset + rel + 4)
        })
        .expect("locate MIME_TYPES slice in mime_types.rs");
    let bytes = uncommented.as_bytes();
    let mut cursor = start;
    let mut entries = Vec::new();

    while cursor < bytes.len() {
        while cursor < bytes.len() && (bytes[cursor].is_ascii_whitespace() || bytes[cursor] == b',')
        {
            cursor += 1;
        }
        if cursor >= bytes.len() || bytes[cursor] == b']' {
            break;
        }
        if bytes[cursor] != b'(' {
            cursor += 1;
            continue;
        }
        cursor += 1;

        skip_ws(bytes, &mut cursor);
        let extension = read_quoted_string(bytes, &mut cursor);
        skip_ws_and_comma(bytes, &mut cursor);

        // Expect `&[`
        if cursor + 1 < bytes.len() && bytes[cursor] == b'&' && bytes[cursor + 1] == b'[' {
            cursor += 2;
        }
        let mut mime_types = Vec::new();
        while cursor < bytes.len() {
            skip_ws_and_comma(bytes, &mut cursor);
            if cursor >= bytes.len() || bytes[cursor] == b']' {
                cursor += 1;
                break;
            }
            if bytes[cursor] == b'"' {
                mime_types.push(read_quoted_string(bytes, &mut cursor));
            } else {
                cursor += 1;
            }
        }
        while cursor < bytes.len() && bytes[cursor] != b')' {
            cursor += 1;
        }
        if cursor < bytes.len() && bytes[cursor] == b')' {
            cursor += 1;
        }

        if !extension.is_empty() && !mime_types.is_empty() {
            entries.push((extension.to_ascii_lowercase(), mime_types));
        }
    }

    entries
}

fn skip_ws(bytes: &[u8], cursor: &mut usize) {
    while *cursor < bytes.len() && bytes[*cursor].is_ascii_whitespace() {
        *cursor += 1;
    }
}

fn skip_ws_and_comma(bytes: &[u8], cursor: &mut usize) {
    while *cursor < bytes.len() && (bytes[*cursor].is_ascii_whitespace() || bytes[*cursor] == b',')
    {
        *cursor += 1;
    }
}

fn read_quoted_string(bytes: &[u8], cursor: &mut usize) -> String {
    assert!(
        *cursor < bytes.len() && bytes[*cursor] == b'"',
        "expected opening quote in mime_types.rs"
    );
    *cursor += 1;
    let mut output = String::new();
    while *cursor < bytes.len() {
        let byte = bytes[*cursor];
        *cursor += 1;
        if byte == b'\\' && *cursor < bytes.len() {
            let escaped = bytes[*cursor];
            *cursor += 1;
            output.push(escaped as char);
        } else if byte == b'"' {
            break;
        } else {
            output.push(byte as char);
        }
    }
    output
}

fn escape_js_string(input: &str) -> String {
    let mut escaped = String::with_capacity(input.len());
    for character in input.chars() {
        match character {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\\\""),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '\t' => escaped.push_str("\\t"),
            '\u{2028}' => escaped.push_str("\\u2028"),
            '\u{2029}' => escaped.push_str("\\u2029"),
            other if (other as u32) < 0x20 => {
                let _ = write!(escaped, "\\u{:04x}", other as u32);
            }
            other => escaped.push(other),
        }
    }
    escaped
}

fn copy_runtime_js_tree(
    source_root: &Path,
    current_directory: &Path,
    destination_root: &Path,
    copied_relative_paths: &mut Vec<String>,
) {
    println!("cargo:rerun-if-changed={}", current_directory.display());

    let mut entries: Vec<PathBuf> = fs::read_dir(current_directory)
        .expect("read vendored Svelte source directory")
        .map(|entry| entry.expect("read directory entry").path())
        .collect();
    entries.sort();

    for entry_path in entries {
        let relative = entry_path
            .strip_prefix(source_root)
            .expect("strip vendor svelte source prefix");

        // Skip the JavaScript Svelte compiler tree; ttunlov compiles `.svelte`
        // files AOT in Rust via `ttunlov_svelte_compiler` (`vendor/rsvelte`).
        if relative == Path::new("compiler") {
            continue;
        }

        if entry_path.is_dir() {
            copy_runtime_js_tree(
                source_root,
                &entry_path,
                destination_root,
                copied_relative_paths,
            );
            continue;
        }

        if entry_path.extension().and_then(std::ffi::OsStr::to_str) != Some("js") {
            continue;
        }

        println!("cargo:rerun-if-changed={}", entry_path.display());

        let destination_path = destination_root.join(relative);
        if let Some(parent) = destination_path.parent() {
            fs::create_dir_all(parent).expect("create staged svelte subdirectory");
        }
        fs::copy(&entry_path, &destination_path).expect("copy vendored Svelte runtime file");
        copied_relative_paths.push(path_to_forward_slashes(relative));
    }
}

fn apply_svelte_patches(
    patches_directory: &Path,
    staged_root: &Path,
    output_directory: &Path,
) -> bool {
    println!("cargo:rerun-if-changed={}", patches_directory.display());
    if !patches_directory.is_dir() {
        return false;
    }

    let mut patch_files: Vec<PathBuf> = fs::read_dir(patches_directory)
        .expect("read patches/svelte directory")
        .map(|entry| entry.expect("read patch directory entry").path())
        .filter(|path| {
            path.is_file() && path.extension().and_then(std::ffi::OsStr::to_str) == Some("patch")
        })
        .collect();
    patch_files.sort();
    let applied_any = !patch_files.is_empty();

    for patch_path in patch_files {
        println!("cargo:rerun-if-changed={}", patch_path.display());
        let output = Command::new("git")
            .arg("apply")
            .arg("--whitespace=nowarn")
            .arg(&patch_path)
            .current_dir(staged_root)
            .env("GIT_CEILING_DIRECTORIES", output_directory)
            .output()
            .expect("invoke git apply for Svelte runtime patch");

        assert!(
            output.status.success(),
            "failed to apply Svelte patch {} inside {}:\nstdout:\n{}\nstderr:\n{}",
            patch_path.display(),
            staged_root.display(),
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr),
        );
    }
    applied_any
}

fn collect_js_files(
    source_root: &Path,
    current_directory: &Path,
    collected_paths: &mut Vec<String>,
) {
    let mut entries: Vec<PathBuf> = fs::read_dir(current_directory)
        .expect("read staged svelte-src directory")
        .map(|entry| entry.expect("read staged directory entry").path())
        .collect();
    entries.sort();

    for entry_path in entries {
        if entry_path.is_dir() {
            collect_js_files(source_root, &entry_path, collected_paths);
            continue;
        }
        if entry_path.extension().and_then(std::ffi::OsStr::to_str) == Some("js") {
            let relative = entry_path
                .strip_prefix(source_root)
                .expect("strip staged source prefix");
            collected_paths.push(path_to_forward_slashes(relative));
        }
    }
}

fn generate_lookup_table(staged_source_directory: &Path, relative_paths: &[String]) -> String {
    let mut output = String::new();
    output.push_str(
        "// Auto-generated by crates/ttunlov_compiler/build.rs from vendor/svelte + patches/svelte.\n",
    );
    output.push_str("pub const VENDORED_SVELTE_FILES: &[(&str, &str)] = &[\n");
    for relative_path in relative_paths {
        let absolute_file = staged_source_directory.join(relative_path);
        let absolute_string = path_to_forward_slashes(&absolute_file);
        let _ = writeln!(
            output,
            "    ({relative_path:?}, include_str!({absolute_string:?})),"
        );
    }
    output.push_str("];\n");
    output
}

fn path_to_forward_slashes(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}
