//! OXC AST + `oxc_jsdoc` + Svelte 5 extractor populating [`ModuleDoc`] records.

use std::collections::HashMap;
use std::path::Path;

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    BindingPattern, Class, ClassElement, Comment, Declaration, ExportDefaultDeclaration,
    ExportDefaultDeclarationKind, ExportSpecifier, Expression, FormalParameters, Function,
    ObjectExpression, ObjectPropertyKind, PropertyKey, Statement, TSEnumDeclaration,
    TSInterfaceDeclaration, TSMethodSignature, TSNamespaceDeclarationBody, TSPropertySignature,
    TSSignature, TSType, TSTypeAnnotation, TSTypeName, TSTypeParameterDeclaration,
    VariableDeclaration, VariableDeclarationKind,
};
use oxc_jsdoc::JSDoc;
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType, Span};

use crate::model::{
    JsDocComment, JsDocParam, MemberDoc, MemberKind, ModuleDoc, ParameterDoc, ReleaseStage,
    SourceLocation, SymbolDoc, SymbolKind,
};

/// Explicit source language passed to [`extract_module_docs`].
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SourceLanguage {
    /// JavaScript module (`.js` / `.mjs`).
    JavaScript,
    /// JavaScript with JSX (`.jsx`).
    Jsx,
    /// TypeScript module (`.ts`).
    TypeScript,
    /// TypeScript declaration file (`.d.ts`).
    TypeScriptDeclaration,
    /// TypeScript with JSX (`.tsx`).
    Tsx,
    /// Svelte 5 component (`.svelte`).
    Svelte,
}

impl SourceLanguage {
    /// Parses a language identifier from `ttunlov:toolchain/symbols`.
    #[must_use]
    pub fn from_name(language: &str, is_declaration: bool) -> Option<Self> {
        match (language, is_declaration) {
            ("javascript", _) => Some(Self::JavaScript),
            ("jsx", _) => Some(Self::Jsx),
            ("typescript", true) => Some(Self::TypeScriptDeclaration),
            ("typescript", false) => Some(Self::TypeScript),
            ("tsx", _) => Some(Self::Tsx),
            ("svelte", _) => Some(Self::Svelte),
            _ => None,
        }
    }

    /// Infers the source language from a file path extension.
    #[must_use]
    pub fn from_path(path: &Path) -> Self {
        if path
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("svelte"))
        {
            return Self::Svelte;
        }
        let source_type = SourceType::from_path(path).unwrap_or_else(|_| SourceType::ts());
        if source_type.is_typescript_definition() {
            Self::TypeScriptDeclaration
        } else if source_type.is_typescript() {
            if source_type.is_jsx() {
                Self::Tsx
            } else {
                Self::TypeScript
            }
        } else if source_type.is_jsx() {
            Self::Jsx
        } else {
            Self::JavaScript
        }
    }

    /// Returns the synthetic filename used when no module path is supplied.
    #[must_use]
    pub const fn default_filename(self) -> &'static str {
        match self {
            Self::JavaScript => "input.js",
            Self::Jsx => "input.jsx",
            Self::TypeScript => "input.ts",
            Self::TypeScriptDeclaration => "input.d.ts",
            Self::Tsx => "input.tsx",
            Self::Svelte => "input.svelte",
        }
    }

    fn to_source_type(self) -> SourceType {
        SourceType::from_path(Path::new(self.default_filename()))
            .unwrap_or_else(|_| SourceType::ts())
    }
}

/// Extracts one or more public API module records from a TypeScript or Svelte 5 source file.
///
/// Declaration files containing `declare module "<specifier>"` blocks emit one [`ModuleDoc`] per
/// public module declaration using its specifier name. Other files default to their relative path
/// unless renamed via `@module <name>`.
///
/// # Errors
///
/// Returns a human-readable diagnostic string if the source file cannot be parsed.
pub fn extract_module_docs(
    relative_path: &str,
    language: SourceLanguage,
    source_text: &str,
) -> Result<Vec<ModuleDoc>, String> {
    if language == SourceLanguage::Svelte {
        return Ok(vec![crate::svelte_component::extract_svelte_module_doc(
            relative_path,
            source_text,
        )?]);
    }

    extract_typescript_module_docs(relative_path, language.to_source_type(), source_text)
}

pub(crate) fn extract_typescript_module_docs(
    relative_path: &str,
    source_type: SourceType,
    source_text: &str,
) -> Result<Vec<ModuleDoc>, String> {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source_text, source_type).parse();
    if let Some(first_error) = parsed.diagnostics.first() {
        return Err(format!("{relative_path}: {first_error}"));
    }

    let is_declaration_file = source_type.is_typescript_definition();
    let extractor = ModuleExtractor::new(
        relative_path,
        source_text,
        &parsed.program.comments,
        is_declaration_file,
    );
    Ok(extractor.extract_all(&parsed.program.body))
}

struct LineOffsets {
    line_starts: Vec<u32>,
}

impl LineOffsets {
    fn new(source_text: &str) -> Self {
        let mut line_starts = vec![0_u32];
        for (byte_index, byte_value) in source_text.bytes().enumerate() {
            if byte_value == b'\n' {
                let next_offset = u32::try_from(byte_index + 1).unwrap_or(u32::MAX);
                line_starts.push(next_offset);
            }
        }
        Self { line_starts }
    }

    fn location(&self, file: &str, byte_offset: u32) -> SourceLocation {
        let line_index = self
            .line_starts
            .partition_point(|&start| start <= byte_offset)
            .saturating_sub(1);
        let line_start = self.line_starts[line_index];
        SourceLocation {
            file: file.to_owned(),
            line: u32::try_from(line_index + 1).unwrap_or(u32::MAX),
            column: byte_offset.saturating_sub(line_start) + 1,
        }
    }
}

#[derive(Clone)]
struct ParsedJsDocEntry {
    span_end: u32,
    comment: JsDocComment,
    deprecated: Option<String>,
    is_explicit_module_doc: bool,
    module_name: Option<String>,
    category: Option<String>,
}

#[derive(Clone, Default)]
pub(crate) struct ResolvedJsDoc {
    pub(crate) docs: JsDocComment,
    pub(crate) deprecated: Option<String>,
    pub(crate) module_name: Option<String>,
    pub(crate) category: Option<String>,
}

