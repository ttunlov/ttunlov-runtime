use super::extractor::{SourceLanguage, extract_module_docs};
use super::model::{MemberKind, SymbolKind};

#[test]
fn extracts_typescript_symbols_jsdoc_and_skips_internal() {
    let source = r#"
/**
 * Math utilities for **vectors** and scalars.
 *
 * @supports windows linux macos
 */
import type { Unused } from "./unused.ts";

/**
 * Adds two numbers together.
 *
 * @param left - First operand
 * @param right - Second operand
 * @returns The sum of both operands
 * @supports linux windows
 * @example
 * ```ts
 * const total = add(1, 2);
 * ```
 */
export function add(left: number, right: number = 0): number {
  return left + right;
}

/**
 * @internal
 */
export function secretHelper(): void {}

/**
 * A 2D point.
 */
export interface Point {
  /** Horizontal coordinate. */
  readonly x: number;
  y?: number;
}

/**
 * Mutable counter.
 * @deprecated Use `Signal` instead.
 */
export class Counter {
  private secret = 0;
  readonly label: string;
  constructor(label: string) {
    this.label = label;
  }
  /** Increments the counter. */
  increment(step: number = 1): number {
    this.secret += step;
    return this.secret;
  }
}

export type Identifier = string | number;
export const VERSION: string = "1.0.0";
export { something } from "./other.ts";
"#;

    let mut modules = extract_module_docs("src/math.ts", SourceLanguage::TypeScript, source)
        .expect("extract module doc");
    assert_eq!(modules.len(), 1);
    let module = modules.pop().expect("one module");
    assert_eq!(module.path, "src/math.ts");
    assert_eq!(module.supports, vec!["linux", "macos", "windows"]);
    assert!(
        module
            .summary
            .as_deref()
            .is_some_and(|text| text.contains("Math utilities"))
    );

    // `secretHelper` is marked `@internal` and must be surfaced with `docs.is_internal == true`
    // so downstream consumers (such as `ttunlov api-reference`) can decide whether to filter it.
    let secret_helper = module
        .symbols
        .iter()
        .find(|s| s.name == "secretHelper")
        .expect("secretHelper symbol");
    assert!(secret_helper.docs.is_internal);

    let add_fn = module
        .symbols
        .iter()
        .find(|s| s.name == "add")
        .expect("add function");
    assert_eq!(add_fn.kind, SymbolKind::Function);
    assert_eq!(add_fn.parameters.len(), 2);
    assert_eq!(
        add_fn.parameters[0].description.as_deref(),
        Some("First operand")
    );
    assert!(add_fn.parameters[1].is_optional);
    assert_eq!(add_fn.return_type.as_deref(), Some("number"));
    assert_eq!(
        add_fn.docs.returns.as_deref(),
        Some("The sum of both operands")
    );
    assert_eq!(add_fn.docs.examples.len(), 1);
    assert_eq!(add_fn.docs.supports, vec!["linux", "windows"]);

    let counter = module
        .symbols
        .iter()
        .find(|s| s.name == "Counter")
        .expect("Counter class");
    assert_eq!(counter.deprecated.as_deref(), Some("Use `Signal` instead."));
    // Private field `secret` must be excluded from public class members.
    assert!(!counter.members.iter().any(|m| m.name == "secret"));
    assert!(counter.members.iter().any(|m| m.name == "increment"));

    let point = module
        .symbols
        .iter()
        .find(|s| s.name == "Point")
        .expect("Point interface");
    assert_eq!(point.kind, SymbolKind::Interface);
    assert_eq!(point.members.len(), 2);
    assert!(point.members[0].is_readonly);
    assert!(point.members[1].is_optional);
}

#[test]
fn extracts_svelte_component_props_and_module_exports() {
    let source = r#"
<script module lang="ts">
  /** Shared button variant names. */
  export type ButtonVariant = "primary" | "secondary";
</script>

<script lang="ts">
  /** Interactive button component. */
  interface Props {
    label: string;
    variant?: ButtonVariant;
  }
  let { label, variant = "primary" }: Props = $props();
</script>

<button>{label}</button>
"#;

    let mut modules = extract_module_docs("src/Button.svelte", SourceLanguage::Svelte, source)
        .expect("extract svelte component doc");
    assert_eq!(modules.len(), 1);
    let module = modules.pop().expect("one module");
    assert_eq!(module.symbols.len(), 2);
    assert_eq!(module.symbols[0].kind, SymbolKind::Component);
    assert_eq!(module.symbols[0].name, "Button");
    assert!(module.symbols[0].signature.contains("props: Props"));
    assert_eq!(module.symbols[1].kind, SymbolKind::TypeAlias);
    assert_eq!(module.symbols[1].name, "ButtonVariant");
}

#[test]
fn extracts_distinct_signature_member_kinds() {
    let source = r"
declare var Widget: WidgetConstructor;

interface Widget {
  (input: string): number;
  [index: number]: string;
}

interface WidgetConstructor {
  new (label: string): Widget;
}

declare function parse(value: string): number;
declare function parse(value: number): string;
";

    let mut modules =
        extract_module_docs("widget.d.ts", SourceLanguage::TypeScriptDeclaration, source)
            .expect("extract declaration file");
    assert_eq!(modules.len(), 1);
    let module = modules.pop().expect("ambient module");

    let widget_iface = module
        .symbols
        .iter()
        .find(|s| s.name == "Widget" && s.kind == SymbolKind::Interface)
        .expect("Widget interface");
    assert!(
        widget_iface
            .members
            .iter()
            .any(|m| m.kind == MemberKind::CallSignature)
    );
    assert!(
        widget_iface
            .members
            .iter()
            .any(|m| m.kind == MemberKind::IndexSignature)
    );

    let widget_ctor = module
        .symbols
        .iter()
        .find(|s| s.name == "WidgetConstructor")
        .expect("WidgetConstructor interface");
    assert!(
        widget_ctor
            .members
            .iter()
            .any(|m| m.kind == MemberKind::ConstructSignature)
    );
}

