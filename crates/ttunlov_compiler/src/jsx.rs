//! Framework-agnostic JSX/TSX pragma parsing and `ttunlov.toml` `[jsx]` configuration loader.

use std::fs;
use std::path::Path;

use crate::frontend::FrontendError;

/// Resolved JSX transform configuration for a project or individual `.jsx`/`.tsx` file.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) enum JsxConfig {
    /// Automatic JSX runtime (`<import_source>/jsx-runtime`, resolved via `importmap.json` or relative path).
    Automatic {
        /// Base package or relative path specifier (for example `"preact"`, `"react"`, or `"./jsx"`).
        import_source: String,
    },
    /// Classic JSX factory transform (`factory(...)` and optional `fragment`, with zero auto-imports).
    Classic {
        /// JSX element factory expression (for example `"h"` or `"React.createElement"`).
        factory: String,
        /// Optional JSX fragment factory expression (for example `"Fragment"`).
        fragment: Option<String>,
    },
}

/// Returns `true` when `path` has a `.jsx` or `.tsx` file extension.
#[must_use]
pub(crate) fn is_jsx_source_path(path: &Path) -> bool {
    path.extension()
        .and_then(std::ffi::OsStr::to_str)
        .is_some_and(|extension| extension == "jsx" || extension == "tsx")
}

/// Loads the optional `[jsx]` table from `<project_root>/ttunlov.toml`, if present.
///
/// # Errors
///
/// Returns [`FrontendError::ResolutionFailed`] if `ttunlov.toml` contains an invalid `[jsx]`
/// section (unknown keys, wrong types, or conflicting `import_source` and `factory`/`fragment`).
pub(crate) fn load_project_jsx_config(
    project_root: &Path,
) -> Result<Option<JsxConfig>, FrontendError> {
    let manifest_path = project_root.join("ttunlov.toml");
    if !manifest_path.is_file() {
        return Ok(None);
    }
    let raw_toml = fs::read_to_string(&manifest_path).map_err(|source| FrontendError::Io {
        action: "read ttunlov.toml for [jsx] configuration",
        path: manifest_path.clone(),
        message: source.to_string(),
    })?;
    let parsed: toml::Value =
        toml::from_str(&raw_toml).map_err(|error| FrontendError::ResolutionFailed {
            message: format!("ttunlov.toml: failed to parse TOML: {error}"),
        })?;
    let Some(root_table) = parsed.as_table() else {
        return Ok(None);
    };
    let Some(raw_jsx) = root_table.get("jsx") else {
        return Ok(None);
    };
    let Some(jsx_table) = raw_jsx.as_table() else {
        return Err(FrontendError::ResolutionFailed {
            message: "ttunlov.toml: [jsx] must be a table".to_owned(),
        });
    };

    for key in jsx_table.keys() {
        if !matches!(key.as_str(), "import_source" | "factory" | "fragment") {
            return Err(FrontendError::ResolutionFailed {
                message: format!("ttunlov.toml: unknown key 'jsx.{key}'"),
            });
        }
    }

    let import_source = read_optional_non_empty_string(jsx_table, "import_source")?;
    let factory = read_optional_non_empty_string(jsx_table, "factory")?;
    let fragment = read_optional_non_empty_string(jsx_table, "fragment")?;

    if import_source.is_some() && (factory.is_some() || fragment.is_some()) {
        return Err(FrontendError::ResolutionFailed {
            message: "ttunlov.toml: 'jsx.import_source' cannot be combined with 'jsx.factory' or 'jsx.fragment'".to_owned(),
        });
    }

    if let Some(source) = import_source {
        return Ok(Some(JsxConfig::Automatic {
            import_source: source,
        }));
    }
    if let Some(factory_name) = factory {
        return Ok(Some(JsxConfig::Classic {
            factory: factory_name,
            fragment,
        }));
    }
    if fragment.is_some() {
        return Err(FrontendError::ResolutionFailed {
            message: "ttunlov.toml: 'jsx.fragment' requires 'jsx.factory'".to_owned(),
        });
    }
    Ok(None)
}

fn read_optional_non_empty_string(
    table: &toml::map::Map<String, toml::Value>,
    key: &str,
) -> Result<Option<String>, FrontendError> {
    let Some(raw) = table.get(key) else {
        return Ok(None);
    };
    let Some(text) = raw.as_str() else {
        return Err(FrontendError::ResolutionFailed {
            message: format!("ttunlov.toml: 'jsx.{key}' must be a string"),
        });
    };
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err(FrontendError::ResolutionFailed {
            message: format!("ttunlov.toml: 'jsx.{key}' must not be empty"),
        });
    }
    Ok(Some(trimmed.to_owned()))
}

/// Byte span and parsed configuration for per-file JSX pragmas.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct ParsedJsxPragmas {
    /// Resolved pragma configuration, if any pragma was present.
    pub config: Option<JsxConfig>,
    /// Byte span of the `@jsxImportSource <specifier>` value in `source`, if present.
    pub import_source_span: Option<(usize, usize)>,
}