impl ParsedJsDocEntry {
    fn to_resolved(&self) -> ResolvedJsDoc {
        ResolvedJsDoc {
            docs: self.comment.clone(),
            deprecated: self.deprecated.clone(),
            module_name: self.module_name.clone(),
            category: self.category.clone(),
        }
    }
}

struct ModuleExtractor<'a> {
    relative_path: &'a str,
    source_text: &'a str,
    line_offsets: LineOffsets,
    jsdocs_by_attachment: HashMap<u32, Vec<ParsedJsDocEntry>>,
    first_jsdoc: Option<ParsedJsDocEntry>,
    is_declaration_file: bool,
}

impl<'a> ModuleExtractor<'a> {
    fn new(
        relative_path: &'a str,
        source_text: &'a str,
        comments: &[Comment],
        is_declaration_file: bool,
    ) -> Self {
        let mut jsdocs_by_attachment: HashMap<u32, Vec<ParsedJsDocEntry>> = HashMap::new();
        let mut first_jsdoc: Option<ParsedJsDocEntry> = None;

        for comment in comments.iter().filter(|comment| comment.is_jsdoc()) {
            let entry = parse_jsdoc_entry(source_text, comment);
            if first_jsdoc.is_none() {
                first_jsdoc = Some(entry.clone());
            }
            jsdocs_by_attachment
                .entry(comment.attached_to)
                .or_default()
                .push(entry);
        }

        Self {
            relative_path,
            source_text,
            line_offsets: LineOffsets::new(source_text),
            jsdocs_by_attachment,
            first_jsdoc,
            is_declaration_file,
        }
    }

