//! Static AST discovery and validation for `spawnModule(new URL(..., import.meta.url))`,
//! `forkModule(new URL(..., import.meta.url))`, `spawnFunction(() => ...)`, and
//! `forkFunction(() => ...)` call sites.

use std::collections::{BTreeSet, HashMap};
use std::fmt::Write as _;

#[cfg(test)]
use oxc_allocator::Allocator;
use oxc_ast::ast::{
    Argument, CallExpression, Class, Expression, Function, IdentifierReference,
    ImportDeclarationSpecifier, Program, Statement, ThisExpression,
};
use oxc_ast_visit::{Visit, walk};
#[cfg(test)]
use oxc_parser::Parser;
use oxc_semantic::{ScopeId, Scoping, SemanticBuilder, SymbolId};
use oxc_span::GetSpan;
#[cfg(test)]
use oxc_span::SourceType;

/// Whether a discovered worker call launches a separate module file or an inline function.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum WorkerCallKind {
    /// `spawnModule(new URL("<specifier>", import.meta.url))` or `forkModule(...)`.
    Module {
        /// Validated static local specifier literal (for example `"./worker.ts"`).
        specifier: String,
    },
    /// `spawnFunction(() => { ... })` or `forkFunction(() => { ... })`.
    Function {
        /// Synthesized standalone worker module source containing forwarded imports
        /// and the extracted inline worker function.
        synthetic_source: String,
        /// Local names of forwarded value imports (kept referenced for `tsrs` `noUnusedLocals`).
        forwarded_value_locals: Vec<String>,
        /// Local names of forwarded type-only imports (kept referenced for `tsrs` `noUnusedLocals`).
        forwarded_type_locals: Vec<String>,
    },
}

/// A single validated static worker call site inside a module source file.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WorkerCallSite {
    /// Byte start of the rewritten first argument (`new URL(...)` or inline function).
    pub argument_span_start: usize,
    /// Byte end of the rewritten first argument (`new URL(...)` or inline function).
    pub argument_span_end: usize,
    /// Module specifier or synthesized inline worker source.
    pub kind: WorkerCallKind,
    /// Callee name (`"spawnModule"`, `"forkModule"`, `"spawnFunction"`, or `"forkFunction"`).
    pub callee_name: &'static str,
}

/// Error returned when a static worker call uses an invalid target or captures outer state.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StaticWorkerError {
    /// Human-readable compile-time rejection message.
    pub message: String,
}

/// Discovers and validates all static worker call sites (`spawnModule`, `forkModule`,
/// `spawnFunction`, `forkFunction`) in an already parsed module `program`.
///
/// # Errors
///
/// Returns [`StaticWorkerError`] if any `spawnModule()` / `forkModule()` call omits
/// `new URL("<static-local-literal>", import.meta.url)` or specifies a remote URL, or
/// if any `spawnFunction()` / `forkFunction()` call is not a zero-parameter inline
/// function or captures outer lexical bindings / `this`.
pub fn discover_static_worker_calls_in_program(
    source: &str,
    program: &Program<'_>,
) -> Result<Vec<WorkerCallSite>, StaticWorkerError> {
    if !source.contains("ttunlov:concurrency/threads")
        && !source.contains("ttunlov:concurrency/processes")
    {
        return Ok(Vec::new());
    }
    let mut spawn_module_bindings = Vec::new();
    let mut fork_module_bindings = Vec::new();
    let mut spawn_function_bindings = Vec::new();
    let mut fork_function_bindings = Vec::new();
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
                if is_threads_module && imported == "spawnModule" {
                    spawn_module_bindings.push(local);
                } else if is_processes_module && imported == "forkModule" {
                    fork_module_bindings.push(local);
                } else if is_threads_module && imported == "spawnFunction" {
                    spawn_function_bindings.push(local);
                } else if is_processes_module && imported == "forkFunction" {
                    fork_function_bindings.push(local);
                }
            }
        }
    }
    if spawn_module_bindings.is_empty()
        && fork_module_bindings.is_empty()
        && spawn_function_bindings.is_empty()
        && fork_function_bindings.is_empty()
    {
        return Ok(Vec::new());
    }

    let semantic_owner =
        if !spawn_function_bindings.is_empty() || !fork_function_bindings.is_empty() {
            Some(SemanticBuilder::new().build(program).semantic)
        } else {
            None
        };
    let top_level_imports = semantic_owner
        .as_ref()
        .map_or_default(|_| collect_top_level_imports(program));

    let mut visitor = WorkerCallVisitor {
        source,
        scoping: semantic_owner.as_ref().map(oxc_semantic::Semantic::scoping),
        top_level_imports: &top_level_imports,
        spawn_module_bindings,
        fork_module_bindings,
        spawn_function_bindings,
        fork_function_bindings,
        calls: Vec::new(),
        first_error: None,
    };
    visitor.visit_program(program);
    if let Some(error) = visitor.first_error {
        return Err(error);
    }
    Ok(visitor.calls)
}

