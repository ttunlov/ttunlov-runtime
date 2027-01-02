//! First-class Svelte 5 `.svelte` component extraction for [`ModuleDoc`].

use std::collections::{HashMap, HashSet};
use std::path::Path;

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    BindingPattern, Declaration, Expression, PropertyKey, Statement, TSInterfaceDeclaration,
    TSSignature, TSType, TSTypeAliasDeclaration, VariableDeclarator,
};
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType, Span};
use ttunlov_svelte_compiler::extract_svelte_scripts;

use crate::extractor::{ResolvedJsDoc, extract_typescript_module_docs, parse_jsdoc_body};
use crate::model::{MemberDoc, MemberKind, ModuleDoc, SourceLocation, SymbolDoc, SymbolKind};

enum BindableInitializer {
    WithoutDefault,
    WithDefault(String),
}

struct InstanceComponentSurface {
    props: Vec<MemberDoc>,
    instance_members: Vec<MemberDoc>,
    bindable_names: Vec<String>,
    leading_doc: ResolvedJsDoc,
}

/// Extracts a complete [`ModuleDoc`] from a Svelte 5 `.svelte` source file, combining
/// `<script module>` exports with the default-exported component's props, `$bindable` flags,
/// defaults, generics, instance exports, and `<!-- @component -->` `TSDoc` metadata.
pub(crate) fn extract_svelte_module_doc(
    relative_path: &str,
    source_text: &str,
) -> Result<ModuleDoc, String> {
    let scripts =
        extract_svelte_scripts(relative_path, source_text).map_err(|error| error.to_string())?;
    let component_name = Path::new(relative_path)
        .file_stem()
        .and_then(std::ffi::OsStr::to_str)
        .filter(|stem| !stem.is_empty())
        .unwrap_or("Component")
        .to_owned();

    let mut symbols = Vec::new();
    let mut module_doc_meta = ModuleDoc {
        path: relative_path.to_owned(),
        source_file: None,
        category: None,
        summary: None,
        remarks: None,
        deprecated: None,
        release_stage: None,
        since: None,
        examples: Vec::new(),
        see: Vec::new(),
        supports: Vec::new(),
        is_internal: false,
        symbols: Vec::new(),
    };

    if let Some(module_script) = scripts.module_script.as_deref() {
        let mut module_docs =
            extract_typescript_module_docs(relative_path, SourceType::ts(), module_script)?;
        if let Some(extracted) = module_docs.pop() {
            symbols.extend(extracted.symbols);
            module_doc_meta.path = extracted.path;
            module_doc_meta.source_file = extracted.source_file;
            module_doc_meta.category = extracted.category;
            module_doc_meta.summary = extracted.summary;
            module_doc_meta.remarks = extracted.remarks;
            module_doc_meta.deprecated = extracted.deprecated;
            module_doc_meta.release_stage = extracted.release_stage;
            module_doc_meta.since = extracted.since;
            module_doc_meta.examples = extracted.examples;
            module_doc_meta.see = extracted.see;
            module_doc_meta.supports = extracted.supports;
            module_doc_meta.is_internal = extracted.is_internal;
        }
    }

    let html_component_doc = extract_html_component_doc(source_text);
    let generics = extract_script_generics(source_text);
    let surface = scripts.instance_script.as_deref().map_or_else(
        || InstanceComponentSurface {
            props: Vec::new(),
            instance_members: Vec::new(),
            bindable_names: Vec::new(),
            leading_doc: ResolvedJsDoc::default(),
        },
        |script| {
            extract_instance_component_surface(relative_path, script, scripts.props_type.as_deref())
        },
    );

    let resolved_component_doc = html_component_doc.unwrap_or(surface.leading_doc);
    let is_component_internal = resolved_component_doc.docs.is_internal;

    if module_doc_meta.path == relative_path
        && let Some(explicit_module) = resolved_component_doc.module_name.as_deref()
    {
        explicit_module.clone_into(&mut module_doc_meta.path);
        module_doc_meta.source_file = Some(relative_path.to_owned());
    }
    if module_doc_meta.category.is_none() {
        module_doc_meta
            .category
            .clone_from(&resolved_component_doc.category);
    }

    let has_instance_exports = !surface.instance_members.is_empty();
    let component_type = format_component_type(
        scripts.props_type.as_deref(),
        &generics,
        has_instance_exports,
        &surface.bindable_names,
    );
    let signature = format!("export default {component_name} satisfies {component_type}");

    let mut members = surface.props;
    members.extend(surface.instance_members);

    let mut component_symbol = SymbolDoc::new(
        component_name,
        SymbolKind::Component,
        signature,
        SourceLocation {
            file: relative_path.to_owned(),
            line: 1,
            column: 1,
        },
    );
    component_symbol.is_default_export = true;
    component_symbol.deprecated = resolved_component_doc.deprecated;
    component_symbol.docs = resolved_component_doc.docs;
    component_symbol.type_parameters = generics;
    component_symbol.members = members;
    symbols.insert(0, component_symbol);

    module_doc_meta.is_internal =
        module_doc_meta.is_internal || (is_component_internal && symbols.len() == 1);
    module_doc_meta.symbols = symbols;
    Ok(module_doc_meta)
}

