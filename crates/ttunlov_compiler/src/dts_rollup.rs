//! Multi-file `.d.ts` declaration rollup for `ttunlov bundle --output-declarations`.

use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use oxc_allocator::Allocator;
use oxc_ast::ast::Statement;
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType};

use crate::importmap::join_normalized;

/// Returns `true` if `specifier` is a built-in `ttunlov:*` or `svelte`/`svelte/*` external.
#[must_use]
pub(crate) fn is_external_runtime_specifier(specifier: &str) -> bool {
    specifier.starts_with("ttunlov:") || specifier == "svelte" || specifier.starts_with("svelte/")
}

/// Rolls up `entry_dts` and its transitive local `.d.ts` dependencies inside `emit_dir`
/// into a single self-contained `.d.ts` file, keeping `ttunlov:*` and `svelte/*` imports
/// external.
///
/// # Errors
///
/// Returns an error message if `entry_dts` or any referenced local `.d.ts` cannot be read.
pub(crate) fn rollup_declarations(entry_dts: &Path) -> Result<String, String> {
    let canonical_entry = fs::canonicalize(entry_dts)
        .map_err(|error| format!("failed to canonicalize `{}`: {error}", entry_dts.display()))?;

    let mut visited = HashSet::new();
    let mut external_imports: BTreeSet<String> = BTreeSet::new();
    let mut body_sections: Vec<String> = Vec::new();
    collect_dts_postorder(
        &canonical_entry,
        &canonical_entry,
        &mut visited,
        &mut external_imports,
        &mut body_sections,
    )?;

    let mut declaration_source = String::new();
    for import_line in external_imports {
        declaration_source.push_str(&import_line);
        declaration_source.push('\n');
    }
    if !declaration_source.is_empty() && !body_sections.is_empty() {
        declaration_source.push('\n');
    }
    for (section_index, section) in body_sections.iter().enumerate() {
        if section_index > 0 {
            declaration_source.push_str("\n\n");
        }
        declaration_source.push_str(section);
    }
    if !declaration_source.ends_with('\n') {
        declaration_source.push('\n');
    }
    Ok(declaration_source)
}

fn collect_dts_postorder(
    dts_path: &Path,
    canonical_entry: &Path,
    visited: &mut HashSet<PathBuf>,
    external_imports: &mut BTreeSet<String>,
    body_sections: &mut Vec<String>,
) -> Result<(), String> {
    if !visited.insert(dts_path.to_path_buf()) {
        return Ok(());
    }

    let source = fs::read_to_string(dts_path)
        .map_err(|err| format!("failed to read `{}`: {err}", dts_path.display()))?;
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, &source, SourceType::d_ts()).parse();

    for stmt in &parsed.program.body {
        let specifier = match stmt {
            Statement::ImportDeclaration(decl) => decl.source.value.as_str(),
            Statement::ExportFromDeclaration(decl) => decl.source.value.as_str(),
            Statement::ExportAllDeclaration(decl) => decl.source.value.as_str(),
            _ => None,
        };
        if let Some(spec) = specifier
            && !is_external_runtime_specifier(spec)
            && let Some(dep_path) = resolve_local_dts(dts_path, spec)
            && dep_path.is_file()
        {
            let canonical_dep = fs::canonicalize(&dep_path).unwrap_or(dep_path);
            collect_dts_postorder(
                &canonical_dep,
                canonical_entry,
                visited,
                external_imports,
                body_sections,
            )?;
        }
    }

    let is_entry = dts_path == canonical_entry;
    let cleaned =
        process_parsed_dts_unit(&source, &parsed.program.body, is_entry, external_imports);
    let trimmed = cleaned.trim();
    if !trimmed.is_empty() {
        body_sections.push(trimmed.to_owned());
    }
    Ok(())
}

fn process_parsed_dts_unit(
    source: &str,
    statements: &[Statement<'_>],
    is_entry: bool,
    external_imports: &mut BTreeSet<String>,
) -> String {
    let mut chunks: Vec<String> = Vec::new();

    for stmt in statements {
        let span = stmt.span();
        let start = usize::try_from(span.start).unwrap_or(0);
        let end = usize::try_from(span.end).unwrap_or(0);
        if start >= end || end > source.len() {
            continue;
        }
        let text = source[start..end].trim();

        match stmt {
            Statement::ImportDeclaration(decl) => {
                if let Some(spec) = decl.source.value.as_str()
                    && is_external_runtime_specifier(spec)
                {
                    external_imports.insert(text.to_owned());
                }
            }
            Statement::ExportFromDeclaration(decl) => {
                if let Some(spec) = decl.source.value.as_str() {
                    if is_external_runtime_specifier(spec) {
                        if is_entry {
                            chunks.push(text.to_owned());
                        }
                    } else if is_entry {
                        // Convert `export { Foo } from "./sub.js";` -> `export { Foo };`
                        if let Some((before_from, _)) = text.rsplit_once(" from ") {
                            chunks.push(format!("{before_from};"));
                        }
                    }
                }
            }
            Statement::ExportAllDeclaration(decl) => {
                if let Some(spec) = decl.source.value.as_str()
                    && is_external_runtime_specifier(spec)
                    && is_entry
                {
                    chunks.push(text.to_owned());
                }
            }
            Statement::ExportNamedDeclaration(_) => {
                if is_entry && text != "export {};" {
                    chunks.push(text.to_owned());
                }
            }
            _ => {
                if is_entry {
                    chunks.push(text.to_owned());
                } else {
                    let stripped = text.strip_prefix("export ").unwrap_or(text);
                    chunks.push(stripped.to_owned());
                }
            }
        }
    }

    chunks.join("\n")
}

fn resolve_local_dts(importer: &Path, specifier: &str) -> Option<PathBuf> {
    if !specifier.starts_with("./") && !specifier.starts_with("../") {
        return None;
    }
    let parent = importer.parent()?;
    let rel_dts = if let Some(stem) = specifier.strip_suffix(".js") {
        format!("{stem}.d.ts")
    } else if let Some(stem) = specifier.strip_suffix(".jsx") {
        format!("{stem}.d.ts")
    } else if let Some(stem) = specifier.strip_suffix(".ts") {
        format!("{stem}.d.ts")
    } else if let Some(stem) = specifier.strip_suffix(".tsx") {
        format!("{stem}.d.ts")
    } else if specifier.ends_with(".d.ts") {
        specifier.to_owned()
    } else {
        format!("{specifier}.d.ts")
    };
    Some(join_normalized(parent, &rel_dts))
}
