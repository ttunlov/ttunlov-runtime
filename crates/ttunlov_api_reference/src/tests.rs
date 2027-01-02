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
    assert_eq!(
        module.symbols[0].signature,
        "export default Button satisfies Component<Props>"
    );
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
    assert!(mixed_modules.iter().any(|m| m.path == "mixed.d.ts"));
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

    let export_first_with_module_tag = r"
/**
 * Internal type definitions.
 *
 * @module
 * @internal
 */
export interface SecretConfig {
  readonly token: string;
}
";
    let export_first_modules = extract_module_docs(
        "src/_sub/types.ts",
        SourceLanguage::TypeScript,
        export_first_with_module_tag,
    )
    .expect("extract export-first with @module @internal");
    assert_eq!(export_first_modules.len(), 1);
    assert!(export_first_modules[0].is_internal);

    let ambient_internal = r"
/**
 * Internal boot helper declarations.
 *
 * @module
 * @internal
 */
declare function __ttunlov_internal_helper(): void;
";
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
    let source = r"
/**
 * Reads a host resource.
 *
 * @supports windows native linux
 */
export function readHostResource(): void {}
";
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
 * Standard path utilities.
 *
 * @module ttunlov:platform/path
 * @category Platform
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
    assert_eq!(modules[0].category.as_deref(), Some("Platform"));
    assert_eq!(
        modules[0].summary.as_deref(),
        Some("Standard path utilities.")
    );
    assert_eq!(modules[0].symbols.len(), 1);
    assert_eq!(modules[0].symbols[0].docs.summary, None);
    assert_eq!(
        modules[0].source_file.as_deref(),
        Some("stdlib/platform/path.ts")
    );
}

#[test]
fn separates_constants_variables_and_as_const_object_enums() {
    let source = r#"
/**
 * Numeric constant.
 * @defaultValue 42
 */
export const MAX_RETRIES: number = 42;

/** Mutable counter. */
export let activeCount: number = 0;

/**
 * Byte order enum.
 */
export const BYTE_ORDERS = {
  /** Big endian. */
  bigEndian: "big-endian",
  /**
   * Little endian.
   * @deprecated Use bigEndian instead.
   */
  littleEndian: "little-endian",
} as const;
"#;
    let modules = extract_module_docs("src/values.ts", SourceLanguage::TypeScript, source)
        .expect("extract values.ts");
    let symbols = &modules[0].symbols;
    assert_eq!(symbols.len(), 3);

    let max_retries = symbols.iter().find(|s| s.name == "MAX_RETRIES").unwrap();
    assert_eq!(max_retries.kind, SymbolKind::Constant);
    assert_eq!(
        max_retries.signature,
        "export const MAX_RETRIES: number = 42"
    );
    assert_eq!(max_retries.docs.default_value.as_deref(), Some("42"));

    let active_count = symbols.iter().find(|s| s.name == "activeCount").unwrap();
    assert_eq!(active_count.kind, SymbolKind::Variable);
    assert_eq!(active_count.signature, "export let activeCount: number = 0");

    let byte_orders = symbols.iter().find(|s| s.name == "BYTE_ORDERS").unwrap();
    assert_eq!(byte_orders.kind, SymbolKind::Enum);
    assert_eq!(byte_orders.signature, "export const BYTE_ORDERS");
    assert_eq!(byte_orders.members.len(), 2);
    assert_eq!(byte_orders.members[0].name, "bigEndian");
    assert_eq!(
        byte_orders.members[0].signature,
        "bigEndian = \"big-endian\""
    );
    assert_eq!(
        byte_orders.members[0].docs.summary.as_deref(),
        Some("Big endian.")
    );
    assert_eq!(byte_orders.members[1].name, "littleEndian");
    assert_eq!(
        byte_orders.members[1].deprecated.as_deref(),
        Some("Use bigEndian instead.")
    );
}

#[test]
fn extracts_tsdoc_remarks_type_params_release_stages_and_module_metadata() {
    let source = r"
/**
 * Demo module.
 *
 * @module ttunlov:demo/mod
 * @beta
 * @since 0.2.0
 * @deprecated Use v2 instead.
 * @remarks
 * Detailed module remarks.
 * @example
 * ```ts
 * console.log(1);
 * ```
 * @see {@link identity}
 */

/**
 * Identity helper.
 *
 * @typeParam Value - Value type to preserve.
 * @param input - Input value.
 * @returns Same value.
 * @remarks
 * Preserves exact reference identity.
 * @experimental
 * @since 0.3.0
 */
export function identity<Value>(input: Value): Value {
  return input;
}
";
    let modules = extract_module_docs("stdlib/demo/mod.ts", SourceLanguage::TypeScript, source)
        .expect("extract demo/mod.ts");
    let module = &modules[0];
    assert_eq!(module.path, "ttunlov:demo/mod");
    assert_eq!(module.source_file.as_deref(), Some("stdlib/demo/mod.ts"));
    assert_eq!(module.release_stage, Some(crate::model::ReleaseStage::Beta));
    assert_eq!(module.since.as_deref(), Some("0.2.0"));
    assert_eq!(module.deprecated.as_deref(), Some("Use v2 instead."));
    assert_eq!(module.remarks.as_deref(), Some("Detailed module remarks."));
    assert_eq!(module.examples.len(), 1);
    assert_eq!(module.see, vec!["{@link identity}"]);

    let identity = &module.symbols[0];
    assert_eq!(
        identity.docs.release_stage,
        Some(crate::model::ReleaseStage::Experimental)
    );
    assert_eq!(identity.docs.since.as_deref(), Some("0.3.0"));
    assert_eq!(
        identity.docs.remarks.as_deref(),
        Some("Preserves exact reference identity.")
    );
    assert_eq!(identity.docs.type_params.len(), 1);
    assert_eq!(identity.docs.type_params[0].name, "Value");
    assert_eq!(
        identity.docs.type_params[0].description,
        "Value type to preserve."
    );
}