/// Parses `@jsxImportSource`, `@jsx`, and `@jsxFrag` pragmas from block/line comments in `source`.
///
/// # Errors
///
/// Returns [`FrontendError::ResolutionFailed`] if both `@jsxImportSource` and `@jsx`/`@jsxFrag`
/// are specified in the same file.
pub(crate) fn parse_jsx_pragmas(
    path: &Path,
    source: &str,
) -> Result<ParsedJsxPragmas, FrontendError> {
    let mut import_source: Option<(String, (usize, usize))> = None;
    let mut factory: Option<String> = None;
    let mut fragment: Option<String> = None;

    let bytes = source.as_bytes();
    let mut index = 0;
    while index + 1 < bytes.len() {
        if bytes[index] == b'/' && bytes[index + 1] == b'*' {
            let comment_start = index + 2;
            let Some(rel_end) = source[comment_start..].find("*/") else {
                break;
            };
            let comment_end = comment_start + rel_end;
            scan_pragma_comment(
                &source[comment_start..comment_end],
                comment_start,
                &mut import_source,
                &mut factory,
                &mut fragment,
            );
            index = comment_end + 2;
            continue;
        }
        if bytes[index] == b'/' && bytes[index + 1] == b'/' {
            let comment_start = index + 2;
            let comment_end = source[comment_start..]
                .find('\n')
                .map_or(source.len(), |offset| comment_start + offset);
            scan_pragma_comment(
                &source[comment_start..comment_end],
                comment_start,
                &mut import_source,
                &mut factory,
                &mut fragment,
            );
            index = comment_end;
            continue;
        }
        index += 1;
    }

    if import_source.is_some() && (factory.is_some() || fragment.is_some()) {
        return Err(FrontendError::ResolutionFailed {
            message: format!(
                "{}: '@jsxImportSource' cannot be combined with '@jsx' or '@jsxFrag'",
                path.display()
            ),
        });
    }

    if let Some((source_specifier, span)) = import_source {
        return Ok(ParsedJsxPragmas {
            config: Some(JsxConfig::Automatic {
                import_source: source_specifier,
            }),
            import_source_span: Some(span),
        });
    }
    if let Some(factory_name) = factory {
        return Ok(ParsedJsxPragmas {
            config: Some(JsxConfig::Classic {
                factory: factory_name,
                fragment,
            }),
            import_source_span: None,
        });
    }
    if fragment.is_some() {
        return Err(FrontendError::ResolutionFailed {
            message: format!(
                "{}: '@jsxFrag' requires '@jsx <factory>' pragma",
                path.display()
            ),
        });
    }

    Ok(ParsedJsxPragmas {
        config: None,
        import_source_span: None,
    })
}

fn scan_pragma_comment(
    comment: &str,
    base_offset: usize,
    import_source: &mut Option<(String, (usize, usize))>,
    factory: &mut Option<String>,
    fragment: &mut Option<String>,
) {
    let mut cursor = 0;
    while let Some(at_rel) = comment[cursor..].find('@') {
        let tag_start = cursor + at_rel;
        let rest = &comment[tag_start..];
        if let Some((value, span)) =
            extract_pragma_value(rest, "@jsxImportSource", tag_start, base_offset)
        {
            *import_source = Some((value, span));
            cursor = span.1 - base_offset;
            continue;
        }
        if let Some((value, span)) = extract_pragma_value(rest, "@jsxFrag", tag_start, base_offset)
        {
            *fragment = Some(value);
            cursor = span.1 - base_offset;
            continue;
        }
        if let Some((value, span)) = extract_pragma_value(rest, "@jsx", tag_start, base_offset) {
            *factory = Some(value);
            cursor = span.1 - base_offset;
            continue;
        }
        cursor = tag_start + 1;
    }
}

fn extract_pragma_value(
    rest: &str,
    directive: &str,
    tag_start: usize,
    base_offset: usize,
) -> Option<(String, (usize, usize))> {
    let after_directive = rest.strip_prefix(directive)?;
    let first_byte = after_directive.as_bytes().first()?;
    if !first_byte.is_ascii_whitespace() {
        return None;
    }
    let whitespace_len = after_directive
        .bytes()
        .take_while(|byte| *byte == b' ' || *byte == b'\t')
        .count();
    let value_slice = &after_directive[whitespace_len..];
    let value_len = value_slice
        .bytes()
        .take_while(|byte| !byte.is_ascii_whitespace() && *byte != b'*')
        .count();
    if value_len == 0 {
        return None;
    }
    let abs_start = base_offset + tag_start + directive.len() + whitespace_len;
    let abs_end = abs_start + value_len;
    Some((value_slice[..value_len].to_owned(), (abs_start, abs_end)))
}

/// Resolves the effective [`JsxConfig`] for a `.jsx` or `.tsx` file, rejecting unannotated files
/// when no `[jsx]` section is configured in `ttunlov.toml`.
///
/// # Errors
///
/// Returns [`FrontendError::ResolutionFailed`] if neither a file pragma nor a project `[jsx]`
/// configuration is present.
pub(crate) fn resolve_file_jsx_config(
    path: &Path,
    source: &str,
    project_jsx: Option<&JsxConfig>,
) -> Result<(JsxConfig, Option<(usize, usize)>), FrontendError> {
    let pragmas = parse_jsx_pragmas(path, source)?;
    if let Some(config) = pragmas.config {
        return Ok((config, pragmas.import_source_span));
    }
    if let Some(project_config) = project_jsx {
        return Ok((project_config.clone(), None));
    }
    Err(FrontendError::ResolutionFailed {
        message: format!(
            "JSX/TSX file '{}' requires a pragma (/** @jsxImportSource <package> */ or /** @jsx <factory> */) or a [jsx] section in ttunlov.toml",
            path.display()
        ),
    })
}

/// Computes a stable short hex identifier for a staged JSX runtime shim directory.
#[must_use]
pub(crate) fn jsx_runtime_shim_id(specifier: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in specifier.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}
