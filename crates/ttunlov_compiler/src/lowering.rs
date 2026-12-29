//! Stage 2 JavaScript syntax lowering helpers for Static Hermes compatibility.
//!
//! Lowers untagged JavaScript template literals (`` `a${x}b` ``) into standard string
//! concatenation (`("a" + String(x) + "b")`) so `shermes` does not emit runtime calls to
//! `HermesInternal.concat` (which is deleted from `globalThis`).

use std::path::Path;

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    ArrowFunctionExpression, AssignmentTarget, AwaitExpression, BindingPattern, BreakStatement,
    ContinueStatement, DoWhileStatement, Expression, ForInStatement, ForOfStatement, ForStatement,
    ForStatementInit, ForStatementLeft, Function, IdentifierReference, ReturnStatement, Statement,
    TemplateLiteral, UpdateExpression, VariableDeclaration, VariableDeclarationKind,
    WhileStatement, YieldExpression,
};
use oxc_ast_visit::{Visit, walk};
use oxc_codegen::Codegen;
use oxc_isolated_declarations::{IsolatedDeclarations, IsolatedDeclarationsOptions};
use oxc_parser::Parser;
use oxc_semantic::SemanticBuilder;
use oxc_span::{GetSpan, SourceType};
use oxc_transformer::{HelperLoaderMode, HelperLoaderOptions, TransformOptions, Transformer};

/// Virtual module prefix emitted by `oxc_transformer` in [`HelperLoaderMode::Runtime`].
pub(crate) const OXC_RUNTIME_HELPER_PREFIX: &str = "@oxc-project/runtime/helpers/";

/// Resolves an OXC runtime helper specifier (`@oxc-project/runtime/helpers/<name>`) to its
/// self-contained, Static-Hermes-compatible ES module source.
#[must_use]
pub(crate) fn resolve_oxc_runtime_helper(specifier: &str) -> Option<&'static str> {
    let helper_name = specifier.strip_prefix(OXC_RUNTIME_HELPER_PREFIX)?;
    match helper_name {
        "OverloadYield" => Some(OXC_HELPER_OVERLOAD_YIELD_JS),
        "awaitAsyncGenerator" => Some(OXC_HELPER_AWAIT_ASYNC_GENERATOR_JS),
        "wrapAsyncGenerator" => Some(OXC_HELPER_WRAP_ASYNC_GENERATOR_JS),
        "asyncGeneratorDelegate" => Some(OXC_HELPER_ASYNC_GENERATOR_DELEGATE_JS),
        "asyncIterator" => Some(OXC_HELPER_ASYNC_ITERATOR_JS),
        "usingCtx" => Some(OXC_HELPER_USING_CTX_JS),
        _ => None,
    }
}

const OXC_HELPER_OVERLOAD_YIELD_JS: &str = r"export default function OverloadYield(value, kind) {
  this.v = value;
  this.k = kind;
}
";

const OXC_HELPER_AWAIT_ASYNC_GENERATOR_JS: &str = r#"import OverloadYield from "@oxc-project/runtime/helpers/OverloadYield";

export default function awaitAsyncGenerator(value) {
  return new OverloadYield(value, 0);
}
"#;

const OXC_HELPER_WRAP_ASYNC_GENERATOR_JS: &str = r#"import OverloadYield from "@oxc-project/runtime/helpers/OverloadYield";

function AsyncGenerator(generator) {
  var front;
  var back;

  function resume(key, argument) {
    try {
      var result = generator[key](argument);
      var value = result.value;
      var overloaded = value instanceof OverloadYield;
      Promise.resolve(overloaded ? value.v : value).then(
        function (resolved) {
          if (overloaded) {
            var nextKey = key === "return" ? "return" : "next";
            if (!value.k || resolved.done) {
              return resume(nextKey, resolved);
            }
            resolved = generator[nextKey](resolved).value;
          }
          settle(result.done ? "return" : "normal", resolved);
        },
        function (thrownError) {
          resume("throw", thrownError);
        }
      );
    } catch (thrownError) {
      settle("throw", thrownError);
    }
  }

  function settle(type, value) {
    switch (type) {
      case "return":
        front.resolve({ value: value, done: true });
        break;
      case "throw":
        front.reject(value);
        break;
      default:
        front.resolve({ value: value, done: false });
        break;
    }
    front = front.next;
    if (front) {
      resume(front.key, front.arg);
    } else {
      back = null;
    }
  }

  this._invoke = function (key, argument) {
    return new Promise(function (resolve, reject) {
      var request = { key: key, arg: argument, resolve: resolve, reject: reject, next: null };
      if (back) {
        back = back.next = request;
      } else {
        front = back = request;
        resume(key, argument);
      }
    });
  };

  if (typeof generator.return !== "function") {
    this.return = undefined;
  }
}