/// Discovers and validates all static worker call sites in `source`.
///
/// # Errors
///
/// Returns [`StaticWorkerError`] on invalid worker targets or disallowed captures.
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

#[derive(Clone, Debug)]
enum ImportBindingKind {
    Named { imported: String },
    Default,
    Namespace,
}

#[derive(Clone, Debug)]
struct TopLevelImportBinding {
    order_index: usize,
    module_specifier: String,
    local_name: String,
    kind: ImportBindingKind,
    is_type_only: bool,
}

fn collect_top_level_imports(program: &Program<'_>) -> HashMap<SymbolId, TopLevelImportBinding> {
    let mut bindings = HashMap::new();
    let mut order_index = 0usize;
    for statement in &program.body {
        let Statement::ImportDeclaration(import_declaration) = statement else {
            continue;
        };
        let Some(module_specifier) = import_declaration.source.value.as_str() else {
            continue;
        };
        let Some(specifiers) = &import_declaration.specifiers else {
            continue;
        };
        let declaration_is_type = import_declaration.import_kind.is_type();
        for specifier in specifiers {
            match specifier {
                ImportDeclarationSpecifier::ImportSpecifier(named) => {
                    if let Some(symbol_id) = named.local.symbol_id.get() {
                        bindings.insert(
                            symbol_id,
                            TopLevelImportBinding {
                                order_index,
                                module_specifier: module_specifier.to_owned(),
                                local_name: named.local.name.as_str().to_owned(),
                                kind: ImportBindingKind::Named {
                                    imported: named.imported.name().as_str().to_owned(),
                                },
                                is_type_only: declaration_is_type || named.import_kind.is_type(),
                            },
                        );
                        order_index += 1;
                    }
                }
                ImportDeclarationSpecifier::ImportDefaultSpecifier(default_specifier) => {
                    if let Some(symbol_id) = default_specifier.local.symbol_id.get() {
                        bindings.insert(
                            symbol_id,
                            TopLevelImportBinding {
                                order_index,
                                module_specifier: module_specifier.to_owned(),
                                local_name: default_specifier.local.name.as_str().to_owned(),
                                kind: ImportBindingKind::Default,
                                is_type_only: declaration_is_type,
                            },
                        );
                        order_index += 1;
                    }
                }
                ImportDeclarationSpecifier::ImportNamespaceSpecifier(namespace_specifier) => {
                    if let Some(symbol_id) = namespace_specifier.local.symbol_id.get() {
                        bindings.insert(
                            symbol_id,
                            TopLevelImportBinding {
                                order_index,
                                module_specifier: module_specifier.to_owned(),
                                local_name: namespace_specifier.local.name.as_str().to_owned(),
                                kind: ImportBindingKind::Namespace,
                                is_type_only: declaration_is_type,
                            },
                        );
                        order_index += 1;
                    }
                }
            }
        }
    }
    bindings
}

struct WorkerCallVisitor<'a> {
    source: &'a str,
    scoping: Option<&'a Scoping>,
    top_level_imports: &'a HashMap<SymbolId, TopLevelImportBinding>,
    spawn_module_bindings: Vec<String>,
    fork_module_bindings: Vec<String>,
    spawn_function_bindings: Vec<String>,
    fork_function_bindings: Vec<String>,
    calls: Vec<WorkerCallSite>,
    first_error: Option<StaticWorkerError>,
}

