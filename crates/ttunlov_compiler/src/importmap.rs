//! WHATWG `importmap.json` validation and browser-aligned local ESM resolution.

use std::collections::BTreeMap;
use std::error::Error;
use std::fmt;
use std::fs;
use std::path::{Component, Path, PathBuf};

use serde_json::Value;

const SUPPORTED_EXTENSIONS: [&str; 6] = [".svelte.ts", ".tsx", ".ts", ".jsx", ".js", ".svelte"];

/// Parsed and validated `<PROJECT-ROOT>/importmap.json`.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(crate) struct ImportMap {
    /// Top-level `"imports"` mappings.
    pub(crate) imports: BTreeMap<String, String>,
    /// Scoped `"scopes"` mappings keyed by normalized project-root-relative scope prefix.
    pub(crate) scopes: BTreeMap<String, BTreeMap<String, String>>,
}

/// Errors produced while validating `importmap.json` or resolving a module specifier in Stage 1.
#[derive(Clone, Debug, Eq, PartialEq)]
#[non_exhaustive]
pub(crate) enum ImportMapError {
    /// Failed to read `importmap.json` or canonicalize a resolved module path.
    Io {
        /// Short description of the failing action.
        action: &'static str,
        /// Relevant filesystem path.
        path: PathBuf,
        /// Underlying OS error text.
        message: String,
    },
    /// `importmap.json` is not valid JSON or violates the WHATWG import map schema.
    InvalidSchema {
        /// Path to `importmap.json`.
        path: PathBuf,
        /// Schema error detail.
        message: String,
    },
    /// An `importmap.json` target uses a forbidden remote URL scheme (`http://`, `https://`, etc.).
    RemoteTarget {
        /// Import map key.
        key: String,
        /// Forbidden remote target address.
        target: String,
    },
    /// An `importmap.json` target is not a local relative or project-root-relative path.
    NonLocalTarget {
        /// Import map key.
        key: String,
        /// Invalid target address.
        target: String,
    },
    /// A `/`-terminated prefix key maps to a target that does not end with `/`.
    InvalidPrefixTarget {
        /// Prefix key ending with `/`.
        key: String,
        /// Target missing trailing `/`.
        target: String,
    },
    /// A module specifier or exact import map target omits an explicit file extension.
    MissingExtension {
        /// Offending specifier or target path.
        specifier: String,
        /// Importing file or `importmap.json` path.
        from: PathBuf,
    },
    /// A source import uses a forbidden remote URL (`http://`, `https://`, etc.).
    RemoteSpecifier {
        /// Offending remote specifier.
        specifier: String,
        /// Importing source file.
        from: PathBuf,
    },
    /// A bare specifier was not mapped in `importmap.json`.
    UnmappedBareSpecifier {
        /// Unmapped bare specifier.
        specifier: String,
        /// Importing source file.
        from: PathBuf,
    },
    /// A `ttunlov:*` built-in specifier does not match any known standard library module.
    UnknownBuiltinModule {
        /// Unknown `ttunlov:*` specifier.
        specifier: String,
        /// Importing source file.
        from: PathBuf,
    },
    /// A resolved local module file does not exist (no extension guessing or `index` probing).
    ModuleNotFound {
        /// Original specifier.
        specifier: String,
        /// Resolved local filesystem path that did not exist as a file.
        resolved: PathBuf,
        /// Importing source file.
        from: PathBuf,
    },
}