AsyncGenerator.prototype[Symbol.asyncIterator] = function () {
  return this;
};
AsyncGenerator.prototype.next = function (argument) {
  return this._invoke("next", argument);
};
AsyncGenerator.prototype.throw = function (argument) {
  return this._invoke("throw", argument);
};
AsyncGenerator.prototype.return = function (argument) {
  return this._invoke("return", argument);
};

export default function wrapAsyncGenerator(generatorFunction) {
  return function () {
    return new AsyncGenerator(generatorFunction.apply(this, arguments));
  };
}
"#;

const OXC_HELPER_ASYNC_GENERATOR_DELEGATE_JS: &str = r#"import OverloadYield from "@oxc-project/runtime/helpers/OverloadYield";

export default function asyncGeneratorDelegate(inner) {
  var iterator = {};
  var waiting = false;

  function pump(key, value) {
    waiting = true;
    value = new Promise(function (resolve) {
      resolve(inner[key](value));
    });
    return {
      done: false,
      value: new OverloadYield(value, 1)
    };
  }

  iterator[Symbol.iterator] = function () {
    return this;
  };
  iterator.next = function (value) {
    if (waiting) {
      waiting = false;
      return value;
    }
    return pump("next", value);
  };
  if (typeof inner.throw === "function") {
    iterator.throw = function (value) {
      if (waiting) {
        waiting = false;
        throw value;
      }
      return pump("throw", value);
    };
  }
  if (typeof inner.return === "function") {
    iterator.return = function (value) {
      if (waiting) {
        waiting = false;
        return value;
      }
      return pump("return", value);
    };
  }
  return iterator;
}
"#;

const OXC_HELPER_ASYNC_ITERATOR_JS: &str = r#"function AsyncFromSyncIterator(iterator) {
  function continuation(result) {
    if (Object(result) !== result) {
      return Promise.reject(new TypeError(String(result) + " is not an object."));
    }
    var done = result.done;
    return Promise.resolve(result.value).then(function (value) {
      return { value: value, done: done };
    });
  }

  return {
    next: function (value) {
      return Promise.resolve(iterator.next(value)).then(continuation);
    },
    throw: function (value) {
      if (typeof iterator.throw !== "function") {
        return Promise.reject(value);
      }
      return Promise.resolve(iterator.throw(value)).then(continuation);
    },
    return: function (value) {
      if (typeof iterator.return !== "function") {
        return Promise.resolve({ value: value, done: true });
      }
      return Promise.resolve(iterator.return(value)).then(continuation);
    }
  };
}

export default function asyncIterator(iterable) {
  if (iterable != null) {
    var method = iterable[Symbol.asyncIterator];
    if (method != null) {
      return method.call(iterable);
    }
    method = iterable[Symbol.iterator];
    if (method != null) {
      return AsyncFromSyncIterator(method.call(iterable));
    }
  }
  throw new TypeError("Object is not async iterable");
}
"#;

