//! Canonical JSON intermediate representation for `ttunlov api-reference`.

use serde::Serialize;

/// Release stability stage declared via `@experimental`, `@alpha`, `@beta`, or `@public`.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ReleaseStage {
    /// Experimental API subject to change or removal without notice.
    Experimental,
    /// Early preview API subject to breaking changes.
    Alpha,
    /// Preview API approaching stabilization.
    Beta,
    /// Stable public API.
    Public,
}

/// Extracted public API surface for a single TypeScript or Svelte 5 module.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleDoc {
    /// Relative POSIX-style module path or virtual specifier (for example `"ttunlov:crypto/digest"`).
    pub path: String,
    /// Underlying relative POSIX-style source file path when distinct from `path`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_file: Option<String>,
    /// Optional explicit `@category` grouping label for navigation and index sections.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    /// Optional leading module-level `JSDoc` description.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    /// Optional `@remarks` detailed notes block on the module comment.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remarks: Option<String>,
    /// Optional `@deprecated` note on the module comment.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deprecated: Option<String>,
    /// Optional release stage modifier (`@experimental`, `@alpha`, `@beta`, `@public`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_stage: Option<ReleaseStage>,
    /// Optional `@since` version note on the module comment.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub since: Option<String>,
    /// Parsed `@example` blocks on the module comment.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub examples: Vec<String>,
    /// Parsed `@see` references on the module comment.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub see: Vec<String>,
    /// Platform or environment tokens declared via module-level `@supports`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub supports: Vec<String>,
    /// Whether the module itself is tagged `@internal` or `@ignore`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_internal: bool,
    /// Exported symbols declared in this module.
    pub symbols: Vec<SymbolDoc>,
}

/// Architectural category of an exported API symbol.
///
/// Variant declaration order defines the canonical display and sort order.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum SymbolKind {
    /// Exported re-export (`export { ... } from ...` or `export * from ...`).
    ReExport,
    /// Exported `const` binding.
    Constant,
    /// Exported `let` or `var` binding.
    Variable,
    /// Exported `enum` declaration or `as const` literal-value enum object.
    Enum,
    /// Exported `type` alias declaration.
    TypeAlias,
    /// Exported `interface` declaration.
    Interface,
    /// Exported Svelte 5 component (`.svelte`).
    Component,
    /// Exported `Error` subclass declaration.
    Error,
    /// Exported `class` declaration.
    Class,
    /// Exported `function` declaration.
    Function,
}

/// Documented exported symbol within a [`ModuleDoc`].
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SymbolDoc {
    /// Exported symbol identifier (or `"default"` for anonymous default exports).
    pub name: String,
    /// Declaration category.
    pub kind: SymbolKind,
    /// Compact TypeScript declaration signature.
    pub signature: String,
    /// Whether this symbol is exported via `export default`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_default_export: bool,
    /// Whether this function is `async`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_async: bool,
    /// Whether this class is `abstract`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_abstract: bool,
    /// Optional `@deprecated` note (empty string when `@deprecated` has no reason text).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deprecated: Option<String>,
    /// Parsed leading `JSDoc` block.
    pub docs: JsDocComment,
    /// Declared generic type parameters, if any.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub type_parameters: Vec<String>,
    /// Function parameters (for [`SymbolKind::Function`]).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub parameters: Vec<ParameterDoc>,
    /// Declared return type (for [`SymbolKind::Function`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub return_type: Option<String>,
    /// Members of a class, interface, or enum.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub members: Vec<MemberDoc>,
    /// Source file coordinate where the symbol is declared.
    pub source: SourceLocation,
}

impl SymbolDoc {
    /// Constructs a [`SymbolDoc`] with empty collections and false flags for optional fields.
    #[must_use]
    pub fn new(name: String, kind: SymbolKind, signature: String, source: SourceLocation) -> Self {
        Self {
            name,
            kind,
            signature,
            is_default_export: false,
            is_async: false,
            is_abstract: false,
            deprecated: None,
            docs: JsDocComment::default(),
            type_parameters: Vec::new(),
            parameters: Vec::new(),
            return_type: None,
            members: Vec::new(),
            source,
        }
    }
}