fn format_component_type(
    props_type: Option<&str>,
    generics: &[String],
    has_instance_exports: bool,
    bindable_names: &[String],
) -> String {
    let props_arg = props_type.map(|raw| {
        let trimmed = raw.trim();
        if !generics.is_empty() && !trimmed.contains('<') && !trimmed.starts_with('{') {
            let generic_names: Vec<&str> = generics
                .iter()
                .map(|parameter| {
                    let without_const = parameter
                        .trim()
                        .strip_prefix("const ")
                        .unwrap_or(parameter.as_str())
                        .trim();
                    without_const
                        .split(['=', ' '])
                        .next()
                        .unwrap_or(without_const)
                        .trim()
                })
                .collect();
            format!("{trimmed}<{}>", generic_names.join(", "))
        } else {
            trimmed.to_owned()
        }
    });

    let bindings_arg = (!bindable_names.is_empty()).then(|| {
        bindable_names
            .iter()
            .map(|name| format!("\"{name}\""))
            .collect::<Vec<_>>()
            .join(" | ")
    });

    match (props_arg, has_instance_exports, bindings_arg) {
        (None, false, None) => "Component".to_owned(),
        (Some(props), false, None) => format!("Component<{props}>"),
        (props, true, None) => {
            let props_text = props.unwrap_or_else(|| "Record<string, never>".to_owned());
            format!("Component<{props_text}, Exports>")
        }
        (props, has_exports, Some(bindings)) => {
            let props_text = props.unwrap_or_else(|| "Record<string, never>".to_owned());
            let exports_text = if has_exports {
                "Exports"
            } else {
                "Record<string, never>"
            };
            format!("Component<{props_text}, {exports_text}, {bindings}>")
        }
    }
}

fn extract_html_component_doc(source_text: &str) -> Option<ResolvedJsDoc> {
    let mut search_from = 0;
    while let Some(open_rel) = source_text[search_from..].find("<!--") {
        let open_index = search_from + open_rel;
        let body_start = open_index + 4;
        let Some(close_rel) = source_text[body_start..].find("-->") else {
            break;
        };
        let body = &source_text[body_start..body_start + close_rel];
        if let Some(after_tag) = strip_component_directive(body) {
            return Some(parse_jsdoc_body(&after_tag));
        }
        search_from = body_start + close_rel + 3;
    }
    None
}

fn strip_component_directive(comment_body: &str) -> Option<String> {
    let mut lines: Vec<&str> = Vec::new();
    let mut found = false;
    for line in comment_body.lines() {
        let trimmed = line.trim();
        if !found {
            if let Some(rest) = trimmed.strip_prefix("@component")
                && (rest.is_empty() || rest.starts_with(char::is_whitespace))
            {
                found = true;
                let rest_trimmed = rest.trim();
                if !rest_trimmed.is_empty() {
                    lines.push(rest_trimmed);
                }
            }
            continue;
        }
        lines.push(trimmed);
    }
    found.then(|| lines.join("\n"))
}