const OXC_HELPER_USING_CTX_JS: &str = r#"export default function usingCtx() {
  var EMPTY = {};
  var stack = [];
  var isAsync = false;
  var context = {
    e: EMPTY,
    u: function (value) {
      if (value === null || value === undefined) {
        return value;
      }
      if (typeof value !== "object" && typeof value !== "function") {
        throw new TypeError("using declarations can only be used with objects, functions, null, or undefined.");
      }
      var dispose = value[Symbol.dispose];
      if (typeof dispose !== "function") {
        throw new TypeError("Object is not disposable.");
      }
      stack.push({ v: value, d: dispose, a: false });
      return value;
    },
    a: function (value) {
      isAsync = true;
      if (value === null || value === undefined) {
        stack.push({ v: undefined, d: undefined, a: true });
        return value;
      }
      if (typeof value !== "object" && typeof value !== "function") {
        throw new TypeError("await using declarations can only be used with objects, functions, null, or undefined.");
      }
      var dispose = value[Symbol.asyncDispose];
      if (dispose === null || dispose === undefined) {
        var syncDispose = value[Symbol.dispose];
        if (typeof syncDispose !== "function") {
          throw new TypeError("Object is not async disposable.");
        }
        dispose = function () {
          return Promise.resolve(syncDispose.call(this));
        };
      } else if (typeof dispose !== "function") {
        throw new TypeError("Object is not async disposable.");
      }
      stack.push({ v: value, d: dispose, a: true });
      return value;
    },
    d: function () {
      var err = context.e;
      var hasErr = err !== EMPTY;
      function combineError(nextErr) {
        if (hasErr) {
          err = new SuppressedError(nextErr, err, "An error was suppressed during disposal.");
        } else {
          err = nextErr;
          hasErr = true;
        }
      }
      if (!isAsync) {
        while (stack.length > 0) {
          var entry = stack.pop();
          try {
            if (entry.d) {
              entry.d.call(entry.v);
            }
          } catch (disposeErr) {
            combineError(disposeErr);
          }
        }
        if (hasErr) {
          throw err;
        }
        return;
      }
      function next() {
        if (stack.length === 0) {
          return hasErr ? Promise.reject(err) : Promise.resolve();
        }
        var entry = stack.pop();
        try {
          var result = entry.d ? entry.d.call(entry.v) : undefined;
          return Promise.resolve(result).then(next, function (disposeErr) {
            combineError(disposeErr);
            return next();
          });
        } catch (disposeErr) {
          combineError(disposeErr);
          return next();
        }
      }
      return next();
    }
  };
  return context;
}
"#;

struct HermesUnsupportedSyntaxDetector {
    found: bool,
}

impl<'a> Visit<'a> for HermesUnsupportedSyntaxDetector {
    fn visit_function(&mut self, func: &Function<'a>, flags: oxc_semantic::ScopeFlags) {
        if func.r#async && func.generator {
            self.found = true;
            return;
        }
        walk::walk_function(self, func, flags);
    }

    fn visit_for_of_statement(&mut self, stmt: &ForOfStatement<'a>) {
        if stmt.r#await {
            self.found = true;
            return;
        }
        walk::walk_for_of_statement(self, stmt);
    }

    fn visit_variable_declaration(&mut self, decl: &VariableDeclaration<'a>) {
        if matches!(
            decl.kind,
            VariableDeclarationKind::Using | VariableDeclarationKind::AwaitUsing
        ) {
            self.found = true;
            return;
        }
        walk::walk_variable_declaration(self, decl);
    }
}

fn hermes_lowering_transform_options() -> TransformOptions {
    let mut options = TransformOptions::default();
    options.env.es2018.async_generator_functions = true;
    options.env.es2026.explicit_resource_management = true;
    options.helper_loader = HelperLoaderOptions {
        mode: HelperLoaderMode::Runtime,
        ..HelperLoaderOptions::default()
    };
    options
}

/// Lowers ES syntax that Static Hermes does not natively support (`async function*`,
/// `for await`, `using`, `await using`) via `oxc_transformer` in [`HelperLoaderMode::Runtime`].
///
/// Returns `None` when `source` contains none of those constructs so callers can skip
/// re-emitting untouched modules and preserve original source maps.
#[must_use]
pub(crate) fn lower_hermes_unsupported_syntax(filename: &str, source: &str) -> Option<String> {
    if !source.contains("async") && !source.contains("using") {
        return None;
    }

    let allocator = Allocator::default();
    let source_type =
        SourceType::from_path(Path::new(filename)).unwrap_or_else(|_| SourceType::mjs());
    let mut parsed = Parser::new(&allocator, source, source_type).parse();
    if !parsed.diagnostics.is_empty() {
        return None;
    }

    let mut detector = HermesUnsupportedSyntaxDetector { found: false };
    detector.visit_program(&parsed.program);
    if !detector.found {
        return None;
    }

    let scoping = SemanticBuilder::new()
        .build(&parsed.program)
        .semantic
        .into_scoping();
    let options = hermes_lowering_transform_options();
    let _ = Transformer::new(&allocator, Path::new(filename), &options)
        .build_with_scoping(scoping, &mut parsed.program);
    Some(Codegen::new().build(&parsed.program).code)
}

