//! Source-map path normalization and `__boot` offset shifting for `bundle.js.map`.

use sourcemap::{SourceMap, SourceMapBuilder};

/// Normalizes source paths in a Rolldown chunk source map to clean project-root-relative
/// `.ts` paths.
///
/// # Errors
///
/// Returns an error string if the Rolldown source map cannot be parsed or serialized.
pub(crate) fn normalize_sourcemap_paths(rolldown_map_json: &str) -> Result<String, String> {
    let rolldown_map = SourceMap::from_slice(rolldown_map_json.as_bytes())
        .map_err(|error| format!("failed to parse rolldown source map: {error}"))?;

    let normalized_sources: Vec<String> =
        rolldown_map.sources().map(normalize_source_path).collect();
    let mut builder = SourceMapBuilder::new(Some("bundle.js"));
    for token in rolldown_map.tokens() {
        let normalized_src = usize::try_from(token.get_src_id())
            .ok()
            .and_then(|source_index| normalized_sources.get(source_index))
            .map(String::as_str);
        builder.add(
            token.get_dst_line(),
            token.get_dst_col(),
            token.get_src_line(),
            token.get_src_col(),
            normalized_src,
            token.get_name(),
            false,
        );
    }

    let mut normalized_mappings = Vec::new();
    builder
        .into_sourcemap()
        .to_writer(&mut normalized_mappings)
        .map_err(|error| format!("failed to serialize normalized source map: {error}"))?;
    String::from_utf8(normalized_mappings)
        .map_err(|error| format!("invalid utf-8 in source map: {error}"))
}

/// Shifts a chained source map by `(line_offset, col_offset)` to account for the
/// `globalThis.__boot` wrapper in `bundle.js`, and normalizes source paths to clean
/// project-root-relative `.ts` paths.
///
/// # Errors
///
/// Returns an error string if `chained_map_json` is not valid JSON source-map data or
/// cannot be serialized.
pub fn adjust_sourcemap_for_boot(
    chained_map_json: &str,
    line_offset: u32,
    col_offset: u32,
) -> Result<Vec<u8>, String> {
    let input_map = SourceMap::from_slice(chained_map_json.as_bytes())
        .map_err(|error| format!("failed to parse chained source map: {error}"))?;

    let normalized_sources: Vec<String> = input_map.sources().map(normalize_source_path).collect();
    let mut builder = SourceMapBuilder::new(Some("bundle.js"));
    for token in input_map.tokens() {
        let src_ref = usize::try_from(token.get_src_id())
            .ok()
            .and_then(|source_index| normalized_sources.get(source_index))
            .map(String::as_str);
        builder.add(
            token.get_dst_line() + line_offset,
            token.get_dst_col() + col_offset,
            token.get_src_line(),
            token.get_src_col(),
            src_ref,
            token.get_name(),
            false,
        );
    }

    let mut adjusted_mappings = Vec::new();
    builder
        .into_sourcemap()
        .to_writer(&mut adjusted_mappings)
        .map_err(|error| format!("failed to serialize bundle.js.map: {error}"))?;
    Ok(adjusted_mappings)
}

fn normalize_source_path(raw: &str) -> String {
    let normalized = raw.replace('\\', "/");
    if let Some((_, after)) = normalized.rsplit_once("/tsrs_src/") {
        return after.to_owned();
    }
    if let Some(after) = normalized.strip_prefix("tsrs_src/") {
        return after.to_owned();
    }
    if let Some((_, after)) = normalized.rsplit_once("/tsrs_out/") {
        return after.to_owned();
    }
    normalized
        .trim_start_matches("./")
        .trim_start_matches("../")
        .to_owned()
}