fn find_html_tag_close(text: &str) -> Option<usize> {
    let mut active_quote: Option<char> = None;
    for (byte_index, character) in text.char_indices() {
        if let Some(quote) = active_quote {
            if character == quote {
                active_quote = None;
            }
            continue;
        }
        match character {
            '"' | '\'' => active_quote = Some(character),
            '>' => return Some(byte_index),
            _ => {}
        }
    }
    None
}

fn has_module_script_attribute(tag_header: &str) -> bool {
    let mut in_quote: Option<char> = None;
    let mut token = String::new();
    for character in tag_header.chars() {
        if let Some(quote) = in_quote {
            if character == quote {
                in_quote = None;
            }
            continue;
        }
        if character == '"' || character == '\'' {
            in_quote = Some(character);
            token.clear();
            continue;
        }
        if character.is_whitespace() || character == '=' {
            if token == "module" || token == "context" {
                return true;
            }
            token.clear();
        } else {
            token.push(character);
        }
    }
    token == "module"
}

fn extract_script_generics(source_text: &str) -> Vec<String> {
    let mut search_from = 0;
    while let Some(open_offset) = source_text[search_from..].find("<script") {
        let tag_start = search_from + open_offset;
        let Some(tag_end_offset) = find_html_tag_close(&source_text[tag_start..]) else {
            break;
        };
        let tag_header = &source_text[tag_start..tag_start + tag_end_offset];
        if !has_module_script_attribute(tag_header)
            && let Some(raw_generics) = extract_html_attribute(tag_header, "generics")
        {
            return split_top_level_commas(&raw_generics);
        }
        search_from = tag_start + tag_end_offset + 1;
    }
    Vec::new()
}

fn extract_html_attribute(tag_header: &str, attribute_name: &str) -> Option<String> {
    let mut search_from = 0;
    while let Some(found) = tag_header[search_from..].find(attribute_name) {
        let attr_start = search_from + found;
        let has_leading_boundary = attr_start == 0
            || tag_header[..attr_start]
                .chars()
                .next_back()
                .is_some_and(char::is_whitespace);
        let after_name = &tag_header[attr_start + attribute_name.len()..];
        if has_leading_boundary
            && let Some(after_equals) = after_name.trim_start().strip_prefix('=')
        {
            let rest = after_equals.trim_start();
            let quote = rest.chars().next()?;
            if quote == '"' || quote == '\'' {
                let inner = &rest[1..];
                let end_quote = inner.find(quote)?;
                return Some(inner[..end_quote].trim().to_owned());
            }
        }
        search_from = attr_start + attribute_name.len();
    }
    None
}

fn split_top_level_commas(text: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut angle_depth: usize = 0;
    let mut brace_depth: usize = 0;
    let mut bracket_depth: usize = 0;
    let mut paren_depth: usize = 0;
    let mut active_quote: Option<char> = None;

    for ch in text.chars() {
        if let Some(quote) = active_quote {
            if ch == quote {
                active_quote = None;
            }
            current.push(ch);
            continue;
        }
        match ch {
            '"' | '\'' => active_quote = Some(ch),
            '<' => angle_depth += 1,
            '>' => angle_depth = angle_depth.saturating_sub(1),
            '{' => brace_depth += 1,
            '}' => brace_depth = brace_depth.saturating_sub(1),
            '[' => bracket_depth += 1,
            ']' => bracket_depth = bracket_depth.saturating_sub(1),
            '(' => paren_depth += 1,
            ')' => paren_depth = paren_depth.saturating_sub(1),
            ',' if angle_depth == 0
                && brace_depth == 0
                && bracket_depth == 0
                && paren_depth == 0 =>
            {
                let trimmed = current.trim();
                if !trimmed.is_empty() {
                    parts.push(trimmed.to_owned());
                }
                current.clear();
                continue;
            }
            _ => {}
        }
        current.push(ch);
    }
    let trimmed = current.trim();
    if !trimmed.is_empty() {
        parts.push(trimmed.to_owned());
    }
    parts
}