/// Emits a `.d.ts` declaration string for a TypeScript module using OXC isolated declarations
/// without running type-checking.
///
/// # Errors
///
/// Returns an error string if parsing or isolated declarations emit fails.
pub(crate) fn emit_isolated_declarations(
    source_path: &Path,
    source_text: &str,
) -> Result<String, String> {
    let source_type = SourceType::from_path(source_path).unwrap_or_else(|_| SourceType::ts());
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source_text, source_type).parse();
    if !parsed.diagnostics.is_empty() {
        let messages = parsed
            .diagnostics
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        return Err(format!(
            "failed to parse '{}':\n{messages}",
            source_path.display()
        ));
    }
    let transformed = IsolatedDeclarations::new(
        &allocator,
        IsolatedDeclarationsOptions {
            strip_internal: true,
        },
    )
    .build(&parsed.program);
    if !transformed.diagnostics.is_empty() {
        let messages = transformed
            .diagnostics
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        return Err(format!(
            "isolated declarations failed for '{}':\n{messages}",
            source_path.display()
        ));
    }
    Ok(Codegen::new().build(&transformed.program).code)
}

/// Transpiles an embedded TypeScript `stdlib/` module into ES2021-compatible JavaScript with
/// TypeScript types stripped, untagged template literals lowered, and per-iteration lexical
/// loop closures lowered for `shermes -lean`.
#[must_use]
pub(crate) fn transpile_stdlib_ts(virtual_filename: &str, ts_source: &str) -> String {
    let allocator = Allocator::default();
    let source_type = SourceType::ts();
    let mut parsed = Parser::new(&allocator, ts_source, source_type).parse();
    let scoping = SemanticBuilder::new()
        .build(&parsed.program)
        .semantic
        .into_scoping();
    let mut options = hermes_lowering_transform_options();
    options.typescript.only_remove_type_imports = false;
    let _ = Transformer::new(&allocator, Path::new(virtual_filename), &options)
        .build_with_scoping(scoping, &mut parsed.program);
    let generated = Codegen::new().build(&parsed.program).code;
    let templates_lowered = lower_template_literals(&generated);
    lower_loop_lexical_closures(&templates_lowered)
}

/// Generates an ambient `declare module "<module_specifier>" { ... }` declaration from a
/// TypeScript `stdlib/` source module using OXC's isolated declarations emitter.
///
/// # Panics
///
/// Panics if the embedded `stdlib/` TypeScript source fails to parse or violates TypeScript
/// isolated declarations rules.
#[must_use]
pub(crate) fn generate_ambient_module_dts(module_specifier: &str, ts_source: &str) -> String {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, ts_source, SourceType::ts()).parse();
    assert!(
        parsed.diagnostics.is_empty(),
        "failed to parse embedded stdlib module `{module_specifier}` for .d.ts generation: {:?}",
        parsed.diagnostics
    );
    let transformed = IsolatedDeclarations::new(
        &allocator,
        IsolatedDeclarationsOptions {
            strip_internal: false,
        },
    )
    .build(&parsed.program);
    assert!(
        transformed.diagnostics.is_empty(),
        "isolated declarations failed for embedded stdlib module `{module_specifier}`:\n{}",
        transformed
            .diagnostics
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join("\n")
    );
    let raw_declarations = Codegen::new().build(&transformed.program).code;
    let mut output = String::with_capacity(raw_declarations.len() + module_specifier.len() + 32);
    output.push_str("declare module \"");
    output.push_str(module_specifier);
    output.push_str("\" {\n");
    for line in raw_declarations.lines() {
        let stripped = line
            .strip_prefix("export declare ")
            .map(|rest| format!("export {rest}"))
            .or_else(|| line.strip_prefix("declare ").map(str::to_owned));
        let normalized = stripped.as_deref().unwrap_or(line);
        if !normalized.is_empty() {
            output.push_str("  ");
            output.push_str(normalized);
        }
        output.push('\n');
    }
    output.push_str("}\n");
    output
}