impl fmt::Display for ImportMapError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io {
                action,
                path,
                message,
            } => write!(f, "failed to {action} `{}`: {message}", path.display()),
            Self::InvalidSchema { path, message } => {
                write!(
                    f,
                    "invalid importmap.json at `{}`: {message}",
                    path.display()
                )
            }
            Self::RemoteTarget { key, target } => write!(
                f,
                "import map error: remote target `{target}` for `{key}` is forbidden (local paths only)"
            ),
            Self::NonLocalTarget { key, target } => write!(
                f,
                "import map error: target `{target}` for `{key}` must start with `./`, `../`, or `/`"
            ),
            Self::InvalidPrefixTarget { key, target } => write!(
                f,
                "import map error: prefix key `{key}` must map to a `/`-terminated target, got `{target}`"
            ),
            Self::MissingExtension { specifier, from } => write!(
                f,
                "module resolution error in `{}`: specifier `{specifier}` must include an explicit file extension (.ts, .js, .svelte.ts, or .svelte)",
                from.display()
            ),
            Self::RemoteSpecifier { specifier, from } => write!(
                f,
                "module resolution error in `{}`: remote import `{specifier}` is forbidden",
                from.display()
            ),
            Self::UnmappedBareSpecifier { specifier, from } => write!(
                f,
                "module resolution error in `{}`: unmapped bare specifier `{specifier}` (add it to importmap.json)",
                from.display()
            ),
            Self::UnknownBuiltinModule { specifier, from } => write!(
                f,
                "module resolution error in `{}`: unknown built-in module `{specifier}`",
                from.display()
            ),
            Self::ModuleNotFound {
                specifier,
                resolved,
                from,
            } => write!(
                f,
                "module resolution error in `{}`: module `{specifier}` not found at `{}`",
                from.display(),
                resolved.display()
            ),
        }
    }
}

impl Error for ImportMapError {}

/// Returns `true` if `specifier` ends with a supported explicit module extension.
#[must_use]
pub(crate) fn has_supported_extension(specifier: &str) -> bool {
    SUPPORTED_EXTENSIONS
        .iter()
        .any(|ext| specifier.ends_with(ext))
}

/// Returns `true` if `specifier` uses a URL scheme such as `http://` or `https://`.
#[must_use]
pub(crate) fn is_remote_url(specifier: &str) -> bool {
    let Some((scheme, _rest)) = specifier.split_once(':') else {
        return false;
    };
    !scheme.is_empty()
        && scheme
            .bytes()
            .next()
            .is_some_and(|b| b.is_ascii_alphabetic())
        && scheme
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.'))
}

fn is_local_path_specifier(specifier: &str) -> bool {
    specifier.starts_with("./") || specifier.starts_with("../") || specifier.starts_with('/')
}

impl ImportMap {
    /// Loads and validates optional `<PROJECT-ROOT>/importmap.json`.
    ///
    /// Returns an empty [`ImportMap`] when `importmap.json` does not exist.
    ///
    /// # Errors
    ///
    /// Returns an [`ImportMapError`] if `importmap.json` is malformed or contains remote,
    /// non-local, or extensionless target addresses.
    pub(crate) fn load(project_root: &Path) -> Result<Self, ImportMapError> {
        let map_path = project_root.join("importmap.json");
        if !map_path.is_file() {
            return Ok(Self::default());
        }

        let content = fs::read_to_string(&map_path).map_err(|source| ImportMapError::Io {
            action: "read importmap.json",
            path: map_path.clone(),
            message: source.to_string(),
        })?;

        Self::parse(&map_path, &content)
    }

    /// Parses and validates `importmap.json` content.
    ///
    /// # Errors
    ///
    /// Returns an [`ImportMapError`] on invalid JSON, unknown top-level keys, remote targets,
    /// non-local targets, or missing file extensions.
    pub(crate) fn parse(path: &Path, content: &str) -> Result<Self, ImportMapError> {
        let root: Value =
            serde_json::from_str(content).map_err(|error| ImportMapError::InvalidSchema {
                path: path.to_path_buf(),
                message: error.to_string(),
            })?;

        let Some(obj) = root.as_object() else {
            return Err(ImportMapError::InvalidSchema {
                path: path.to_path_buf(),
                message: "top-level value must be a JSON object".to_owned(),
            });
        };

        for key in obj.keys() {
            if key != "imports" && key != "scopes" {
                return Err(ImportMapError::InvalidSchema {
                    path: path.to_path_buf(),
                    message: format!(
                        "unknown top-level key `{key}` (expected `imports` or `scopes`)"
                    ),
                });
            }
        }

        let imports = match obj.get("imports") {
            Some(value) => parse_specifier_map(path, value)?,
            None => BTreeMap::new(),
        };

        let mut scopes = BTreeMap::new();
        if let Some(scopes_val) = obj.get("scopes") {
            let Some(scopes_obj) = scopes_val.as_object() else {
                return Err(ImportMapError::InvalidSchema {
                    path: path.to_path_buf(),
                    message: "`scopes` must be a JSON object".to_owned(),
                });
            };
            for (scope_key, scope_map_val) in scopes_obj {
                if !is_local_path_specifier(scope_key) {
                    return Err(ImportMapError::InvalidSchema {
                        path: path.to_path_buf(),
                        message: format!(
                            "scope key `{scope_key}` must be a local path starting with `./`, `../`, or `/`"
                        ),
                    });
                }
                let normalized_scope = normalize_scope_key(scope_key);
                let parsed_map = parse_specifier_map(path, scope_map_val)?;
                scopes.insert(normalized_scope, parsed_map);
            }
        }

        Ok(Self { imports, scopes })
    }