fn extract_instance_component_surface(
    relative_path: &str,
    script_source: &str,
    props_type_name: Option<&str>,
) -> InstanceComponentSurface {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, script_source, SourceType::ts()).parse();

    let first_statement_start = parsed
        .program
        .body
        .first()
        .map_or(u32::MAX, |statement| statement.span().start);
    let mut jsdocs_by_attachment: HashMap<u32, ResolvedJsDoc> = HashMap::new();
    let mut leading_doc = ResolvedJsDoc::default();
    let mut first_seen = false;
    for comment in parsed
        .program
        .comments
        .iter()
        .filter(|comment| comment.is_jsdoc())
    {
        let span = comment.content_span();
        let start = usize::try_from(span.start).unwrap_or(0);
        let end = usize::try_from(span.end).unwrap_or(script_source.len());
        let raw = script_source.get(start..end).unwrap_or("");
        let stripped = raw.strip_prefix('*').unwrap_or(raw);
        let resolved = parse_jsdoc_body(stripped);
        if !first_seen && comment.span.end <= first_statement_start {
            leading_doc = resolved.clone();
            first_seen = true;
        }
        jsdocs_by_attachment.insert(comment.attached_to, resolved);
    }

    let mut bindable_names = Vec::new();
    let mut defaults_by_prop: HashMap<String, String> = HashMap::new();
    let mut inline_props_signatures: Option<&[TSSignature<'_>]> = None;

    for statement in &parsed.program.body {
        if let Statement::VariableDeclaration(variable) = statement {
            for declarator in &variable.declarations {
                if is_props_rune_declarator(declarator) {
                    collect_props_destructuring(
                        script_source,
                        &declarator.id,
                        &mut bindable_names,
                        &mut defaults_by_prop,
                    );
                    if let Some(inline_sigs) = extract_inline_props_signatures(declarator) {
                        inline_props_signatures = Some(inline_sigs);
                    }
                }
            }
        }
    }

    let bindable_set: HashSet<&str> = bindable_names.iter().map(String::as_str).collect();
    let target_props_name = props_type_name
        .map(|raw| raw.split('<').next().unwrap_or(raw).trim())
        .filter(|name| !name.is_empty() && !name.starts_with('{'));

    let signatures_to_extract = inline_props_signatures.or_else(|| {
        target_props_name.and_then(|name| find_local_type_signatures(&parsed.program.body, name))
    });

    let props = signatures_to_extract.map_or_else(Vec::new, |signatures| {
        signatures
            .iter()
            .filter_map(|sig| {
                build_prop_member(
                    script_source,
                    sig,
                    &jsdocs_by_attachment,
                    &bindable_set,
                    &defaults_by_prop,
                )
            })
            .collect()
    });

    let instance_members = extract_instance_script_exports(relative_path, script_source);

    InstanceComponentSurface {
        props,
        instance_members,
        bindable_names,
        leading_doc,
    }
}

fn is_props_rune_declarator(declarator: &VariableDeclarator<'_>) -> bool {
    let Some(init) = declarator.init.as_ref() else {
        return false;
    };
    let Expression::CallExpression(call) = init.get_inner_expression() else {
        return false;
    };
    matches!(
        call.callee.get_inner_expression(),
        Expression::Identifier(ident) if ident.name.as_str() == "$props"
    )
}

fn extract_inline_props_signatures<'a>(
    declarator: &'a VariableDeclarator<'a>,
) -> Option<&'a [TSSignature<'a>]> {
    if let Some(annotation) = declarator.type_annotation.as_deref()
        && let TSType::TSTypeLiteral(literal) = &annotation.type_annotation
    {
        return Some(&literal.members);
    }
    let init = declarator.init.as_ref()?;
    let Expression::CallExpression(call) = init.get_inner_expression() else {
        return None;
    };
    let type_args = call.type_arguments.as_deref()?;
    let first_arg = type_args.params.first()?;
    if let TSType::TSTypeLiteral(literal) = first_arg {
        return Some(&literal.members);
    }
    None
}