/// Lowers `for`, `for-of`, `for-in`, `while`, and `do-while` loops whose bodies create closures
/// so each iteration executes inside a fresh arrow-function call frame.
///
/// Static Hermes (`shermes`) currently allocates `let`/`const` loop bindings in a single mutable
/// function-frame slot rather than a fresh per-iteration lexical environment, causing closures
/// created inside `for (const key of keys)` or `for (let i = 0; ...)` to observe the final
/// iteration's value. Wrapping the loop body in `((param1, ...) => { ... })(param1, ...)`
/// guarantees ES2015 per-iteration closure semantics while preserving lexical `this`.
#[must_use]
pub fn lower_loop_lexical_closures(source: &str) -> String {
    if !source.contains("for") && !source.contains("while") {
        return source.to_owned();
    }
    let mut current = source.to_owned();
    // Iterate until fixed point to cleanly handle nested loops.
    for _ in 0..16 {
        let replacements = collect_innermost_loop_closure_replacements(&current);
        if replacements.is_empty() {
            break;
        }
        let mut changed = false;
        for (start, end, replacement) in replacements.into_iter().rev() {
            if start <= end && end <= current.len() && current[start..end] != replacement {
                current.replace_range(start..end, &replacement);
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
    current
}

/// Lowers all untagged template literals in `source` into ES5-compatible string
/// concatenation expressions in a single OXC parse pass, handling nested template
/// literals recursively.
#[must_use]
pub fn lower_template_literals(source: &str) -> String {
    if !source.contains('`') {
        return source.to_owned();
    }
    let replacements = collect_outermost_template_replacements(source);
    if replacements.is_empty() {
        return source.to_owned();
    }
    apply_span_replacements(source, 0, replacements)
}

fn apply_span_replacements(
    slice: &str,
    base_offset: usize,
    replacements: Vec<(usize, usize, String)>,
) -> String {
    let mut output = String::with_capacity(slice.len());
    let mut cursor = 0usize;
    for (start, end, replacement) in replacements {
        let relative_start = start.saturating_sub(base_offset);
        let relative_end = end.saturating_sub(base_offset);
        if relative_start >= cursor && relative_end <= slice.len() {
            output.push_str(&slice[cursor..relative_start]);
            output.push_str(&replacement);
            cursor = relative_end;
        }
    }
    output.push_str(&slice[cursor..]);
    output
}

struct TemplateCollector<'source> {
    source: &'source str,
    replacements: Vec<(usize, usize, String)>,
}

impl<'a> Visit<'a> for TemplateCollector<'_> {
    fn visit_expression(&mut self, expr: &Expression<'a>) {
        if let Expression::TaggedTemplateExpression(_) = expr {
            // Do not rewrite tagged template literals; walk their inner expressions only.
            walk::walk_expression(self, expr);
            return;
        }
        if let Expression::TemplateLiteral(tpl) = expr {
            let start = usize::try_from(tpl.span.start).unwrap_or(0);
            let end = usize::try_from(tpl.span.end).unwrap_or(0);
            if start < end && end <= self.source.len() {
                let replacement = format_template_as_concat(self.source, tpl);
                self.replacements.push((start, end, replacement));
                // Do not descend into nested templates in this pass; the outer loop handles them.
                return;
            }
        }
        walk::walk_expression(self, expr);
    }
}

fn collect_outermost_template_replacements(source: &str) -> Vec<(usize, usize, String)> {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source, SourceType::mjs()).parse();
    let mut collector = TemplateCollector {
        source,
        replacements: Vec::new(),
    };
    collector.visit_program(&parsed.program);
    collector.replacements.sort_by_key(|(start, _, _)| *start);
    collector.replacements
}

fn format_template_as_concat(source: &str, tpl: &TemplateLiteral<'_>) -> String {
    let mut parts: Vec<String> = Vec::new();
    for (quasi_index, quasi) in tpl.quasis.iter().enumerate() {
        let cooked = quasi
            .value
            .cooked
            .as_ref()
            .and_then(|cooked_str| cooked_str.as_str())
            .unwrap_or(quasi.value.raw.as_str());
        if !cooked.is_empty() || tpl.expressions.is_empty() {
            parts.push(js_string_literal(cooked));
        }
        if let Some(expression) = tpl.expressions.get(quasi_index) {
            let span = expression.span();
            let start = usize::try_from(span.start).unwrap_or(0);
            let end = usize::try_from(span.end).unwrap_or(0);
            if start < end && end <= source.len() {
                let mut nested_collector = TemplateCollector {
                    source,
                    replacements: Vec::new(),
                };
                nested_collector.visit_expression(expression);
                let expression_slice = &source[start..end];
                if nested_collector.replacements.is_empty() {
                    parts.push(format!("String({expression_slice})"));
                } else {
                    nested_collector
                        .replacements
                        .sort_by_key(|(nested_start, _, _)| *nested_start);
                    let lowered_expression = apply_span_replacements(
                        expression_slice,
                        start,
                        nested_collector.replacements,
                    );
                    parts.push(format!("String({lowered_expression})"));
                }
            }
        }
    }

    if parts.is_empty() {
        return "\"\"".to_owned();
    }
    if parts.len() == 1 {
        return parts
            .into_iter()
            .next()
            .unwrap_or_else(|| "\"\"".to_owned());
    }
    format!("({})", parts.join(" + "))
}