    fn slice(&self, span: Span) -> &'a str {
        let start = usize::try_from(span.start).unwrap_or(0);
        let end = usize::try_from(span.end).unwrap_or(self.source_text.len());
        self.source_text.get(start..end).unwrap_or("")
    }

    fn slice_type_annotation(&self, annotation: Option<&TSTypeAnnotation<'a>>) -> Option<String> {
        annotation.map(|node| self.slice(node.type_annotation.span()).trim().to_owned())
    }

    fn symbol_at(
        &self,
        name: String,
        kind: SymbolKind,
        signature: String,
        span_start: u32,
        is_default_export: bool,
        resolved_docs: ResolvedJsDoc,
    ) -> SymbolDoc {
        let mut symbol = SymbolDoc::new(
            name,
            kind,
            signature,
            self.line_offsets.location(self.relative_path, span_start),
        );
        symbol.is_default_export = is_default_export;
        symbol.deprecated = resolved_docs.deprecated;
        symbol.docs = resolved_docs.docs;
        symbol
    }

    fn member_docs_if_not_private(
        &self,
        accessibility: Option<oxc_ast::ast::TSAccessibility>,
        key: &PropertyKey<'a>,
        span: Span,
    ) -> Option<ResolvedJsDoc> {
        if matches!(accessibility, Some(oxc_ast::ast::TSAccessibility::Private))
            || matches!(key, PropertyKey::PrivateIdentifier(_))
        {
            return None;
        }
        Some(self.lookup_jsdoc(span))
    }

    fn lookup_jsdoc(&self, span: Span) -> ResolvedJsDoc {
        if let Some(entries) = self.jsdocs_by_attachment.get(&span.start)
            && let Some(entry) = entries
                .iter()
                .rev()
                .find(|entry| !entry.is_explicit_module_doc)
        {
            return entry.to_resolved();
        }
        ResolvedJsDoc::default()
    }

    fn resolve_module_jsdoc(&self, statements: &[Statement<'a>]) -> ResolvedJsDoc {
        let Some(first_statement) = statements.first() else {
            return self
                .first_jsdoc
                .as_ref()
                .map_or_else(ResolvedJsDoc::default, ParsedJsDocEntry::to_resolved);
        };
        let first_start = first_statement.span().start;
        if let Some(attached) = self.jsdocs_by_attachment.get(&first_start) {
            if attached.len() >= 2 {
                return attached[0].to_resolved();
            }
            if let Some(only) = attached.first() {
                if only.is_explicit_module_doc
                    || !self.statement_is_documented_symbol(first_statement)
                {
                    return only.to_resolved();
                }
                return ResolvedJsDoc::default();
            }
        }
        if let Some(first) = &self.first_jsdoc
            && first.span_end <= first_start
        {
            return first.to_resolved();
        }
        ResolvedJsDoc::default()
    }

    fn statement_is_documented_symbol(&self, statement: &Statement<'a>) -> bool {
        match statement {
            Statement::ExportDeclaration(_)
            | Statement::ExportNamedDeclaration(_)
            | Statement::ExportFromDeclaration(_)
            | Statement::ExportDefaultDeclaration(_)
            | Statement::ExportAllDeclaration(_) => true,
            Statement::TSExternalModuleDeclaration(_)
            | Statement::TSNamespaceDeclaration(_)
            | Statement::TSGlobalDeclaration(_) => self.is_declaration_file,
            _ => self.is_declaration_file && statement.as_declaration().is_some(),
        }
    }

    fn extract_all(self, statements: &[Statement<'a>]) -> Vec<ModuleDoc> {
        if self.is_declaration_file
            && statements
                .iter()
                .any(|stmt| matches!(stmt, Statement::TSExternalModuleDeclaration(_)))
        {
            let mut docs = Vec::new();
            let mut ambient_symbols = Vec::new();
            for statement in statements {
                if let Statement::TSExternalModuleDeclaration(module_decl) = statement {
                    let resolved = self.lookup_jsdoc(module_decl.span);
                    let mut symbols = Vec::new();
                    if let Some(block) = &module_decl.body {
                        self.extract_statements(&block.body, &mut symbols);
                    }
                    let specifier = module_decl
                        .id
                        .value
                        .as_str()
                        .unwrap_or(self.relative_path)
                        .to_owned();
                    docs.push(module_doc_from_resolved(
                        specifier,
                        self.relative_path,
                        resolved,
                        symbols,
                    ));
                } else {
                    self.extract_statement(statement, &mut ambient_symbols);
                }
            }
            if !ambient_symbols.is_empty() {
                let resolved = self.resolve_module_jsdoc(statements);
                let display_name = resolve_module_display_name(
                    self.relative_path,
                    resolved.module_name.as_deref(),
                );
                docs.push(module_doc_from_resolved(
                    display_name,
                    self.relative_path,
                    resolved,
                    ambient_symbols,
                ));
            }
            return docs;
        }

        let resolved = self.resolve_module_jsdoc(statements);
        let mut symbols = Vec::new();
        self.extract_statements(statements, &mut symbols);

        let display_name =
            resolve_module_display_name(self.relative_path, resolved.module_name.as_deref());

        vec![module_doc_from_resolved(
            display_name,
            self.relative_path,
            resolved,
            symbols,
        )]
    }

    fn extract_statements(&self, statements: &[Statement<'a>], symbols: &mut Vec<SymbolDoc>) {
        for statement in statements {
            self.extract_statement(statement, symbols);
        }
    }

    fn extract_statement(&self, statement: &Statement<'a>, symbols: &mut Vec<SymbolDoc>) {
        match statement {
            Statement::ExportDeclaration(export_decl) => {
                let resolved_docs = self.lookup_jsdoc(export_decl.span);
                self.extract_declaration(
                    &export_decl.declaration,
                    export_decl.span,
                    false,
                    resolved_docs,
                    symbols,
                );
            }
            Statement::ExportNamedDeclaration(export_named) => {
                self.extract_export_specifiers(
                    export_named.span,
                    &export_named.specifiers,
                    None,
                    symbols,
                );
            }
            Statement::ExportFromDeclaration(export_from) => {
                self.extract_export_specifiers(
                    export_from.span,
                    &export_from.specifiers,
                    export_from.source.value.as_str(),
                    symbols,
                );
            }
            Statement::ExportDefaultDeclaration(export_default) => {
                self.extract_export_default(export_default, symbols);
            }
            Statement::ExportAllDeclaration(export_all) => {
                self.extract_export_all(export_all, symbols);
            }
            Statement::TSNamespaceDeclaration(namespace_decl) if self.is_declaration_file => {
                let docs = self.lookup_jsdoc(namespace_decl.span).docs;
                let start_index = symbols.len();
                self.extract_namespace_body(&namespace_decl.body, symbols);
                if docs.is_internal {
                    for symbol in &mut symbols[start_index..] {
                        symbol.docs.is_internal = true;
                    }
                }
            }
            Statement::TSGlobalDeclaration(global_decl) if self.is_declaration_file => {
                let docs = self.lookup_jsdoc(global_decl.span).docs;
                let start_index = symbols.len();
                self.extract_statements(&global_decl.body.body, symbols);
                if docs.is_internal {
                    for symbol in &mut symbols[start_index..] {
                        symbol.docs.is_internal = true;
                    }
                }
            }
            _ if self.is_declaration_file => {
                if let Some(declaration) = statement.as_declaration() {
                    let span = statement.span();
                    let resolved_docs = self.lookup_jsdoc(span);
                    self.extract_declaration(declaration, span, false, resolved_docs, symbols);
                }
            }
            _ => {}
        }
    }

    fn extract_export_all(
        &self,
        export_all: &oxc_ast::ast::ExportAllDeclaration<'a>,
        symbols: &mut Vec<SymbolDoc>,
    ) {
        let resolved_docs = self.lookup_jsdoc(export_all.span);
        let exported_name = export_all.exported.as_ref().map_or_else(
            || {
                format!(
                    "* from \"{}\"",
                    export_all.source.value.as_str().unwrap_or("")
                )
            },
            |alias| alias.name().to_string(),
        );
        let signature = self.slice(export_all.span).trim().to_owned();
        symbols.push(self.symbol_at(
            exported_name,
            SymbolKind::ReExport,
            signature,
            export_all.span.start,
            false,
            resolved_docs,
        ));
    }

    fn extract_namespace_body(
        &self,
        body: &TSNamespaceDeclarationBody<'a>,
        symbols: &mut Vec<SymbolDoc>,
    ) {
        match body {
            TSNamespaceDeclarationBody::TSModuleBlock(block) => {
                self.extract_statements(&block.body, symbols);
            }
            TSNamespaceDeclarationBody::TSNamespaceDeclaration(nested) => {
                self.extract_namespace_body(&nested.body, symbols);
            }
        }
    }

    fn extract_export_specifiers(
        &self,
        export_span: Span,
        specifiers: &[ExportSpecifier<'a>],
        source_module: Option<&str>,
        symbols: &mut Vec<SymbolDoc>,
    ) {
        let resolved_docs = self.lookup_jsdoc(export_span);
        let source_suffix =
            source_module.map_or_else(String::new, |source| format!(" from \"{source}\""));
        for specifier in specifiers {
            let exported_name = specifier.exported.name().to_string();
            let local_name = specifier.local.name().to_string();
            let signature = if exported_name == local_name {
                format!("export {{ {exported_name} }}{source_suffix}")
            } else {
                format!("export {{ {local_name} as {exported_name} }}{source_suffix}")
            };
            symbols.push(self.symbol_at(
                exported_name,
                SymbolKind::ReExport,
                signature,
                specifier.span.start,
                false,
                resolved_docs.clone(),
            ));
        }
    }

    fn extract_export_default(
        &self,
        export_default: &ExportDefaultDeclaration<'a>,
        symbols: &mut Vec<SymbolDoc>,
    ) {
        let resolved_docs = self.lookup_jsdoc(export_default.span);

        match &export_default.declaration {
            ExportDefaultDeclarationKind::FunctionDeclaration(function) => {
                symbols.push(self.build_function_symbol(
                    function,
                    export_default.span,
                    true,
                    resolved_docs,
                ));
            }
            ExportDefaultDeclarationKind::ClassDeclaration(class) => {
                symbols.push(self.build_class_symbol(
                    class,
                    export_default.span,
                    true,
                    resolved_docs,
                ));
            }
            ExportDefaultDeclarationKind::TSInterfaceDeclaration(interface) => {
                symbols.push(self.build_interface_symbol(
                    interface,
                    export_default.span,
                    true,
                    resolved_docs,
                ));
            }
            other => {
                let raw_expression = collapse_whitespace(self.slice(other.span()));
                let preview = truncate_preview(&raw_expression, 80);
                symbols.push(self.symbol_at(
                    "default".to_owned(),
                    SymbolKind::Variable,
                    format!("export default {preview}"),
                    export_default.span.start,
                    true,
                    resolved_docs,
                ));
            }
        }
    }

    fn extract_declaration(
        &self,
        declaration: &Declaration<'a>,
        export_span: Span,
        is_default: bool,
        resolved_docs: ResolvedJsDoc,
        symbols: &mut Vec<SymbolDoc>,
    ) {
        match declaration {
            Declaration::FunctionDeclaration(function) => {
                symbols.push(self.build_function_symbol(
                    function,
                    export_span,
                    is_default,
                    resolved_docs,
                ));
            }
            Declaration::ClassDeclaration(class) => {
                symbols.push(self.build_class_symbol(
                    class,
                    export_span,
                    is_default,
                    resolved_docs,
                ));
            }
            Declaration::TSInterfaceDeclaration(interface) => {
                symbols.push(self.build_interface_symbol(
                    interface,
                    export_span,
                    is_default,
                    resolved_docs,
                ));
            }
            Declaration::TSTypeAliasDeclaration(alias) => {
                let name = alias.id.name.to_string();
                let type_parameters =
                    self.extract_type_parameters(alias.type_parameters.as_deref());
                let generics = format_generics(&type_parameters);
                let type_text = self.slice(alias.type_annotation.span()).trim();
                let signature = format!("export type {name}{generics} = {type_text}");
                let mut symbol = self.symbol_at(
                    name,
                    SymbolKind::TypeAlias,
                    signature,
                    export_span.start,
                    is_default,
                    resolved_docs,
                );
                symbol.type_parameters = type_parameters;
                symbols.push(symbol);
            }
            Declaration::TSEnumDeclaration(enum_decl) => {
                symbols.push(self.build_enum_symbol(
                    enum_decl,
                    export_span,
                    is_default,
                    resolved_docs,
                ));
            }
            Declaration::VariableDeclaration(variable) => {
                self.extract_variable_declaration(variable, export_span, &resolved_docs, symbols);
            }
            _ => {}
        }
    }

    fn build_enum_symbol(
        &self,
        enum_decl: &TSEnumDeclaration<'a>,
        export_span: Span,
        is_default: bool,
        resolved_docs: ResolvedJsDoc,
    ) -> SymbolDoc {
        let name = enum_decl.id.name.to_string();
        let const_prefix = if enum_decl.r#const { "const " } else { "" };
        let members = enum_decl
            .body
            .members
            .iter()
            .map(|member| {
                let member_name = self.slice(member.id.span()).trim().to_owned();
                let signature = self.slice(member.span).trim().to_owned();
                let resolved_member = self.lookup_jsdoc(member.span);
                MemberDoc {
                    name: member_name,
                    kind: MemberKind::EnumMember,
                    signature,
                    is_optional: false,
                    is_readonly: true,
                    is_static: false,
                    is_bindable: false,
                    deprecated: resolved_member.deprecated,
                    docs: resolved_member.docs,
                }
            })
            .collect();
        let signature = format!("export {const_prefix}enum {name}");
        let mut symbol = self.symbol_at(
            name,
            SymbolKind::Enum,
            signature,
            export_span.start,
            is_default,
            resolved_docs,
        );
        symbol.members = members;
        symbol
    }

    fn build_function_symbol(
        &self,
        function: &Function<'a>,
        export_span: Span,
        is_default: bool,
        resolved_docs: ResolvedJsDoc,
    ) -> SymbolDoc {
        let name = function
            .id
            .as_ref()
            .map_or_else(|| "default".to_owned(), |id| id.name.to_string());
        let type_parameters = self.extract_type_parameters(function.type_parameters.as_deref());
        let parameters = self.extract_parameters(&function.params, &resolved_docs.docs.params);
        let return_type = self.slice_type_annotation(function.return_type.as_deref());

        let async_prefix = if function.r#async { "async " } else { "" };
        let default_prefix = if is_default { "default " } else { "" };
        let generics = format_generics(&type_parameters);
        let params_text = format_parameters_signature(&parameters);
        let return_suffix = return_type
            .as_deref()
            .map_or_else(String::new, |ret| format!(": {ret}"));
        let signature = format!(
            "export {default_prefix}{async_prefix}function {name}{generics}({params_text}){return_suffix}"
        );

        let mut symbol = self.symbol_at(
            name,
            SymbolKind::Function,
            signature,
            export_span.start,
            is_default,
            resolved_docs,
        );
        symbol.is_async = function.r#async;
        symbol.type_parameters = type_parameters;
        symbol.parameters = parameters;
        symbol.return_type = return_type;
        symbol
    }

    fn build_class_symbol(
        &self,
        class: &Class<'a>,
        export_span: Span,
        is_default: bool,
        resolved_docs: ResolvedJsDoc,
    ) -> SymbolDoc {
        let name = class
            .id
            .as_ref()
            .map_or_else(|| "default".to_owned(), |id| id.name.to_string());
        let type_parameters = self.extract_type_parameters(class.type_parameters.as_deref());
        let generics = format_generics(&type_parameters);
        let default_prefix = if is_default { "default " } else { "" };
        let abstract_prefix = if class.r#abstract { "abstract " } else { "" };
        let extends_clause = class
            .heritage
            .as_ref()
            .map_or_else(String::new, |heritage| {
                let heritage_text = self.slice(heritage.span()).trim();
                if heritage_text.starts_with("extends ") {
                    format!(" {heritage_text}")
                } else {
                    format!(" extends {heritage_text}")
                }
            });
        let implements_clause = if class.implements.is_empty() {
            String::new()
        } else {
            let joined = class
                .implements
                .iter()
                .map(|clause| self.slice(clause.span).trim())
                .collect::<Vec<_>>()
                .join(", ");
            format!(" implements {joined}")
        };
        let signature = format!(
            "export {default_prefix}{abstract_prefix}class {name}{generics}{extends_clause}{implements_clause}"
        );

        let mut members = Vec::new();
        for element in &class.body.body {
            if let Some(member) = self.extract_class_member(element) {
                members.push(member);
            }
        }

        let mut symbol = self.symbol_at(
            name,
            if is_error_class_heritage(&extends_clause) {
                SymbolKind::Error
            } else {
                SymbolKind::Class
            },
            signature,
            export_span.start,
            is_default,
            resolved_docs,
        );
        symbol.is_abstract = class.r#abstract;
        symbol.type_parameters = type_parameters;
        symbol.members = members;
        symbol
    }

    fn extract_class_member(&self, element: &ClassElement<'a>) -> Option<MemberDoc> {
        match element {
            ClassElement::MethodDefinition(method) => {
                let resolved_member = self.member_docs_if_not_private(
                    method.accessibility,
                    &method.key,
                    method.span,
                )?;
                let member_name = self.property_key_name(&method.key);
                let kind = match method.kind {
                    oxc_ast::ast::MethodDefinitionKind::Constructor => MemberKind::Constructor,
                    oxc_ast::ast::MethodDefinitionKind::Get => MemberKind::Getter,
                    oxc_ast::ast::MethodDefinitionKind::Set => MemberKind::Setter,
                    oxc_ast::ast::MethodDefinitionKind::Method => MemberKind::Method,
                };
                let params =
                    self.extract_parameters(&method.value.params, &resolved_member.docs.params);
                let params_text = format_parameters_signature(&params);
                let ret_suffix = self
                    .slice_type_annotation(method.value.return_type.as_deref())
                    .map_or_else(String::new, |ret| format!(": {ret}"));
                let static_prefix = if method.r#static { "static " } else { "" };
                let async_prefix = if method.value.r#async { "async " } else { "" };
                let kind_prefix = match method.kind {
                    oxc_ast::ast::MethodDefinitionKind::Get => "get ",
                    oxc_ast::ast::MethodDefinitionKind::Set => "set ",
                    _ => "",
                };
                let signature = format!(
                    "{static_prefix}{async_prefix}{kind_prefix}{member_name}({params_text}){ret_suffix}"
                );
                Some(MemberDoc {
                    name: member_name,
                    kind,
                    signature,
                    is_optional: method.optional,
                    is_readonly: false,
                    is_static: method.r#static,
                    is_bindable: false,
                    deprecated: resolved_member.deprecated,
                    docs: resolved_member.docs,
                })
            }
            ClassElement::PropertyDefinition(property) => {
                let resolved_member = self.member_docs_if_not_private(
                    property.accessibility,
                    &property.key,
                    property.span,
                )?;
                let member_name = self.property_key_name(&property.key);
                let static_prefix = if property.r#static { "static " } else { "" };
                let readonly_prefix = if property.readonly { "readonly " } else { "" };
                let optional_mark = if property.optional { "?" } else { "" };
                let type_suffix = self
                    .slice_type_annotation(property.type_annotation.as_deref())
                    .map_or_else(String::new, |annotation| format!(": {annotation}"));
                let signature = format!(
                    "{static_prefix}{readonly_prefix}{member_name}{optional_mark}{type_suffix}"
                );
                Some(MemberDoc {
                    name: member_name,
                    kind: MemberKind::Property,
                    signature,
                    is_optional: property.optional,
                    is_readonly: property.readonly,
                    is_static: property.r#static,
                    is_bindable: false,
                    deprecated: resolved_member.deprecated,
                    docs: resolved_member.docs,
                })
            }
            _ => None,
        }
    }

    fn build_interface_symbol(
        &self,
        interface: &TSInterfaceDeclaration<'a>,
        export_span: Span,
        is_default: bool,
        resolved_docs: ResolvedJsDoc,
    ) -> SymbolDoc {
        let name = interface.id.name.to_string();
        let type_parameters = self.extract_type_parameters(interface.type_parameters.as_deref());
        let generics = format_generics(&type_parameters);
        let default_prefix = if is_default { "default " } else { "" };
        let extends_clause = if interface.extends.is_empty() {
            String::new()
        } else {
            let joined = interface
                .extends
                .iter()
                .map(|heritage| self.slice(heritage.span).trim())
                .collect::<Vec<_>>()
                .join(", ");
            format!(" extends {joined}")
        };
        let signature =
            format!("export {default_prefix}interface {name}{generics}{extends_clause}");

        let members = interface
            .body
            .body
            .iter()
            .map(|member| self.extract_interface_member(member))
            .collect();

        let mut symbol = self.symbol_at(
            name,
            SymbolKind::Interface,
            signature,
            export_span.start,
            is_default,
            resolved_docs,
        );
        symbol.type_parameters = type_parameters;
        symbol.members = members;
        symbol
    }

    fn extract_interface_member(&self, signature_node: &TSSignature<'a>) -> MemberDoc {
        let span = signature_node.span();
        let resolved_member = self.lookup_jsdoc(span);
        match signature_node {
            TSSignature::TSPropertySignature(property) => {
                self.build_property_signature_member(property, resolved_member)
            }
            TSSignature::TSMethodSignature(method) => {
                self.build_method_signature_member(method, resolved_member)
            }
            TSSignature::TSIndexSignature(_) => member_at(
                "[index]",
                MemberKind::IndexSignature,
                collapse_whitespace(self.slice(span)),
                resolved_member,
            ),
            TSSignature::TSCallSignatureDeclaration(_) => member_at(
                "[call]",
                MemberKind::CallSignature,
                collapse_whitespace(self.slice(span)),
                resolved_member,
            ),
            TSSignature::TSConstructSignatureDeclaration(_) => member_at(
                "[new]",
                MemberKind::ConstructSignature,
                collapse_whitespace(self.slice(span)),
                resolved_member,
            ),
        }
    }

    fn build_property_signature_member(
        &self,
        property: &TSPropertySignature<'a>,
        resolved: ResolvedJsDoc,
    ) -> MemberDoc {
        let member_name = self.property_key_name(&property.key);
        let readonly_prefix = if property.readonly { "readonly " } else { "" };
        let optional_mark = if property.optional { "?" } else { "" };
        let type_suffix = self
            .slice_type_annotation(property.type_annotation.as_deref())
            .map_or_else(String::new, |annotation| format!(": {annotation}"));
        MemberDoc {
            name: member_name.clone(),
            kind: MemberKind::Property,
            signature: format!("{readonly_prefix}{member_name}{optional_mark}{type_suffix}"),
            is_optional: property.optional,
            is_readonly: property.readonly,
            is_static: false,
            is_bindable: false,
            deprecated: resolved.deprecated,
            docs: resolved.docs,
        }
    }

    fn build_method_signature_member(
        &self,
        method: &TSMethodSignature<'a>,
        resolved: ResolvedJsDoc,
    ) -> MemberDoc {
        let member_name = self.property_key_name(&method.key);
        let optional_mark = if method.optional { "?" } else { "" };
        let type_parameters = self.extract_type_parameters(method.type_parameters.as_deref());
        let generics = format_generics(&type_parameters);
        let params = self.extract_parameters(&method.params, &resolved.docs.params);
        let params_text = format_parameters_signature(&params);
        let return_suffix = self
            .slice_type_annotation(method.return_type.as_deref())
            .map_or_else(String::new, |ret| format!(": {ret}"));
        MemberDoc {
            name: member_name.clone(),
            kind: MemberKind::Method,
            signature: format!(
                "{member_name}{optional_mark}{generics}({params_text}){return_suffix}"
            ),
            is_optional: method.optional,
            is_readonly: false,
            is_static: false,
            is_bindable: false,
            deprecated: resolved.deprecated,
            docs: resolved.docs,
        }
    }

    fn extract_variable_declaration(
        &self,
        variable: &VariableDeclaration<'a>,
        export_span: Span,
        resolved_docs: &ResolvedJsDoc,
        symbols: &mut Vec<SymbolDoc>,
    ) {
        let keyword = variable.kind.as_str();
        let is_const = variable.kind == VariableDeclarationKind::Const;
        for declarator in &variable.declarations {
            let name = self.binding_pattern_name(&declarator.id);
            let type_text = self.slice_type_annotation(declarator.type_annotation.as_deref());
            let const_enum_members = if is_const {
                declarator
                    .init
                    .as_ref()
                    .and_then(|init| self.extract_const_enum_members(init))
            } else {
                None
            };
            let kind = if const_enum_members.is_some() {
                SymbolKind::Enum
            } else if is_const {
                SymbolKind::Constant
            } else {
                SymbolKind::Variable
            };
            let signature = if const_enum_members.is_some() {
                if let Some(explicit_type) = &type_text {
                    format!("export {keyword} {name}: {explicit_type}")
                } else {
                    format!("export {keyword} {name}")
                }
            } else if let Some(initializer) = &declarator.init
                && is_const_enum_literal(initializer)
            {
                let literal_text = collapse_whitespace(self.slice(initializer.span()));
                if let Some(explicit_type) = &type_text {
                    format!("export {keyword} {name}: {explicit_type} = {literal_text}")
                } else {
                    format!("export {keyword} {name} = {literal_text}")
                }
            } else if let Some(explicit_type) = &type_text {
                format!("export {keyword} {name}: {explicit_type}")
            } else if let Some(initializer) = &declarator.init {
                let preview =
                    truncate_preview(&collapse_whitespace(self.slice(initializer.span())), 64);
                format!("export {keyword} {name} = {preview}")
            } else {
                format!("export {keyword} {name}")
            };

            let mut symbol = self.symbol_at(
                name,
                kind,
                signature,
                export_span.start,
                false,
                resolved_docs.clone(),
            );
            symbol.return_type = type_text;
            if let Some(members) = const_enum_members {
                symbol.members = members;
            }
            symbols.push(symbol);
        }
    }

    fn extract_const_enum_members(&self, initializer: &Expression<'a>) -> Option<Vec<MemberDoc>> {
        let object = unwrap_const_enum_object(initializer)?;
        if object.properties.is_empty() {
            return None;
        }
        let mut members = Vec::with_capacity(object.properties.len());
        for property in &object.properties {
            let ObjectPropertyKind::ObjectProperty(prop) = property else {
                return None;
            };
            if prop.key.static_name().is_none() || !is_const_enum_literal(&prop.value) {
                return None;
            }
            let member_name = self.property_key_name(&prop.key);
            let value_text = collapse_whitespace(self.slice(prop.value.span()));
            let resolved_member = self.lookup_jsdoc(prop.span);
            members.push(MemberDoc {
                name: member_name.clone(),
                kind: MemberKind::EnumMember,
                signature: format!("{member_name} = {value_text}"),
                is_optional: false,
                is_readonly: true,
                is_static: false,
                is_bindable: false,
                deprecated: resolved_member.deprecated,
                docs: resolved_member.docs,
            });
        }
        Some(members)
    }

    fn extract_type_parameters(
        &self,
        declaration: Option<&TSTypeParameterDeclaration<'a>>,
    ) -> Vec<String> {
        let Some(declaration) = declaration else {
            return Vec::new();
        };
        declaration
            .params
            .iter()
            .map(|parameter| self.slice(parameter.span).trim().to_owned())
            .collect()
    }

    fn extract_parameters(
        &self,
        formal_parameters: &FormalParameters<'a>,
        jsdoc_params: &[JsDocParam],
    ) -> Vec<ParameterDoc> {
        let mut results = Vec::new();

        for parameter in &formal_parameters.items {
            let name = self.binding_pattern_name(&parameter.pattern);
            let type_annotation = self.slice_type_annotation(parameter.type_annotation.as_deref());
            let default_value = parameter
                .initializer
                .as_ref()
                .map(|init| collapse_whitespace(self.slice(init.span())));
            let description = jsdoc_params
                .iter()
                .find(|entry| entry.name == name)
                .map(|entry| entry.description.clone());
            results.push(ParameterDoc {
                name,
                type_annotation,
                is_optional: parameter.optional || default_value.is_some(),
                is_rest: false,
                default_value,
                description,
            });
        }

        if let Some(rest) = &formal_parameters.rest {
            let name = self.binding_pattern_name(&rest.rest.argument);
            let type_annotation = self.slice_type_annotation(rest.type_annotation.as_deref());
            let description = jsdoc_params
                .iter()
                .find(|entry| entry.name == name)
                .map(|entry| entry.description.clone());
            results.push(ParameterDoc {
                name,
                type_annotation,
                is_optional: false,
                is_rest: true,
                default_value: None,
                description,
            });
        }

        results
    }

    fn binding_pattern_name(&self, pattern: &BindingPattern<'a>) -> String {
        match pattern {
            BindingPattern::BindingIdentifier(identifier) => identifier.name.to_string(),
            BindingPattern::AssignmentPattern(assignment) => {
                self.binding_pattern_name(&assignment.left)
            }
            _ => collapse_whitespace(self.slice(pattern.span())),
        }
    }

    fn property_key_name(&self, key: &PropertyKey<'a>) -> String {
        match key {
            PropertyKey::StaticIdentifier(identifier) => identifier.name.to_string(),
            PropertyKey::StringLiteral(literal) => literal.value.as_str().unwrap_or("").to_owned(),
            _ => collapse_whitespace(self.slice(key.span())),
        }
    }
}

fn module_doc_from_resolved(
    display_name: String,
    relative_path: &str,
    resolved: ResolvedJsDoc,
    symbols: Vec<SymbolDoc>,
) -> ModuleDoc {
    let source_file = (display_name != relative_path).then(|| relative_path.to_owned());
    ModuleDoc {
        path: display_name,
        source_file,
        category: resolved.category,
        summary: resolved.docs.summary,
        remarks: resolved.docs.remarks,
        deprecated: resolved.deprecated,
        release_stage: resolved.docs.release_stage,
        since: resolved.docs.since,
        examples: resolved.docs.examples,
        see: resolved.docs.see,
        supports: resolved.docs.supports,
        is_internal: resolved.docs.is_internal,
        symbols,
    }
}

fn is_error_class_heritage(extends_clause: &str) -> bool {
    let Some(raw_base) = extends_clause.trim().strip_prefix("extends ") else {
        return false;
    };
    let without_generics = raw_base.split('<').next().unwrap_or(raw_base).trim();
    let base_name = without_generics
        .rsplit('.')
        .next()
        .unwrap_or(without_generics)
        .trim();
    matches!(
        base_name,
        "Error"
            | "EvalError"
            | "RangeError"
            | "ReferenceError"
            | "SyntaxError"
            | "TypeError"
            | "URIError"
            | "AggregateError"
            | "DOMException"
    ) || base_name.ends_with("Error")
}

fn unwrap_parenthesized<'a>(mut expression: &'a Expression<'a>) -> &'a Expression<'a> {
    while let Expression::ParenthesizedExpression(parenthesized) = expression {
        expression = &parenthesized.expression;
    }
    expression
}

fn unwrap_const_enum_object<'a>(
    expression: &'a Expression<'a>,
) -> Option<&'a ObjectExpression<'a>> {
    match unwrap_parenthesized(expression) {
        Expression::TSAsExpression(as_expr) => {
            let TSType::TSTypeReference(type_ref) = &as_expr.type_annotation else {
                return None;
            };
            let TSTypeName::IdentifierReference(ident) = &type_ref.type_name else {
                return None;
            };
            if ident.name.as_str() != "const" {
                return None;
            }
            match unwrap_parenthesized(&as_expr.expression) {
                Expression::ObjectExpression(object) => Some(object),
                inner => unwrap_const_enum_object(inner),
            }
        }
        Expression::CallExpression(call_expr) => {
            let Expression::StaticMemberExpression(member) =
                unwrap_parenthesized(&call_expr.callee)
            else {
                return None;
            };
            let Expression::Identifier(ident) = unwrap_parenthesized(&member.object) else {
                return None;
            };
            if ident.name.as_str() != "Object" || member.property.name.as_str() != "freeze" {
                return None;
            }
            let first_arg = call_expr.arguments.first()?.as_expression()?;
            match unwrap_parenthesized(first_arg) {
                Expression::ObjectExpression(object) => Some(object),
                _ => None,
            }
        }
        _ => None,
    }
}

fn is_const_enum_literal(expression: &Expression<'_>) -> bool {
    match expression.get_inner_expression() {
        Expression::StringLiteral(_)
        | Expression::NumericLiteral(_)
        | Expression::BooleanLiteral(_)
        | Expression::BigIntLiteral(_) => true,
        Expression::UnaryExpression(unary) => {
            matches!(
                unary.operator,
                oxc_ast::ast::UnaryOperator::UnaryNegation | oxc_ast::ast::UnaryOperator::UnaryPlus
            ) && matches!(
                unary.argument.get_inner_expression(),
                Expression::NumericLiteral(_) | Expression::BigIntLiteral(_)
            )
        }
        _ => false,
    }
}

fn member_at(
    name: &str,
    kind: MemberKind,
    signature: String,
    resolved: ResolvedJsDoc,
) -> MemberDoc {
    MemberDoc {
        name: name.to_owned(),
        kind,
        signature,
        is_optional: false,
        is_readonly: false,
        is_static: false,
        is_bindable: false,
        deprecated: resolved.deprecated,
        docs: resolved.docs,
    }
}

#[derive(Default)]
struct JsDocTagAccumulator {
    doc: JsDocComment,
    deprecated: Option<String>,
    is_explicit_module_doc: bool,
    module_name: Option<String>,
    category: Option<String>,
}

pub(crate) fn parse_jsdoc_body(raw_body: &str) -> ResolvedJsDoc {
    let span = Span::new(0, u32::try_from(raw_body.len()).unwrap_or(u32::MAX));
    let entry = parse_jsdoc_from_slice(raw_body, raw_body, span, span.end);
    entry.to_resolved()
}

fn parse_jsdoc_entry(source_text: &str, comment: &Comment) -> ParsedJsDocEntry {
    let mut content_span = comment.content_span();
    let start = usize::try_from(content_span.start).unwrap_or(0);
    let end = usize::try_from(content_span.end).unwrap_or(source_text.len());
    let mut raw_content = source_text.get(start..end).unwrap_or("");
    if let Some(stripped) = raw_content.strip_prefix('*') {
        raw_content = stripped;
        content_span.start = content_span.start.saturating_add(1);
    }
    parse_jsdoc_from_slice(source_text, raw_content, content_span, comment.span.end)
}

fn parse_jsdoc_from_slice(
    source_text: &str,
    raw_content: &str,
    content_span: Span,
    span_end: u32,
) -> ParsedJsDocEntry {
    let parsed_jsdoc = JSDoc::new(raw_content, content_span);
    let summary_text = parsed_jsdoc.comment().parsed().trim().to_owned();
    let mut accumulator = JsDocTagAccumulator {
        doc: JsDocComment {
            summary: (!summary_text.is_empty()).then_some(summary_text),
            ..JsDocComment::default()
        },
        ..JsDocTagAccumulator::default()
    };

    for tag in parsed_jsdoc.tags() {
        apply_jsdoc_tag(source_text, tag, &mut accumulator);
    }

    ParsedJsDocEntry {
        span_end,
        comment: accumulator.doc,
        deprecated: accumulator.deprecated,
        is_explicit_module_doc: accumulator.is_explicit_module_doc,
        module_name: accumulator.module_name,
        category: accumulator.category,
    }
}

fn parse_named_jsdoc_param(tag: &oxc_jsdoc::JSDocTag<'_>) -> Option<JsDocParam> {
    let (_, maybe_name, comment_part) = tag.type_name_comment();
    let name_part = maybe_name?;
    let name = name_part
        .parsed()
        .trim_matches(|ch| ch == '[' || ch == ']')
        .split('=')
        .next()
        .unwrap_or("")
        .trim()
        .to_owned();
    if name.is_empty() {
        return None;
    }
    Some(JsDocParam {
        name,
        description: clean_jsdoc_description(&comment_part.parsed()),
    })
}

fn apply_supports_tag(doc: &mut JsDocComment, raw_comment: &str) {
    for token in raw_comment.split_whitespace() {
        let token = token.to_owned();
        if !doc.supports.contains(&token) {
            doc.supports.push(token);
        }
    }
    doc.supports.sort_by(|left, right| {
        (left != "native")
            .cmp(&(right != "native"))
            .then_with(|| left.cmp(right))
    });
}

fn apply_jsdoc_tag(
    source_text: &str,
    tag: &oxc_jsdoc::JSDocTag<'_>,
    accumulator: &mut JsDocTagAccumulator,
) {
    let doc = &mut accumulator.doc;
    match tag.kind.parsed().to_ascii_lowercase().as_str() {
        "param" | "arg" | "argument" => {
            if let Some(parameter) = parse_named_jsdoc_param(tag) {
                doc.params.push(parameter);
            }
        }
        "typeparam" | "template" => {
            if let Some(type_parameter) = parse_named_jsdoc_param(tag) {
                doc.type_params.push(type_parameter);
            }
        }
        "remarks" => {
            let text = preserve_jsdoc_tag_body(source_text, tag.comment().span);
            if !text.is_empty() {
                match &mut doc.remarks {
                    Some(existing) => {
                        existing.push_str("\n\n");
                        existing.push_str(&text);
                    }
                    None => doc.remarks = Some(text),
                }
            }
        }
        "returns" | "return" => {
            let (_, comment_part) = tag.type_comment();
            let text = clean_jsdoc_description(&comment_part.parsed());
            if !text.is_empty() {
                doc.returns = Some(text);
            }
        }
        "throws" | "exception" => {
            let (maybe_type, comment_part) = tag.type_comment();
            let desc = clean_jsdoc_description(&comment_part.parsed());
            let formatted = match (maybe_type, desc.is_empty()) {
                (Some(type_part), false) => format!("`{}` {desc}", type_part.parsed().trim()),
                (Some(type_part), true) => format!("`{}`", type_part.parsed().trim()),
                (None, false) => desc,
                (None, true) => String::new(),
            };
            if !formatted.is_empty() {
                doc.throws.push(formatted);
            }
        }
        "deprecated" => {
            accumulator.deprecated = Some(tag.comment().parsed().trim().to_owned());
        }
        "alpha" => doc.release_stage = Some(ReleaseStage::Alpha),
        "beta" => doc.release_stage = Some(ReleaseStage::Beta),
        "experimental" => doc.release_stage = Some(ReleaseStage::Experimental),
        "public" => doc.release_stage = Some(ReleaseStage::Public),
        "example" => {
            let text = preserve_jsdoc_tag_body(source_text, tag.comment().span);
            if !text.is_empty() {
                doc.examples.push(text);
            }
        }
        "see" => {
            let text = tag.comment().parsed().trim().to_owned();
            if !text.is_empty() {
                doc.see.push(text);
            }
        }
        "default" | "defaultvalue" => {
            let text = tag.comment().parsed().trim().to_owned();
            if !text.is_empty() {
                doc.default_value = Some(text);
            }
        }
        "since" => {
            let text = tag.comment().parsed().trim().to_owned();
            if !text.is_empty() {
                doc.since = Some(text);
            }
        }
        "supports" => apply_supports_tag(doc, &tag.comment().parsed()),
        "internal" | "ignore" => doc.is_internal = true,
        "packagedocumentation" => accumulator.is_explicit_module_doc = true,
        "module" => {
            accumulator.is_explicit_module_doc = true;
            if let Some(name) = tag.comment().parsed().split_whitespace().next()
                && !name.is_empty()
            {
                accumulator.module_name = Some(name.to_owned());
            }
        }
        "category" => {
            let text = tag.comment().parsed().trim().to_owned();
            if !text.is_empty() {
                accumulator.category = Some(text);
            }
        }
        _ => {}
    }
}

fn preserve_jsdoc_tag_body(source_text: &str, span: Span) -> String {
    let start = usize::try_from(span.start).unwrap_or(0);
    let end = usize::try_from(span.end).unwrap_or(source_text.len());
    let raw = source_text.get(start..end).unwrap_or("");
    let cleaned_lines: Vec<&str> = raw
        .lines()
        .map(|line| {
            let trimmed_start = line.trim_start();
            if let Some(after_star) = trimmed_start.strip_prefix('*') {
                after_star.strip_prefix(' ').unwrap_or(after_star)
            } else {
                line
            }
        })
        .collect();

    let first_non_empty = cleaned_lines
        .iter()
        .position(|line| !line.trim().is_empty());
    let last_non_empty = cleaned_lines
        .iter()
        .rposition(|line| !line.trim().is_empty());

    match (first_non_empty, last_non_empty) {
        (Some(first), Some(last)) => cleaned_lines[first..=last].join("\n"),
        _ => String::new(),
    }
}

fn clean_jsdoc_description(raw: &str) -> String {
    raw.trim()
        .strip_prefix('-')
        .unwrap_or(raw)
        .trim()
        .to_owned()
}

fn format_generics(type_parameters: &[String]) -> String {
    if type_parameters.is_empty() {
        String::new()
    } else {
        format!("<{}>", type_parameters.join(", "))
    }
}

fn format_parameters_signature(parameters: &[ParameterDoc]) -> String {
    parameters
        .iter()
        .map(|parameter| {
            let rest_prefix = if parameter.is_rest { "..." } else { "" };
            let optional_mark = if parameter.is_optional && parameter.default_value.is_none() {
                "?"
            } else {
                ""
            };
            let type_suffix = parameter
                .type_annotation
                .as_deref()
                .map_or_else(String::new, |ty| format!(": {ty}"));
            let default_suffix = parameter
                .default_value
                .as_deref()
                .map_or_else(String::new, |value| format!(" = {value}"));
            format!(
                "{rest_prefix}{}{optional_mark}{type_suffix}{default_suffix}",
                parameter.name
            )
        })
        .collect::<Vec<_>>()
        .join(", ")
}

fn resolve_module_display_name(relative_path: &str, explicit_module_name: Option<&str>) -> String {
    explicit_module_name.map_or_else(|| relative_path.to_owned(), str::to_owned)
}

fn collapse_whitespace(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn truncate_preview(text: &str, maximum_chars: usize) -> String {
    if text.chars().count() <= maximum_chars {
        return text.to_owned();
    }
    let truncated: String = text.chars().take(maximum_chars.saturating_sub(1)).collect();
    format!("{truncated}…")
}