fn collect_props_destructuring(
    script_source: &str,
    pattern: &BindingPattern<'_>,
    bindable_names: &mut Vec<String>,
    defaults_by_prop: &mut HashMap<String, String>,
) {
    let BindingPattern::ObjectPattern(object) = pattern else {
        return;
    };
    for prop in &object.properties {
        let Some(prop_name) = property_key_static_name(script_source, &prop.key) else {
            continue;
        };
        if let BindingPattern::AssignmentPattern(assignment) = &prop.value {
            if let Some(bindable) = extract_bindable_call(script_source, &assignment.right) {
                if !bindable_names.contains(&prop_name) {
                    bindable_names.push(prop_name.clone());
                }
                if let BindableInitializer::WithDefault(default_text) = bindable {
                    defaults_by_prop.insert(prop_name, default_text);
                }
            } else {
                let default_text = slice_span(script_source, assignment.right.span()).trim();
                if !default_text.is_empty() {
                    defaults_by_prop.insert(prop_name, format!("`{default_text}`"));
                }
            }
        }
    }
}

fn extract_bindable_call(
    script_source: &str,
    expression: &Expression<'_>,
) -> Option<BindableInitializer> {
    let Expression::CallExpression(call) = expression.get_inner_expression() else {
        return None;
    };
    let Expression::Identifier(ident) = call.callee.get_inner_expression() else {
        return None;
    };
    if ident.name.as_str() != "$bindable" {
        return None;
    }
    let default_text = call
        .arguments
        .first()
        .and_then(|arg| arg.as_expression())
        .map(|expr| slice_span(script_source, expr.span()).trim().to_owned())
        .filter(|text| !text.is_empty())
        .map(|text| format!("`{text}`"));
    Some(default_text.map_or(
        BindableInitializer::WithoutDefault,
        BindableInitializer::WithDefault,
    ))
}