fn js_string_literal(input: &str) -> String {
    let mut quoted = String::with_capacity(input.len() + 2);
    quoted.push('"');
    for character in input.chars() {
        match character {
            '\\' => quoted.push_str("\\\\"),
            '"' => quoted.push_str("\\\""),
            '\n' => quoted.push_str("\\n"),
            '\r' => quoted.push_str("\\r"),
            '\t' => quoted.push_str("\\t"),
            '\u{2028}' => quoted.push_str("\\u2028"),
            '\u{2029}' => quoted.push_str("\\u2029"),
            other => quoted.push(other),
        }
    }
    quoted.push('"');
    quoted
}

#[derive(Clone, Copy, Default)]
struct LoopAnalysisFlags(u8);

impl LoopAnalysisFlags {
    const HAS_CLOSURE: Self = Self(1 << 0);
    const HAS_AWAIT: Self = Self(1 << 1);
    const HAS_DISQUALIFYING_CONTROL_FLOW: Self = Self(1 << 2);
    const MUTATES_HEADER_BINDING: Self = Self(1 << 3);
    const HAS_INNER_UNLOWERED_LOOP: Self = Self(1 << 4);

    const fn contains(self, flag: Self) -> bool {
        (self.0 & flag.0) != 0
    }

    const fn insert(&mut self, flag: Self) {
        self.0 |= flag.0;
    }
}

struct LoopBodyAnalysis<'bindings> {
    header_bindings: &'bindings [String],
    flags: LoopAnalysisFlags,
    nested_function_depth: usize,
}

impl<'a> Visit<'a> for LoopBodyAnalysis<'_> {
    fn visit_function(&mut self, func: &Function<'a>, flags: oxc_semantic::ScopeFlags) {
        self.flags.insert(LoopAnalysisFlags::HAS_CLOSURE);
        self.nested_function_depth += 1;
        walk::walk_function(self, func, flags);
        self.nested_function_depth -= 1;
    }

    fn visit_arrow_function_expression(&mut self, arrow: &ArrowFunctionExpression<'a>) {
        self.flags.insert(LoopAnalysisFlags::HAS_CLOSURE);
        self.nested_function_depth += 1;
        walk::walk_arrow_function_expression(self, arrow);
        self.nested_function_depth -= 1;
    }

    fn visit_await_expression(&mut self, expr: &AwaitExpression<'a>) {
        if self.nested_function_depth == 0 {
            self.flags.insert(LoopAnalysisFlags::HAS_AWAIT);
        }
        walk::walk_await_expression(self, expr);
    }

    fn visit_yield_expression(&mut self, expr: &YieldExpression<'a>) {
        if self.nested_function_depth == 0 {
            self.flags
                .insert(LoopAnalysisFlags::HAS_DISQUALIFYING_CONTROL_FLOW);
        }
        walk::walk_yield_expression(self, expr);
    }

    fn visit_break_statement(&mut self, stmt: &BreakStatement<'a>) {
        if self.nested_function_depth == 0 {
            self.flags
                .insert(LoopAnalysisFlags::HAS_DISQUALIFYING_CONTROL_FLOW);
        }
        walk::walk_break_statement(self, stmt);
    }

    fn visit_continue_statement(&mut self, stmt: &ContinueStatement<'a>) {
        if self.nested_function_depth == 0 {
            self.flags
                .insert(LoopAnalysisFlags::HAS_DISQUALIFYING_CONTROL_FLOW);
        }
        walk::walk_continue_statement(self, stmt);
    }

    fn visit_return_statement(&mut self, stmt: &ReturnStatement<'a>) {
        if self.nested_function_depth == 0 {
            self.flags
                .insert(LoopAnalysisFlags::HAS_DISQUALIFYING_CONTROL_FLOW);
        }
        walk::walk_return_statement(self, stmt);
    }

    fn visit_identifier_reference(&mut self, ident: &IdentifierReference<'a>) {
        if self.nested_function_depth == 0 && ident.name.as_str() == "arguments" {
            self.flags
                .insert(LoopAnalysisFlags::HAS_DISQUALIFYING_CONTROL_FLOW);
        }
    }

    fn visit_assignment_target(&mut self, target: &AssignmentTarget<'a>) {
        if self.nested_function_depth == 0
            && let AssignmentTarget::AssignmentTargetIdentifier(ident) = target
            && self
                .header_bindings
                .iter()
                .any(|name| name == ident.name.as_str())
        {
            self.flags.insert(LoopAnalysisFlags::MUTATES_HEADER_BINDING);
        }
        walk::walk_assignment_target(self, target);
    }

    fn visit_update_expression(&mut self, expr: &UpdateExpression<'a>) {
        if self.nested_function_depth == 0
            && let oxc_ast::ast::SimpleAssignmentTarget::AssignmentTargetIdentifier(ident) =
                &expr.argument
            && self
                .header_bindings
                .iter()
                .any(|name| name == ident.name.as_str())
        {
            self.flags.insert(LoopAnalysisFlags::MUTATES_HEADER_BINDING);
        }
        walk::walk_update_expression(self, expr);
    }

    fn visit_for_statement(&mut self, stmt: &ForStatement<'a>) {
        if self.nested_function_depth == 0 && !is_already_lowered_body(&stmt.body) {
            self.flags
                .insert(LoopAnalysisFlags::HAS_INNER_UNLOWERED_LOOP);
        }
        walk::walk_for_statement(self, stmt);
    }

    fn visit_for_of_statement(&mut self, stmt: &ForOfStatement<'a>) {
        if self.nested_function_depth == 0 && !is_already_lowered_body(&stmt.body) {
            self.flags
                .insert(LoopAnalysisFlags::HAS_INNER_UNLOWERED_LOOP);
        }
        walk::walk_for_of_statement(self, stmt);
    }

    fn visit_for_in_statement(&mut self, stmt: &ForInStatement<'a>) {
        if self.nested_function_depth == 0 && !is_already_lowered_body(&stmt.body) {
            self.flags
                .insert(LoopAnalysisFlags::HAS_INNER_UNLOWERED_LOOP);
        }
        walk::walk_for_in_statement(self, stmt);
    }
}