#[test]
fn classifies_error_subclasses_and_formats_svelte_component_signatures() {
    let source = r"
export class BaseTransportError extends Error {}
export class SocketTimeoutError extends BaseTransportError {}
export class TransportClient {}
";
    let modules = extract_module_docs("src/net.ts", SourceLanguage::TypeScript, source)
        .expect("extract net.ts");
    let symbols = &modules[0].symbols;
    assert_eq!(
        symbols
            .iter()
            .find(|s| s.name == "BaseTransportError")
            .unwrap()
            .kind,
        SymbolKind::Error
    );
    assert_eq!(
        symbols
            .iter()
            .find(|s| s.name == "SocketTimeoutError")
            .unwrap()
            .kind,
        SymbolKind::Error
    );
    assert_eq!(
        symbols
            .iter()
            .find(|s| s.name == "TransportClient")
            .unwrap()
            .kind,
        SymbolKind::Class
    );

    let svelte_source = r#"
<script lang="ts">
  interface Props {
    readonly title: string;
  }
  const { title }: Props = $props();
</script>
<h1>{title}</h1>
"#;
    let svelte_modules =
        extract_module_docs("src/Dialog.svelte", SourceLanguage::Svelte, svelte_source)
            .expect("extract Dialog.svelte");
    let component = &svelte_modules[0].symbols[0];
    assert_eq!(component.kind, SymbolKind::Component);
    assert_eq!(
        component.signature,
        "export default Dialog satisfies Component<Props>"
    );
    assert_eq!(component.parameters, []);
}

#[test]
fn extracts_first_class_svelte_component_props_bindables_generics_and_instance_exports() {
    let source = r#"
<!--
  @component
  Accessible modal dialog component.

  @beta
  @since 0.2.0
  @supports native linux macos windows
  @category UI Components
  @typeParam Item - Header snippet context record.
-->
<script module lang="ts">
  export const DEFAULT_WIDTH: string = "32rem";
</script>

<script lang="ts" generics="Item">
  import type { Snippet } from "svelte";

  interface Props {
    /** Controls open state. */
    isOpen?: boolean;
    /** Optional header snippet. */
    readonly header?: Snippet<[Item]>;
    /** Main body content. */
    readonly children: Snippet;
  }

  let { isOpen = $bindable(false), header, children }: Props = $props();

  /** Moves focus into the dialog. */
  export function focus(): void {}
</script>

<dialog open={isOpen}>{@render children()}</dialog>
"#;
    let modules = extract_module_docs("ui/DialogModal.svelte", SourceLanguage::Svelte, source)
        .expect("extract DialogModal.svelte");
    assert_eq!(modules.len(), 1);
    let module = &modules[0];
    assert_eq!(module.path, "ui/DialogModal.svelte");
    assert_eq!(module.category.as_deref(), Some("UI Components"));

    let component = &module.symbols[0];
    assert_eq!(component.kind, SymbolKind::Component);
    assert_eq!(component.name, "DialogModal");
    assert_eq!(
        component.signature,
        "export default DialogModal satisfies Component<Props<Item>, Exports, \"isOpen\">"
    );
    assert_eq!(component.type_parameters, vec!["Item"]);
    assert_eq!(
        component.docs.summary.as_deref(),
        Some("Accessible modal dialog component.")
    );
    assert_eq!(
        component.docs.release_stage,
        Some(crate::model::ReleaseStage::Beta)
    );
    assert_eq!(component.docs.since.as_deref(), Some("0.2.0"));
    assert_eq!(component.docs.type_params.len(), 1);
    assert_eq!(component.members.len(), 4);

    let is_open = &component.members[0];
    assert_eq!(is_open.kind, crate::model::MemberKind::Prop);
    assert_eq!(is_open.name, "isOpen");
    assert!(is_open.is_bindable);
    assert_eq!(is_open.docs.default_value.as_deref(), Some("`false`"));

    let focus = &component.members[3];
    assert_eq!(focus.kind, crate::model::MemberKind::Method);
    assert_eq!(focus.name, "focus");
    assert_eq!(focus.signature, "focus(): void");

    let module_const = &module.symbols[1];
    assert_eq!(module_const.kind, SymbolKind::Constant);
    assert_eq!(module_const.name, "DEFAULT_WIDTH");
}