impl WorkerCallVisitor<'_> {
    fn record_error(&mut self, message: impl Into<String>) {
        if self.first_error.is_none() {
            self.first_error = Some(StaticWorkerError {
                message: message.into(),
            });
        }
    }

    fn inspect_call(&mut self, call: &CallExpression<'_>) {
        let Expression::Identifier(identifier) = &call.callee else {
            return;
        };
        let callee = identifier.name.as_str();
        if self.spawn_module_bindings.iter().any(|b| b == callee) {
            self.inspect_module_call(call, "spawnModule");
        } else if self.fork_module_bindings.iter().any(|b| b == callee) {
            self.inspect_module_call(call, "forkModule");
        } else if self.spawn_function_bindings.iter().any(|b| b == callee) {
            self.inspect_function_call(call, "spawnFunction");
        } else if self.fork_function_bindings.iter().any(|b| b == callee) {
            self.inspect_function_call(call, "forkFunction");
        }
    }

    fn inspect_module_call(&mut self, call: &CallExpression<'_>, callee_name: &'static str) {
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
                argument_span_start: start,
                argument_span_end: end,
                kind: WorkerCallKind::Module {
                    specifier: specifier.to_owned(),
                },
                callee_name,
            });
        }
    }

    fn inspect_function_call(&mut self, call: &CallExpression<'_>, callee_name: &'static str) {
        let Some(first_argument) = call.arguments.first() else {
            self.record_error(format!(
                "{callee_name}() requires an inline zero-argument function as its first argument"
            ));
            return;
        };
        let Some(scoping) = self.scoping else {
            return;
        };
        let (fn_span, fn_scope_id, initial_this_depth) = match first_argument {
            Argument::ArrowFunctionExpression(arrow) => {
                if !arrow.params.items.is_empty() || arrow.params.rest.is_some() {
                    self.record_error(format!(
                        "{callee_name}() entry function must take no parameters"
                    ));
                    return;
                }
                let Some(scope_id) = arrow.scope_id.get() else {
                    self.record_error(format!(
                        "{callee_name}() failed to resolve lexical scope for inline arrow function"
                    ));
                    return;
                };
                (arrow.span(), scope_id, 0usize)
            }
            Argument::FunctionExpression(function) => {
                if !function.params.items.is_empty() || function.params.rest.is_some() {
                    self.record_error(format!(
                        "{callee_name}() entry function must take no parameters"
                    ));
                    return;
                }
                let Some(scope_id) = function.scope_id.get() else {
                    self.record_error(format!(
                        "{callee_name}() failed to resolve lexical scope for inline function"
                    ));
                    return;
                };
                (function.span(), scope_id, 1usize)
            }
            _ => {
                self.record_error(format!(
                    "{callee_name}() requires an inline function expression or arrow function as its first argument"
                ));
                return;
            }
        };

        let mut capture_visitor = FunctionCaptureVisitor {
            callee_name,
            scoping,
            fn_scope_id,
            top_level_imports: self.top_level_imports,
            referenced_import_orders: BTreeSet::new(),
            nested_this_depth: initial_this_depth,
            first_error: None,
        };
        match first_argument {
            Argument::ArrowFunctionExpression(arrow) => {
                capture_visitor.visit_arrow_function_expression(arrow);
            }
            Argument::FunctionExpression(function) => {
                capture_visitor.visit_function(function, oxc_semantic::ScopeFlags::empty());
            }
            _ => {}
        }
        if let Some(error) = capture_visitor.first_error {
            self.record_error(error.message);
            return;
        }

        let start = usize::try_from(fn_span.start).unwrap_or(0);
        let end = usize::try_from(fn_span.end).unwrap_or(0);
        let Some(function_slice) = self.source.get(start..end) else {
            return;
        };

        let (synthetic_source, forwarded_value_locals, forwarded_type_locals) =
            synthesize_function_worker_source(
                self.top_level_imports,
                &capture_visitor.referenced_import_orders,
                function_slice,
            );
        self.calls.push(WorkerCallSite {
            argument_span_start: start,
            argument_span_end: end,
            kind: WorkerCallKind::Function {
                synthetic_source,
                forwarded_value_locals,
                forwarded_type_locals,
            },
            callee_name,
        });
    }
}

impl<'a> Visit<'a> for WorkerCallVisitor<'_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        self.inspect_call(call);
        walk::walk_call_expression(self, call);
    }
}