fn collect_binding_pattern_names(pattern: &BindingPattern<'_>, output: &mut Vec<String>) {
    match pattern {
        BindingPattern::BindingIdentifier(ident) => {
            let name = ident.name.to_string();
            if !output.contains(&name) {
                output.push(name);
            }
        }
        BindingPattern::ObjectPattern(obj) => {
            for prop in &obj.properties {
                collect_binding_pattern_names(&prop.value, output);
            }
            if let Some(rest) = &obj.rest {
                collect_binding_pattern_names(&rest.argument, output);
            }
        }
        BindingPattern::ArrayPattern(arr) => {
            for element in &arr.elements {
                if let Some(binding_pattern) = element.as_binding_pattern() {
                    collect_binding_pattern_names(binding_pattern, output);
                }
            }
            if let Some(rest) = &arr.rest {
                collect_binding_pattern_names(&rest.argument, output);
            }
        }
        BindingPattern::AssignmentPattern(assign) => {
            collect_binding_pattern_names(&assign.left, output);
        }
    }
}

fn collect_declaration_lexical_bindings(declaration: &VariableDeclaration<'_>) -> Vec<String> {
    let mut names = Vec::new();
    if matches!(
        declaration.kind,
        VariableDeclarationKind::Let | VariableDeclarationKind::Const
    ) {
        for declarator in &declaration.declarations {
            collect_binding_pattern_names(&declarator.id, &mut names);
        }
    }
    names
}

fn is_already_lowered_body(body: &Statement<'_>) -> bool {
    let Statement::BlockStatement(block) = body else {
        return false;
    };
    if block.body.len() != 1 {
        return false;
    }
    let Some(Statement::ExpressionStatement(expr_stmt)) = block.body.first() else {
        return false;
    };
    let unwrapped = match &expr_stmt.expression {
        Expression::AwaitExpression(await_expr) => &await_expr.argument,
        other => other,
    };
    let Expression::CallExpression(call) = unwrapped else {
        return false;
    };
    matches!(
        call.callee.without_parentheses(),
        Expression::ArrowFunctionExpression(_)
    )
}