/// Parsed `JSDoc` block attached to a symbol or member.
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsDocComment {
    /// Leading Markdown summary / description text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    /// Detailed `@remarks` notes block.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remarks: Option<String>,
    /// Parsed `@param` descriptions keyed by parameter name (used during extraction to populate
    /// [`ParameterDoc::description`]; skipped during serialization to avoid duplication).
    #[serde(skip)]
    pub params: Vec<JsDocParam>,
    /// Parsed `@typeParam` / `@template` descriptions.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub type_params: Vec<JsDocParam>,
    /// Parsed `@returns` / `@return` description.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub returns: Option<String>,
    /// Parsed `@throws` / `@exception` notes.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub throws: Vec<String>,
    /// Parsed `@example` blocks.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub examples: Vec<String>,
    /// Parsed `@see` references.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub see: Vec<String>,
    /// Parsed `@default` / `@defaultValue` note.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_value: Option<String>,
    /// Parsed `@since` version note.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub since: Option<String>,
    /// Optional release stage modifier (`@experimental`, `@alpha`, `@beta`, `@public`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_stage: Option<ReleaseStage>,
    /// Platform or environment tokens declared via `@supports` (split on whitespace, sorted).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub supports: Vec<String>,
    /// Whether `@internal` or `@ignore` was present on this comment.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_internal: bool,
}

/// Single `@param` tag extracted from `JSDoc`.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsDocParam {
    /// Parameter name.
    pub name: String,
    /// Parameter description Markdown.
    pub description: String,
}

/// Documented function or method parameter.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParameterDoc {
    /// Parameter binding name (or destructuring pattern text).
    pub name: String,
    /// Explicit TypeScript type annotation, if present.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub type_annotation: Option<String>,
    /// Whether the parameter is optional (`?` or has a default value).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_optional: bool,
    /// Whether the parameter is a rest parameter (`...args`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_rest: bool,
    /// Default initializer expression, if present.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_value: Option<String>,
    /// Matching `@param` description from `JSDoc`, if present.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// Category of a class, interface, or enum member.
///
/// Variant declaration order defines the canonical display and sort order.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum MemberKind {
    /// Svelte 5 component prop (`$props()`).
    Prop,
    /// Class constructor (`constructor(...)`).
    Constructor,
    /// Class or interface property.
    Property,
    /// Class or interface getter (`get foo()`).
    Getter,
    /// Class or interface setter (`set foo(value)`).
    Setter,
    /// Class or interface method.
    Method,
    /// Interface call signature (`(...): Return`).
    CallSignature,
    /// Interface index signature (`[key: K]: V`).
    IndexSignature,
    /// Interface construct signature (`new (...): Instance`).
    ConstructSignature,
    /// TypeScript enum member.
    EnumMember,
}

/// Documented member of a class, interface, enum, or Svelte component.
#[allow(clippy::struct_excessive_bools)] // Canonical serde DTO mirroring independent JSON boolean flags.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberDoc {
    /// Member name (for example `"length"`, `"constructor"`, or `"get"`).
    pub name: String,
    /// Member category.
    pub kind: MemberKind,
    /// Compact TypeScript signature for this member.
    pub signature: String,
    /// Whether the member is optional (`?`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_optional: bool,
    /// Whether the member is `readonly`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_readonly: bool,
    /// Whether the member is `static`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_static: bool,
    /// Whether this Svelte 5 component prop is two-way bindable (`$bindable()`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_bindable: bool,
    /// Optional `@deprecated` note (empty string when `@deprecated` has no reason text).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deprecated: Option<String>,
    /// Parsed leading `JSDoc` block for this member.
    pub docs: JsDocComment,
}

/// One-based source location for a symbol declaration.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceLocation {
    /// Relative POSIX-style file path.
    pub file: String,
    /// One-based line number.
    pub line: u32,
    /// One-based column number.
    pub column: u32,
}
