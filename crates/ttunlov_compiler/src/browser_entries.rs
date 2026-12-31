//! Static AST discovery and validation for compile-time browser bundle entry points
//! (`createSPAWebApp`, `serveSPAWebApp`, `exportSPAWebApp`, `createMPAWebApp`,
//! `serveMPAWebApp`, `exportMPAWebApp` with `entry: new URL("<specifier>", import.meta.url)`).

#[cfg(test)]
use oxc_allocator::Allocator;
use oxc_ast::ast::{
    Argument, CallExpression, Expression, ImportDeclarationSpecifier, ObjectPropertyKind, Program,
    PropertyKey, Statement,
};
use oxc_ast_visit::{Visit, walk};
#[cfg(test)]
use oxc_parser::Parser;
use oxc_span::GetSpan;
#[cfg(test)]
use oxc_span::SourceType;

/// A single validated static browser entry call site inside a module source file.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BrowserEntryCallSite {
    /// Byte start of the rewritten `new URL(...)` expression.
    pub expression_span_start: usize,
    /// Byte end of the rewritten `new URL(...)` expression.
    pub expression_span_end: usize,
    /// Validated static local specifier literal (for example `"./client.ts"`).
    pub specifier: String,
    /// Optional static `minify` boolean literal from sibling options.
    pub minify: Option<bool>,
    /// Optional static `sourceMap` boolean literal from sibling options.
    pub source_map: Option<bool>,
    /// Optional static `publicPath` string literal from sibling options.
    pub public_path: Option<String>,
    /// Whether this call is an `export*` call (defaults `minify` to `true`).
    pub is_export: bool,
    /// Callee name (`"createSPAWebApp"`, `"serveSPAWebApp"`, `"exportSPAWebApp"`,
    /// `"createMPAWebApp"`, `"serveMPAWebApp"`, or `"exportMPAWebApp"`).
    pub callee_name: &'static str,
}

/// Error returned when a static browser entry call uses a non-static or remote `URL`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StaticBrowserEntryError {
    /// Human-readable compile-time rejection message.
    pub message: String,
}