#[test]
fn resolves_module_jsdoc_structurally_and_preserves_mixed_ambient_declarations() {
    let long_header_source = r#"
// Copyright 2026 Example Project Contributors. Licensed under MIT OR Apache-2.0.
// This header intentionally exceeds sixty-four bytes before the module JSDoc block.
/**
 * Module documentation after a long license header.
 */
import type { Foo } from "./foo.ts";

export const VALUE: number = 42;
"#;
    let modules = extract_module_docs(
        "src/header.ts",
        SourceLanguage::TypeScript,
        long_header_source,
    )
    .expect("extract header.ts");
    assert_eq!(
        modules[0].summary.as_deref(),
        Some("Module documentation after a long license header.")
    );

    let ambient_first_symbol = r"/** Symbol doc only. */
interface SoloAmbient {
  id: number;
}
";
    let ambient_modules = extract_module_docs(
        "solo.d.ts",
        SourceLanguage::TypeScriptDeclaration,
        ambient_first_symbol,
    )
    .expect("extract solo.d.ts");
    assert_eq!(ambient_modules[0].summary, None);
    assert_eq!(
        ambient_modules[0].symbols[0].docs.summary.as_deref(),
        Some("Symbol doc only.")
    );

    let mixed_dts = r#"
/** Scoped module docs. */
declare module "example:scoped" {
  export function hello(): void;
}

/** Ambient global helper. */
declare function globalHelper(): void;
"#;
    let mixed_modules = extract_module_docs(
        "mixed.d.ts",
        SourceLanguage::TypeScriptDeclaration,
        mixed_dts,
    )
    .expect("mixed.d.ts");
    assert_eq!(mixed_modules.len(), 2);
    assert!(mixed_modules.iter().any(|m| m.path == "example:scoped"));
    assert!(mixed_modules.iter().any(|m| m.path == "globalThis/mixed"));
}

#[test]
fn flags_modules_marked_internal_at_module_level() {
    let with_import = r#"
/**
 * Internal helper module.
 *
 * @internal
 */
import type { Foo } from "./foo.ts";

export function secretHelper(value: Foo): Foo {
  return value;
}
"#;
    let with_import_modules =
        extract_module_docs("src/_internal.ts", SourceLanguage::TypeScript, with_import)
            .expect("extract with import");
    assert_eq!(with_import_modules.len(), 1);
    assert!(with_import_modules[0].is_internal);

    let export_first_with_module_tag = r#"
/**
 * Internal type definitions.
 *
 * @module
 * @internal
 */
export interface SecretConfig {
  readonly token: string;
}
"#;
    let export_first_modules = extract_module_docs(
        "src/_sub/types.ts",
        SourceLanguage::TypeScript,
        export_first_with_module_tag,
    )
    .expect("extract export-first with @module @internal");
    assert_eq!(export_first_modules.len(), 1);
    assert!(export_first_modules[0].is_internal);

    let ambient_internal = r#"
/**
 * Internal boot helper declarations.
 *
 * @module
 * @internal
 */
declare function __ttunlov_internal_helper(): void;
"#;
    let ambient_modules = extract_module_docs(
        "internal/boot_helpers.d.ts",
        SourceLanguage::TypeScriptDeclaration,
        ambient_internal,
    )
    .expect("extract internal ambient d.ts");
    assert_eq!(ambient_modules.len(), 1);
    assert!(ambient_modules[0].is_internal);
}

#[test]
fn sorts_native_support_token_before_platform_tokens() {
    let source = r#"
/**
 * Reads a host resource.
 *
 * @supports windows native linux
 */
export function readHostResource(): void {}
"#;
    let modules = extract_module_docs("src/host.ts", SourceLanguage::TypeScript, source)
        .expect("extract host.ts");
    assert_eq!(modules.len(), 1);
    let symbol = modules[0]
        .symbols
        .iter()
        .find(|entry| entry.name == "readHostResource")
        .expect("readHostResource symbol");
    assert_eq!(symbol.docs.supports, vec!["native", "linux", "windows"]);
}

#[test]
fn does_not_attach_explicit_module_jsdoc_to_first_export() {
    let source = r#"
/**
 * `ttunlov:platform/path`: Standard path utilities.
 *
 * @module
 */
export { join } from "ttunlov:platform/_path/operations";
"#;
    let modules = extract_module_docs(
        "stdlib/platform/path.ts",
        SourceLanguage::TypeScript,
        source,
    )
    .expect("extract path.ts");
    assert_eq!(modules.len(), 1);
    assert_eq!(modules[0].path, "ttunlov:platform/path");
    assert_eq!(
        modules[0].summary.as_deref(),
        Some("`ttunlov:platform/path`: Standard path utilities.")
    );
    assert_eq!(modules[0].symbols.len(), 1);
    assert_eq!(modules[0].symbols[0].docs.summary, None);
}