    /// Resolves `specifier` imported by `importer` inside `project_root` according to
    /// strict browser-aligned ESM + local WHATWG import map rules.
    ///
    /// # Errors
    ///
    /// Returns an [`ImportMapError`] on remote URLs, extensionless specifiers, unmapped bare
    /// specifiers, or missing target files.
    pub(crate) fn resolve(
        &self,
        specifier: &str,
        importer: &Path,
        project_root: &Path,
    ) -> Result<PathBuf, ImportMapError> {
        self.resolve_inner(specifier, importer, project_root, true)
    }

    /// Resolves a static asset `specifier` imported via `with { type: "..." }`.
    ///
    /// Follows the same local-only and `importmap.json` rules as [`Self::resolve`], but permits
    /// any explicit asset file path instead of restricting to `.ts`/`.js`/`.svelte` extensions.
    ///
    /// # Errors
    ///
    /// Returns an [`ImportMapError`] on remote URLs, unmapped bare specifiers, or missing files.
    pub(crate) fn resolve_asset(
        &self,
        specifier: &str,
        importer: &Path,
        project_root: &Path,
    ) -> Result<PathBuf, ImportMapError> {
        self.resolve_inner(specifier, importer, project_root, false)
    }

    fn resolve_inner(
        &self,
        specifier: &str,
        importer: &Path,
        project_root: &Path,
        require_module_extension: bool,
    ) -> Result<PathBuf, ImportMapError> {
        if is_remote_url(specifier) {
            return Err(ImportMapError::RemoteSpecifier {
                specifier: specifier.to_owned(),
                from: importer.to_path_buf(),
            });
        }

        if is_local_path_specifier(specifier) {
            if require_module_extension && !has_supported_extension(specifier) {
                return Err(ImportMapError::MissingExtension {
                    specifier: specifier.to_owned(),
                    from: importer.to_path_buf(),
                });
            }
            let base = if specifier.starts_with('/') {
                project_root
            } else {
                importer.parent().unwrap_or(project_root)
            };
            let candidate = join_normalized(base, specifier);
            return ensure_existing_file(specifier, &candidate, importer);
        }

        // Bare specifier: check matching scopes (longest scope prefix first), then top-level imports.
        let importer_scope_path = project_relative_url_path(importer, project_root);
        let mut matching_scopes: Vec<(&str, &BTreeMap<String, String>)> = self
            .scopes
            .iter()
            .filter(|(scope_prefix, _)| scope_matches(scope_prefix, &importer_scope_path))
            .map(|(k, v)| (k.as_str(), v))
            .collect();
        matching_scopes.sort_by_key(|a| std::cmp::Reverse(a.0.len()));

        for (_scope, map) in matching_scopes {
            if let Some(mapped) = match_in_map(map, specifier) {
                return resolve_mapped_target(
                    specifier,
                    &mapped,
                    importer,
                    project_root,
                    require_module_extension,
                );
            }
        }

        if let Some(mapped) = match_in_map(&self.imports, specifier) {
            return resolve_mapped_target(
                specifier,
                &mapped,
                importer,
                project_root,
                require_module_extension,
            );
        }

        Err(ImportMapError::UnmappedBareSpecifier {
            specifier: specifier.to_owned(),
            from: importer.to_path_buf(),
        })
    }
}

fn parse_specifier_map(
    path: &Path,
    value: &Value,
) -> Result<BTreeMap<String, String>, ImportMapError> {
    let Some(obj) = value.as_object() else {
        return Err(ImportMapError::InvalidSchema {
            path: path.to_path_buf(),
            message: "specifier map must be a JSON object".to_owned(),
        });
    };

    let mut map = BTreeMap::new();
    for (key, target_val) in obj {
        let Some(target) = target_val.as_str() else {
            return Err(ImportMapError::InvalidSchema {
                path: path.to_path_buf(),
                message: format!("target for `{key}` must be a string"),
            });
        };
        validate_target(path, key, target)?;
        map.insert(key.clone(), target.to_owned());
    }
    Ok(map)
}