struct FunctionCaptureVisitor<'a> {
    callee_name: &'static str,
    scoping: &'a Scoping,
    fn_scope_id: ScopeId,
    top_level_imports: &'a HashMap<SymbolId, TopLevelImportBinding>,
    referenced_import_orders: BTreeSet<usize>,
    nested_this_depth: usize,
    first_error: Option<StaticWorkerError>,
}

impl FunctionCaptureVisitor<'_> {
    fn record_error(&mut self, message: impl Into<String>) {
        if self.first_error.is_none() {
            self.first_error = Some(StaticWorkerError {
                message: message.into(),
            });
        }
    }
}

impl<'a> Visit<'a> for FunctionCaptureVisitor<'_> {
    fn visit_identifier_reference(&mut self, identifier: &IdentifierReference<'a>) {
        if let Some(reference_id) = identifier.reference_id.get()
            && let Some(symbol_id) = self.scoping.get_reference(reference_id).symbol_id()
        {
            let declaration_scope = self.scoping.symbol_scope_id(symbol_id);
            let is_local_to_worker = self
                .scoping
                .scope_ancestors(declaration_scope)
                .any(|scope_id| scope_id == self.fn_scope_id);
            if !is_local_to_worker {
                if let Some(import_binding) = self.top_level_imports.get(&symbol_id) {
                    self.referenced_import_orders
                        .insert(import_binding.order_index);
                } else {
                    self.record_error(format!(
                        "{}() cannot capture lexical binding `{}`; import it from a module or pass data via postMessage()",
                        self.callee_name, identifier.name
                    ));
                }
            }
        }
        walk::walk_identifier_reference(self, identifier);
    }

    fn visit_this_expression(&mut self, this_expression: &ThisExpression) {
        if self.nested_this_depth == 0 {
            self.record_error(format!(
                "{}() cannot capture outer `this`",
                self.callee_name
            ));
        }
        walk::walk_this_expression(self, this_expression);
    }

    fn visit_function(&mut self, function: &Function<'a>, flags: oxc_semantic::ScopeFlags) {
        self.nested_this_depth += 1;
        walk::walk_function(self, function, flags);
        self.nested_this_depth -= 1;
    }

    fn visit_class(&mut self, class: &Class<'a>) {
        self.nested_this_depth += 1;
        walk::walk_class(self, class);
        self.nested_this_depth -= 1;
    }
}

fn synthesize_function_worker_source(
    top_level_imports: &HashMap<SymbolId, TopLevelImportBinding>,
    referenced_orders: &BTreeSet<usize>,
    function_slice: &str,
) -> (String, Vec<String>, Vec<String>) {
    let mut ordered_bindings: Vec<&TopLevelImportBinding> = top_level_imports
        .values()
        .filter(|binding| referenced_orders.contains(&binding.order_index))
        .collect();
    ordered_bindings.sort_by_key(|binding| binding.order_index);

    let mut output = String::new();
    let mut forwarded_value_locals = Vec::new();
    let mut forwarded_type_locals = Vec::new();
    for binding in ordered_bindings {
        if binding.is_type_only {
            forwarded_type_locals.push(binding.local_name.clone());
        } else {
            forwarded_value_locals.push(binding.local_name.clone());
        }
        let type_prefix = if binding.is_type_only { "type " } else { "" };
        let specifier = serde_json::to_string(&binding.module_specifier)
            .unwrap_or_else(|_| format!("\"{}\"", binding.module_specifier));
        match &binding.kind {
            ImportBindingKind::Named { imported } => {
                if imported == &binding.local_name {
                    let _ = writeln!(
                        output,
                        "import {type_prefix}{{ {imported} }} from {specifier};"
                    );
                } else {
                    let _ = writeln!(
                        output,
                        "import {type_prefix}{{ {imported} as {} }} from {specifier};",
                        binding.local_name
                    );
                }
            }
            ImportBindingKind::Default => {
                let _ = writeln!(
                    output,
                    "import {type_prefix}{} from {specifier};",
                    binding.local_name
                );
            }
            ImportBindingKind::Namespace => {
                let _ = writeln!(
                    output,
                    "import {type_prefix}* as {} from {specifier};",
                    binding.local_name
                );
            }
        }
    }
    output.push_str("const __ttunlov_worker_entry = ");
    output.push_str(function_slice);
    output.push_str(";\nawait __ttunlov_worker_entry();\nexport {};\n");
    (output, forwarded_value_locals, forwarded_type_locals)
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
