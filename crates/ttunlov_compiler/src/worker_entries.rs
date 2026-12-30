//! Static AST discovery and validation for `spawn(new URL(..., import.meta.url))`
//! and `fork(new URL(..., import.meta.url))` call sites.

#[cfg(test)]
use oxc_allocator::Allocator;
use oxc_ast::ast::{
    Argument, CallExpression, Expression, ImportDeclarationSpecifier, Program, Statement,
};
use oxc_ast_visit::{Visit, walk};
#[cfg(test)]
use oxc_parser::Parser;
#[cfg(test)]
use oxc_span::SourceType;

/// A single validated static worker call site inside a module source file.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WorkerCallSite {
    /// Byte start of the `new URL(...)` expression inside the module source.
    pub url_span_start: usize,
    /// Byte end of the `new URL(...)` expression inside the module source.
    pub url_span_end: usize,
    /// Validated static local specifier literal (for example `"./worker.ts"`).
    pub specifier: String,
    /// Callee name (`"spawn"` or `"fork"`).
    pub callee_name: &'static str,
}

/// Error returned when a `spawn(...)` or `fork(...)` call uses a dynamic or remote URL.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StaticWorkerError {
    /// Human-readable compile-time rejection message.
    pub message: String,
}

/// Discovers and validates all static `spawn(...)` and `fork(...)` call sites in an already
/// parsed module `program`.
///
/// # Errors
///
/// Returns [`StaticWorkerError`] if any `spawn()` or `fork()` call omits
/// `new URL("<static-local-literal>", import.meta.url)` or specifies a remote URL.
pub fn discover_static_worker_calls_in_program(
    source: &str,
    program: &Program<'_>,
) -> Result<Vec<WorkerCallSite>, StaticWorkerError> {
    if !source.contains("ttunlov:concurrency/threads")
        && !source.contains("ttunlov:concurrency/processes")
    {
        return Ok(Vec::new());
    }
    let mut spawn_bindings = Vec::new();
    let mut fork_bindings = Vec::new();
    for statement in &program.body {
        let Statement::ImportDeclaration(import_declaration) = statement else {
            continue;
        };
        let module_source = import_declaration.source.value.as_str();
        let is_threads_module = module_source == Some("ttunlov:concurrency/threads");
        let is_processes_module = module_source == Some("ttunlov:concurrency/processes");
        if !is_threads_module && !is_processes_module {
            continue;
        }
        let Some(specifiers) = &import_declaration.specifiers else {
            continue;
        };
        for specifier in specifiers {
            if let ImportDeclarationSpecifier::ImportSpecifier(named) = specifier {
                let imported = named.imported.name();
                let local = named.local.name.as_str().to_owned();
                if is_threads_module && imported == "spawn" {
                    spawn_bindings.push(local);
                } else if is_processes_module && imported == "fork" {
                    fork_bindings.push(local);
                }
            }
        }
    }
    if spawn_bindings.is_empty() && fork_bindings.is_empty() {
        return Ok(Vec::new());
    }
    let mut visitor = WorkerCallVisitor {
        spawn_bindings,
        fork_bindings,
        calls: Vec::new(),
        first_error: None,
    };
    visitor.visit_program(program);
    if let Some(error) = visitor.first_error {
        return Err(error);
    }
    Ok(visitor.calls)
}

/// Discovers and validates all static `spawn(...)` and `fork(...)` call sites in `source`.
///
/// # Errors
///
/// Returns [`StaticWorkerError`] if any `spawn()` or `fork()` call omits
/// `new URL("<static-local-literal>", import.meta.url)` or specifies a remote URL.
#[cfg(test)]
pub fn discover_static_worker_calls(
    source: &str,
    is_javascript: bool,
) -> Result<Vec<WorkerCallSite>, StaticWorkerError> {
    let allocator = Allocator::default();
    let source_type = if is_javascript {
        SourceType::mjs()
    } else {
        SourceType::ts()
    };
    let parsed = Parser::new(&allocator, source, source_type).parse();
    discover_static_worker_calls_in_program(source, &parsed.program)
}

struct WorkerCallVisitor {
    spawn_bindings: Vec<String>,
    fork_bindings: Vec<String>,
    calls: Vec<WorkerCallSite>,
    first_error: Option<StaticWorkerError>,
}

impl WorkerCallVisitor {
    fn record_error(&mut self, message: impl Into<String>) {
        if self.first_error.is_none() {
            self.first_error = Some(StaticWorkerError {
                message: message.into(),
            });
        }
    }

    fn inspect_call(&mut self, call: &CallExpression<'_>) {
        let callee_name = match &call.callee {
            Expression::Identifier(identifier)
                if self
                    .spawn_bindings
                    .iter()
                    .any(|binding| binding == identifier.name.as_str()) =>
            {
                "spawn"
            }
            Expression::Identifier(identifier)
                if self
                    .fork_bindings
                    .iter()
                    .any(|binding| binding == identifier.name.as_str()) =>
            {
                "fork"
            }
            _ => return,
        };
        let Some(first_argument) = call.arguments.first() else {
            return;
        };
        let Argument::NewExpression(new_expression) = first_argument else {
            self.record_error(format!(
                "{callee_name}() requires a static `new URL(\"<literal>\", import.meta.url)` first argument"
            ));
            return;
        };
        let is_url_constructor = matches!(
            &new_expression.callee,
            Expression::Identifier(identifier) if identifier.name == "URL"
        );
        if !is_url_constructor {
            self.record_error(format!(
                "{callee_name}() requires a static `new URL(\"<literal>\", import.meta.url)` first argument"
            ));
            return;
        }
        let Some(Argument::StringLiteral(specifier_literal)) = new_expression.arguments.first()
        else {
            self.record_error(format!(
                "{callee_name}(new URL(...)) requires a static string literal specifier"
            ));
            return;
        };
        let Some(second_argument) = new_expression.arguments.get(1) else {
            self.record_error(format!(
                "{callee_name}(new URL(...)) requires `import.meta.url` as its second argument"
            ));
            return;
        };
        if !is_import_meta_url_argument(second_argument) {
            self.record_error(format!(
                "{callee_name}(new URL(...)) requires `import.meta.url` as its second argument"
            ));
            return;
        }
        let Some(specifier) = specifier_literal.value.as_str() else {
            self.record_error(format!(
                "{callee_name}(new URL(...)) specifier must be valid UTF-8"
            ));
            return;
        };
        if specifier.starts_with("http://")
            || specifier.starts_with("https://")
            || specifier.starts_with("data:")
        {
            self.record_error(format!(
                "{callee_name}() forbids remote or data URLs: `{specifier}`"
            ));
            return;
        }
        let start = usize::try_from(new_expression.span.start).unwrap_or(0);
        let end = usize::try_from(new_expression.span.end).unwrap_or(0);
        if start < end {
            self.calls.push(WorkerCallSite {
                url_span_start: start,
                url_span_end: end,
                specifier: specifier.to_owned(),
                callee_name,
            });
        }
    }
}

impl<'a> Visit<'a> for WorkerCallVisitor {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        self.inspect_call(call);
        walk::walk_call_expression(self, call);
    }
}

fn is_import_meta_url_argument(argument: &Argument<'_>) -> bool {
    matches!(
        argument.as_expression(),
        Some(Expression::StaticMemberExpression(member))
            if member.property.name == "url"
                && matches!(&member.object, Expression::ImportMeta(_))
    )
}

#[cfg(test)]
#[path = "worker_entries_tests.rs"]
mod tests;