fn validate_target(path: &Path, key: &str, target: &str) -> Result<(), ImportMapError> {
    if is_remote_url(target) {
        return Err(ImportMapError::RemoteTarget {
            key: key.to_owned(),
            target: target.to_owned(),
        });
    }
    if !is_local_path_specifier(target) {
        return Err(ImportMapError::NonLocalTarget {
            key: key.to_owned(),
            target: target.to_owned(),
        });
    }
    if key.ends_with('/') {
        if !target.ends_with('/') {
            return Err(ImportMapError::InvalidPrefixTarget {
                key: key.to_owned(),
                target: target.to_owned(),
            });
        }
    } else if !has_supported_extension(target) {
        return Err(ImportMapError::MissingExtension {
            specifier: target.to_owned(),
            from: path.to_path_buf(),
        });
    }
    Ok(())
}

fn match_in_map(map: &BTreeMap<String, String>, specifier: &str) -> Option<String> {
    if let Some(exact) = map.get(specifier) {
        return Some(exact.clone());
    }

    let mut best_prefix: Option<(&str, &str)> = None;
    for (key, target) in map {
        if key.ends_with('/') && specifier.starts_with(key.as_str()) {
            let replace = best_prefix.is_none_or(|(best_k, _)| key.len() > best_k.len());
            if replace {
                best_prefix = Some((key.as_str(), target.as_str()));
            }
        }
    }

    best_prefix.map(|(prefix, target_prefix)| {
        let remainder = &specifier[prefix.len()..];
        format!("{target_prefix}{remainder}")
    })
}

fn resolve_mapped_target(
    original_specifier: &str,
    mapped_target: &str,
    importer: &Path,
    project_root: &Path,
    require_module_extension: bool,
) -> Result<PathBuf, ImportMapError> {
    if require_module_extension && !has_supported_extension(mapped_target) {
        return Err(ImportMapError::MissingExtension {
            specifier: mapped_target.to_owned(),
            from: importer.to_path_buf(),
        });
    }
    let candidate = join_normalized(project_root, mapped_target);
    ensure_existing_file(original_specifier, &candidate, importer)
}

fn ensure_existing_file(
    specifier: &str,
    candidate: &Path,
    importer: &Path,
) -> Result<PathBuf, ImportMapError> {
    if !candidate.is_file() {
        return Err(ImportMapError::ModuleNotFound {
            specifier: specifier.to_owned(),
            resolved: candidate.to_path_buf(),
            from: importer.to_path_buf(),
        });
    }
    fs::canonicalize(candidate).map_err(|source| ImportMapError::Io {
        action: "canonicalize resolved module",
        path: candidate.to_path_buf(),
        message: source.to_string(),
    })
}

fn normalize_scope_key(scope_key: &str) -> String {
    let trimmed = scope_key.strip_prefix("./").unwrap_or(scope_key);
    if trimmed.starts_with('/') {
        trimmed.to_owned()
    } else {
        format!("/{trimmed}")
    }
}

fn project_relative_url_path(file: &Path, project_root: &Path) -> String {
    if let Ok(rel) = file.strip_prefix(project_root) {
        let mut url_path = String::from("/");
        for (component_index, component) in rel.components().enumerate() {
            if component_index > 0 {
                url_path.push('/');
            }
            url_path.push_str(&component.as_os_str().to_string_lossy());
        }
        return url_path;
    }
    file.to_string_lossy().replace('\\', "/")
}

fn scope_matches(scope_prefix: &str, importer_url_path: &str) -> bool {
    if scope_prefix == importer_url_path {
        return true;
    }
    scope_prefix.ends_with('/') && importer_url_path.starts_with(scope_prefix)
}

pub(crate) fn join_normalized(base: &Path, specifier: &str) -> PathBuf {
    let rel_spec = specifier.strip_prefix('/').unwrap_or(specifier);
    let combined = base.join(rel_spec);
    let mut normalized = PathBuf::new();
    for component in combined.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                normalized.pop();
            }
            other => normalized.push(other.as_os_str()),
        }
    }
    normalized
}