struct LoopClosureCollector<'source> {
    source: &'source str,
    replacements: Vec<(usize, usize, String)>,
}

impl LoopClosureCollector<'_> {
    fn maybe_collect_loop_body(&mut self, body: &Statement<'_>, header_bindings: &[String]) {
        if is_already_lowered_body(body) {
            return;
        }
        let mut analysis = LoopBodyAnalysis {
            header_bindings,
            flags: LoopAnalysisFlags::default(),
            nested_function_depth: 0,
        };
        analysis.visit_statement(body);
        if !analysis.flags.contains(LoopAnalysisFlags::HAS_CLOSURE)
            || analysis
                .flags
                .contains(LoopAnalysisFlags::HAS_DISQUALIFYING_CONTROL_FLOW)
            || analysis
                .flags
                .contains(LoopAnalysisFlags::MUTATES_HEADER_BINDING)
            || analysis
                .flags
                .contains(LoopAnalysisFlags::HAS_INNER_UNLOWERED_LOOP)
        {
            return;
        }

        let span = body.span();
        let start = usize::try_from(span.start).unwrap_or(0);
        let end = usize::try_from(span.end).unwrap_or(0);
        if start >= end || end > self.source.len() {
            return;
        }

        let raw_body = &self.source[start..end];
        let inner_body = if matches!(body, Statement::BlockStatement(_)) {
            raw_body.to_owned()
        } else {
            format!("{{ {raw_body} }}")
        };
        let params = header_bindings.join(", ");
        let replacement = if analysis.flags.contains(LoopAnalysisFlags::HAS_AWAIT) {
            format!("{{ await (async ({params}) => {inner_body})({params}); }}")
        } else {
            format!("{{ (({params}) => {inner_body})({params}); }}")
        };
        self.replacements.push((start, end, replacement));
    }
}

impl<'a> Visit<'a> for LoopClosureCollector<'_> {
    fn visit_for_of_statement(&mut self, stmt: &ForOfStatement<'a>) {
        let before = self.replacements.len();
        walk::walk_statement(self, &stmt.body);
        if self.replacements.len() == before {
            let bindings = match &stmt.left {
                ForStatementLeft::VariableDeclaration(decl) => {
                    collect_declaration_lexical_bindings(decl)
                }
                _ => Vec::new(),
            };
            self.maybe_collect_loop_body(&stmt.body, &bindings);
        }
    }

    fn visit_for_in_statement(&mut self, stmt: &ForInStatement<'a>) {
        let before = self.replacements.len();
        walk::walk_statement(self, &stmt.body);
        if self.replacements.len() == before {
            let bindings = match &stmt.left {
                ForStatementLeft::VariableDeclaration(decl) => {
                    collect_declaration_lexical_bindings(decl)
                }
                _ => Vec::new(),
            };
            self.maybe_collect_loop_body(&stmt.body, &bindings);
        }
    }

    fn visit_for_statement(&mut self, stmt: &ForStatement<'a>) {
        let before = self.replacements.len();
        walk::walk_statement(self, &stmt.body);
        if self.replacements.len() == before {
            let bindings = match stmt.init.as_ref() {
                Some(ForStatementInit::VariableDeclaration(decl)) => {
                    collect_declaration_lexical_bindings(decl)
                }
                _ => Vec::new(),
            };
            self.maybe_collect_loop_body(&stmt.body, &bindings);
        }
    }

    fn visit_while_statement(&mut self, stmt: &WhileStatement<'a>) {
        let before = self.replacements.len();
        walk::walk_statement(self, &stmt.body);
        if self.replacements.len() == before {
            self.maybe_collect_loop_body(&stmt.body, &[]);
        }
    }

    fn visit_do_while_statement(&mut self, stmt: &DoWhileStatement<'a>) {
        let before = self.replacements.len();
        walk::walk_statement(self, &stmt.body);
        if self.replacements.len() == before {
            self.maybe_collect_loop_body(&stmt.body, &[]);
        }
    }
}

fn collect_innermost_loop_closure_replacements(source: &str) -> Vec<(usize, usize, String)> {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source, SourceType::mjs()).parse();
    let mut collector = LoopClosureCollector {
        source,
        replacements: Vec::new(),
    };
    collector.visit_program(&parsed.program);
    collector.replacements.sort_by_key(|(start, _, _)| *start);
    collector.replacements
}

#[cfg(test)]
#[path = "lowering_tests.rs"]
mod tests;