/// Discovers and validates all static browser bundle entry call sites in an already
/// parsed module `program`.
///
/// # Errors
///
/// Returns [`StaticBrowserEntryError`] if any `createSPAWebApp()`, `serveSPAWebApp()`,
/// `exportSPAWebApp()`, `createMPAWebApp()`, `serveMPAWebApp()`, or `exportMPAWebApp()` call supplies
/// an `entry` property that is not a static local `new URL("<local-literal>", import.meta.url)`
/// expression.
pub fn discover_static_browser_entry_calls_in_program(
    source: &str,
    program: &Program<'_>,
) -> Result<Vec<BrowserEntryCallSite>, StaticBrowserEntryError> {
    if !source.contains("ttunlov:webapp/spa") && !source.contains("ttunlov:webapp/mpa") {
        return Ok(Vec::new());
    }

    let mut bindings: Vec<(String, &'static str, bool)> = Vec::new();
    for statement in &program.body {
        let Statement::ImportDeclaration(import_declaration) = statement else {
            continue;
        };
        let module_source = import_declaration.source.value.as_str();
        if !matches!(
            module_source,
            Some("ttunlov:webapp/spa" | "ttunlov:webapp/mpa")
        ) {
            continue;
        }
        let Some(specifiers) = &import_declaration.specifiers else {
            continue;
        };
        for specifier in specifiers {
            if let ImportDeclarationSpecifier::ImportSpecifier(named) = specifier {
                let imported = named.imported.name();
                let local = named.local.name.as_str().to_owned();
                match (module_source, imported.as_str()) {
                    (Some("ttunlov:webapp/spa"), "createSPAWebApp") => {
                        bindings.push((local, "createSPAWebApp", false));
                    }
                    (Some("ttunlov:webapp/spa"), "serveSPAWebApp") => {
                        bindings.push((local, "serveSPAWebApp", false));
                    }
                    (Some("ttunlov:webapp/spa"), "exportSPAWebApp") => {
                        bindings.push((local, "exportSPAWebApp", true));
                    }
                    (Some("ttunlov:webapp/mpa"), "createMPAWebApp") => {
                        bindings.push((local, "createMPAWebApp", false));
                    }
                    (Some("ttunlov:webapp/mpa"), "serveMPAWebApp") => {
                        bindings.push((local, "serveMPAWebApp", false));
                    }
                    (Some("ttunlov:webapp/mpa"), "exportMPAWebApp") => {
                        bindings.push((local, "exportMPAWebApp", true));
                    }
                    _ => {}
                }
            }
        }
    }
    if bindings.is_empty() {
        return Ok(Vec::new());
    }

    let mut visitor = BrowserEntryVisitor {
        bindings,
        calls: Vec::new(),
        first_error: None,
    };
    visitor.visit_program(program);
    if let Some(error) = visitor.first_error {
        return Err(error);
    }
    Ok(visitor.calls)
}

/// Discovers and validates all static browser entry call sites in `source`.
///
/// # Errors
///
/// Returns [`StaticBrowserEntryError`] on invalid browser entry targets.
#[cfg(test)]
pub fn discover_static_browser_entry_calls(
    source: &str,
    is_javascript: bool,
) -> Result<Vec<BrowserEntryCallSite>, StaticBrowserEntryError> {
    let allocator = Allocator::default();
    let source_type = if is_javascript {
        SourceType::mjs()
    } else {
        SourceType::ts()
    };
    let parsed = Parser::new(&allocator, source, source_type).parse();
    discover_static_browser_entry_calls_in_program(source, &parsed.program)
}

struct BrowserEntryVisitor {
    bindings: Vec<(String, &'static str, bool)>,
    calls: Vec<BrowserEntryCallSite>,
    first_error: Option<StaticBrowserEntryError>,
}

impl BrowserEntryVisitor {
    fn record_error(&mut self, message: impl Into<String>) {
        if self.first_error.is_none() {
            self.first_error = Some(StaticBrowserEntryError {
                message: message.into(),
            });
        }
    }

    fn inspect_call(
        &mut self,
        call: &CallExpression<'_>,
        callee_name: &'static str,
        is_export: bool,
    ) {
        let Some(first_argument) = call.arguments.first() else {
            return;
        };
        let Argument::ObjectExpression(options_object) = first_argument else {
            return;
        };

        let mut entry_expr: Option<&Expression<'_>> = None;
        let mut minify: Option<bool> = None;
        let mut source_map: Option<bool> = None;
        let mut public_path: Option<String> = None;

        for property in &options_object.properties {
            let ObjectPropertyKind::ObjectProperty(prop) = property else {
                continue;
            };
            let Some(key_name) = extract_property_name(&prop.key) else {
                continue;
            };
            match key_name {
                "entry" => entry_expr = Some(&prop.value),
                "minify" => {
                    if let Expression::BooleanLiteral(literal) = &prop.value {
                        minify = Some(literal.value);
                    }
                }
                "sourceMap" => {
                    if let Expression::BooleanLiteral(literal) = &prop.value {
                        source_map = Some(literal.value);
                    }
                }
                "publicPath" => {
                    if let Expression::StringLiteral(literal) = &prop.value {
                        public_path = literal.value.as_str().map(str::to_owned);
                    }
                }
                _ => {}
            }
        }

        let Some(entry_value) = entry_expr else {
            return;
        };

        let Some(specifier) = extract_static_local_url_specifier(entry_value) else {
            self.record_error(format!(
                "{callee_name}() option `entry` requires a static local `new URL(\"<specifier>\", import.meta.url)` expression"
            ));
            return;
        };

        let span = entry_value.span();
        self.calls.push(BrowserEntryCallSite {
            expression_span_start: span.start as usize,
            expression_span_end: span.end as usize,
            specifier,
            minify,
            source_map,
            public_path,
            is_export,
            callee_name,
        });
    }
}

impl<'a> Visit<'a> for BrowserEntryVisitor {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if let Expression::Identifier(callee) = &call.callee {
            let callee_local = callee.name.as_str();
            if let Some((canonical_name, is_export)) = self
                .bindings
                .iter()
                .find(|(local, _, _)| local == callee_local)
                .map(|(_, canonical, export_flag)| (*canonical, *export_flag))
            {
                self.inspect_call(call, canonical_name, is_export);
            }
        }
        walk::walk_call_expression(self, call);
    }
}

fn extract_property_name<'a>(key: &'a PropertyKey<'a>) -> Option<&'a str> {
    match key {
        PropertyKey::StaticIdentifier(identifier) => Some(identifier.name.as_str()),
        PropertyKey::StringLiteral(literal) => literal.value.as_str(),
        _ => None,
    }
}

fn extract_static_local_url_specifier(expression: &Expression<'_>) -> Option<String> {
    let Expression::NewExpression(new_expression) = expression else {
        return None;
    };
    let Expression::Identifier(callee) = &new_expression.callee else {
        return None;
    };
    if callee.name.as_str() != "URL" || new_expression.arguments.len() != 2 {
        return None;
    }

    let first_specifier = match &new_expression.arguments[0] {
        Argument::StringLiteral(literal) => literal.value.as_str()?,
        _ => return None,
    };
    if first_specifier.is_empty()
        || first_specifier.starts_with("http://")
        || first_specifier.starts_with("https://")
        || first_specifier.starts_with("data:")
        || first_specifier.starts_with("file:")
    {
        return None;
    }

    let is_import_meta_url = match &new_expression.arguments[1] {
        Argument::StaticMemberExpression(member) => {
            member.property.name.as_str() == "url"
                && matches!(&member.object, Expression::ImportMeta(_))
        }
        _ => false,
    };
    if !is_import_meta_url {
        return None;
    }

    Some(first_specifier.to_owned())
}

#[cfg(test)]
#[path = "browser_entries_tests.rs"]
mod tests;
