//! Source-map-backed Hermes stack trace parser and frame rewriter.
//!
//! Used both in-process by `crates/ttunlov_host_runtime` during `ttunlov run` (when
//! `embedded_sourcemap_data` is non-NULL) and offline by `ttunlov symbolicate`.

use sourcemap::SourceMap;

use crate::error::RuntimeError;

/// Rewrites Hermes stack frames in `raw_stack` using the JSON source map in `sourcemap_bytes`.
///
/// Mapped frames are rewritten to `at <symbol> (<relative-source-path>:<line>:<column>)`;
/// non-frame lines (error headers, native frames, or unmapped frames) are preserved verbatim.
///
/// # Errors
///
/// Returns [`RuntimeError::InvalidSourceMap`] if `sourcemap_bytes` is not a valid JSON
/// source map.
pub fn rewrite_stack_trace(
    raw_stack: &str,
    sourcemap_bytes: &[u8],
) -> Result<String, RuntimeError> {
    let source_map =
        SourceMap::from_slice(sourcemap_bytes).map_err(|error| RuntimeError::InvalidSourceMap {
            message: error.to_string(),
        })?;
    Ok(rewrite_stack_trace_with_map(raw_stack, &source_map))
}

/// Rewrites Hermes stack frames in `raw_stack` using a pre-parsed [`SourceMap`].
#[must_use]
fn rewrite_stack_trace_with_map(raw_stack: &str, source_map: &SourceMap) -> String {
    let mut rewritten_stack = String::with_capacity(raw_stack.len());
    let has_trailing_newline = raw_stack.ends_with('\n');

    for (line_index, line) in raw_stack.lines().enumerate() {
        if line_index > 0 {
            rewritten_stack.push('\n');
        }
        if let Some(rewritten_line) = rewrite_frame_line(line, source_map) {
            rewritten_stack.push_str(&rewritten_line);
        } else {
            rewritten_stack.push_str(line);
        }
    }

    if has_trailing_newline {
        rewritten_stack.push('\n');
    }
    rewritten_stack
}

fn rewrite_frame_line(line: &str, source_map: &SourceMap) -> Option<String> {
    let trimmed_start = line.trim_start();
    let indentation_length = line.len() - trimmed_start.len();
    let indentation = &line[..indentation_length];

    let after_at_prefix = trimmed_start.strip_prefix("at ")?;

    let (raw_function_name, location) = if let Some(open_paren_index) = after_at_prefix.rfind(" (")
    {
        let location_with_paren = &after_at_prefix[open_paren_index + 2..];
        let stripped_location = location_with_paren.strip_suffix(')')?;
        (
            Some(after_at_prefix[..open_paren_index].trim()),
            stripped_location,
        )
    } else {
        (None, after_at_prefix.trim())
    };

    let (file_segment, line_number, column_number) = parse_file_line_column(location)?;
    if file_segment == "native" {
        return None;
    }

    let zero_based_line = line_number.checked_sub(1)?;
    let zero_based_column = column_number.checked_sub(1)?;
    let token = source_map.lookup_token(zero_based_line, zero_based_column)?;
    let source_path = token.get_source()?;

    let original_line = token.get_src_line() + 1;
    let original_column = token.get_src_col() + 1;
    let symbol_name = resolve_symbol_name(token.get_name(), raw_function_name);

    Some(format!(
        "{indentation}at {symbol_name} ({source_path}:{original_line}:{original_column})"
    ))
}

fn resolve_symbol_name<'a>(
    mapped_name: Option<&'a str>,
    raw_function_name: Option<&'a str>,
) -> &'a str {
    if let Some(name) = mapped_name
        && !name.is_empty()
    {
        return name;
    }
    if let Some(function_name) = raw_function_name
        && !function_name.is_empty()
        && !function_name.starts_with("?anon_")
        && function_name != "anonymous"
    {
        return function_name;
    }
    "<anonymous>"
}

fn parse_file_line_column(location: &str) -> Option<(&str, u32, u32)> {
    let (before_column, column_text) = location.rsplit_once(':')?;
    let column_number: u32 = column_text.parse().ok()?;
    let (file_segment, line_text) = before_column.rsplit_once(':')?;
    let line_number: u32 = line_text.parse().ok()?;
    if file_segment.is_empty() {
        return None;
    }
    Some((file_segment, line_number, column_number))
}

#[cfg(test)]
#[path = "stack_rewrite_tests.rs"]
mod tests;