fn find_local_type_signatures<'a>(
    statements: &'a [Statement<'a>],
    target_name: &str,
) -> Option<&'a [TSSignature<'a>]> {
    for statement in statements {
        match statement {
            Statement::TSInterfaceDeclaration(interface)
                if interface.id.name.as_str() == target_name =>
            {
                return Some(&interface.body.body);
            }
            Statement::TSTypeAliasDeclaration(alias) if alias.id.name.as_str() == target_name => {
                if let TSType::TSTypeLiteral(literal) = &alias.type_annotation {
                    return Some(&literal.members);
                }
            }
            Statement::ExportDeclaration(export) => match &export.declaration {
                Declaration::TSInterfaceDeclaration(interface)
                    if is_matching_interface(interface, target_name) =>
                {
                    return Some(&interface.body.body);
                }
                Declaration::TSTypeAliasDeclaration(alias)
                    if is_matching_type_alias(alias, target_name) =>
                {
                    if let TSType::TSTypeLiteral(literal) = &alias.type_annotation {
                        return Some(&literal.members);
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }
    None
}

fn is_matching_interface(interface: &TSInterfaceDeclaration<'_>, target_name: &str) -> bool {
    interface.id.name.as_str() == target_name
}

fn is_matching_type_alias(alias: &TSTypeAliasDeclaration<'_>, target_name: &str) -> bool {
    alias.id.name.as_str() == target_name
}

fn build_prop_member(
    script_source: &str,
    signature_node: &TSSignature<'_>,
    jsdocs_by_attachment: &HashMap<u32, ResolvedJsDoc>,
    bindable_set: &HashSet<&str>,
    defaults_by_prop: &HashMap<String, String>,
) -> Option<MemberDoc> {
    match signature_node {
        TSSignature::TSPropertySignature(property) => {
            let member_name = property_key_static_name(script_source, &property.key)?;
            let mut resolved = jsdocs_by_attachment
                .get(&property.span.start)
                .cloned()
                .unwrap_or_default();
            if resolved.docs.is_internal {
                return None;
            }
            if resolved.docs.default_value.is_none()
                && let Some(default_val) = defaults_by_prop.get(&member_name)
            {
                resolved.docs.default_value = Some(default_val.clone());
            }
            let readonly_prefix = if property.readonly { "readonly " } else { "" };
            let optional_mark = if property.optional { "?" } else { "" };
            let type_suffix =
                property
                    .type_annotation
                    .as_deref()
                    .map_or_else(String::new, |annotation| {
                        format!(
                            ": {}",
                            slice_span(script_source, annotation.type_annotation.span()).trim()
                        )
                    });
            let is_bindable = bindable_set.contains(member_name.as_str());
            Some(MemberDoc {
                name: member_name.clone(),
                kind: MemberKind::Prop,
                signature: format!("{readonly_prefix}{member_name}{optional_mark}{type_suffix}"),
                is_optional: property.optional,
                is_readonly: property.readonly,
                is_static: false,
                is_bindable,
                deprecated: resolved.deprecated,
                docs: resolved.docs,
            })
        }
        TSSignature::TSMethodSignature(method) => {
            let member_name = property_key_static_name(script_source, &method.key)?;
            let resolved = jsdocs_by_attachment
                .get(&method.span.start)
                .cloned()
                .unwrap_or_default();
            if resolved.docs.is_internal {
                return None;
            }
            let raw_sig = slice_span(script_source, method.span)
                .trim()
                .trim_end_matches([';', ','])
                .to_owned();
            Some(MemberDoc {
                name: member_name,
                kind: MemberKind::Prop,
                signature: raw_sig,
                is_optional: method.optional,
                is_readonly: false,
                is_static: false,
                is_bindable: false,
                deprecated: resolved.deprecated,
                docs: resolved.docs,
            })
        }
        _ => None,
    }
}

fn extract_instance_script_exports(relative_path: &str, script_source: &str) -> Vec<MemberDoc> {
    let Ok(mut docs) =
        extract_typescript_module_docs(relative_path, SourceType::ts(), script_source)
    else {
        return Vec::new();
    };
    let Some(module_doc) = docs.pop() else {
        return Vec::new();
    };
    module_doc
        .symbols
        .into_iter()
        .filter(|symbol| !symbol.docs.is_internal)
        .filter_map(|symbol| match symbol.kind {
            SymbolKind::Function => Some(MemberDoc {
                name: symbol.name,
                kind: MemberKind::Method,
                signature: strip_export_prefix(&symbol.signature, "function "),
                is_optional: false,
                is_readonly: false,
                is_static: false,
                is_bindable: false,
                deprecated: symbol.deprecated,
                docs: symbol.docs,
            }),
            SymbolKind::Constant | SymbolKind::Variable => Some(MemberDoc {
                name: symbol.name,
                kind: MemberKind::Property,
                signature: strip_export_prefix(&symbol.signature, ""),
                is_optional: false,
                is_readonly: symbol.kind == SymbolKind::Constant,
                is_static: false,
                is_bindable: false,
                deprecated: symbol.deprecated,
                docs: symbol.docs,
            }),
            _ => None,
        })
        .collect()
}

fn strip_export_prefix(signature: &str, keyword: &str) -> String {
    let without_export = signature.strip_prefix("export ").unwrap_or(signature);
    let without_async = without_export
        .strip_prefix("async ")
        .map_or((false, without_export), |rest| (true, rest));
    let body = if keyword.is_empty() {
        without_async
            .1
            .strip_prefix("const ")
            .or_else(|| without_async.1.strip_prefix("let "))
            .or_else(|| without_async.1.strip_prefix("var "))
            .unwrap_or(without_async.1)
    } else {
        without_async
            .1
            .strip_prefix(keyword)
            .unwrap_or(without_async.1)
    };
    if without_async.0 {
        format!("async {body}")
    } else {
        body.to_owned()
    }
}

fn property_key_static_name(script_source: &str, key: &PropertyKey<'_>) -> Option<String> {
    key.static_name()?;
    Some(
        slice_span(script_source, key.span())
            .trim()
            .trim_matches(['"', '\''])
            .to_owned(),
    )
}

fn slice_span(source: &str, span: Span) -> &str {
    let start = usize::try_from(span.start).unwrap_or(0);
    let end = usize::try_from(span.end).unwrap_or(source.len());
    source.get(start..end).unwrap_or("")
}
