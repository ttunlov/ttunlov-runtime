use ttunlov_svelte_compiler::{
    SvelteTarget, compile_svelte_component_for_browser, compile_svelte_component_for_target,
    compile_svelte_ts_module_for_target, emit_virtual_tsx, extract_svelte_scripts,
};

#[test]
fn compiles_client_component_with_runes_and_sourcemap() {
    let source = r#"<script lang="ts">
  interface Props {
    readonly initial: number;
  }

  let { initial }: Props = $props();
  let count = $state(initial);
  const doubled = $derived(count * 2);

  function increment(): void {
    count += 1;
  }

  $effect(() => {
    console.log(count);
  });
</script>

<button type="button" onclick={increment}>
  Count: {count} / Doubled: {doubled}
</button>
"#;

    let output =
        compile_svelte_component_for_target("Counter.svelte", source, SvelteTarget::Client)
            .expect("counter component should compile for client target");

    assert!(
        output.code.contains("svelte/internal/client"),
        "expected svelte/internal/client import:\n{}",
        output.code
    );
    assert!(
        output.code.contains("export default function Counter"),
        "expected default export Counter:\n{}",
        output.code
    );
    assert!(output.scoped_css.is_none());
    assert!(output.scope_class.is_none());
    assert!(
        !output
            .code
            .contains("globalThis.__ttunlov_register_component_css"),
        "component without <style> should not emit Blitz CSS hook"
    );

    let explicit_client =
        compile_svelte_component_for_target("Counter.svelte", source, SvelteTarget::Client)
            .expect("explicit client target should match default");
    assert_eq!(output, explicit_client);

    let parsed_map: serde_json::Value =
        serde_json::from_str(&output.sourcemap_json).expect("valid V3 sourcemap JSON");
    assert_eq!(parsed_map["version"], 3);
    assert_eq!(parsed_map["sources"][0], "Counter.svelte");
}

#[test]
fn compiles_control_flow_blocks_and_snippets() {
    let source = r#"<script lang="ts">
  let items = $state(["alpha", "beta"]);
  let mode = $state("list");
  let pending = Promise.resolve("ok");
</script>

{#snippet badge(label: string)}
  <span class="badge">{label}</span>
{/snippet}

{#if mode === "list"}
  <ul>
    {#each items as item, index (item)}
      <li>{@render badge(item)} #{index}</li>
    {:else}
      <li>Empty</li>
    {/each}
  </ul>
{:else if mode === "async"}
  {#await pending}
    <p>Loading...</p>
  {:then value}
    <p>{value}</p>
  {:catch error}
    <p>{error}</p>
  {/await}
{:else}
  <p>Idle</p>
{/if}
"#;

    let output = compile_svelte_component_for_target("Blocks.svelte", source, SvelteTarget::Client)
        .expect("control-flow blocks should compile");

    assert!(output.code.contains("svelte/internal/client"));
    assert!(output.code.contains("$.if("));
    assert!(output.code.contains("$.each("));
    assert!(output.code.contains("$.await("));
    assert!(output.code.contains("badge("));
}

#[test]
fn compiles_server_component_importing_svelte_internal_server() {
    let source = r#"<script lang="ts">
  let { title }: { readonly title: string } = $props();
</script>

<svelte:head>
  <title>{title}</title>
</svelte:head>

<article class="card">
  <h1>{title}</h1>
</article>

<style>
  .card {
    color: crimson;
  }
</style>
"#;

    let output =
        compile_svelte_component_for_target("SsrPage.svelte", source, SvelteTarget::Server)
            .expect("SSR component should compile for server target");

    assert!(
        output.code.contains("svelte/internal/server"),
        "expected svelte/internal/server import:\n{}",
        output.code
    );
    assert!(
        !output.code.contains("svelte/internal/client"),
        "server output should not import svelte/internal/client:\n{}",
        output.code
    );
    assert!(
        !output
            .code
            .contains("globalThis.__ttunlov_register_component_css"),
        "server output should not emit client Blitz CSS hook:\n{}",
        output.code
    );

    let scope_class = output
        .scope_class
        .expect("server component with <style> should report scope_class");
    assert!(scope_class.starts_with("svelte-"));

    let scoped_css = output
        .scoped_css
        .expect("server component with <style> should return scoped_css");
    assert!(scoped_css.contains(&format!(".card.{scope_class}")));
    assert!(
        output.code.contains("const $$ttunlov_css = {"),
        "server output with <style> should define $$ttunlov_css:\n{}",
        output.code
    );
    assert!(
        output
            .code
            .contains("$$renderer.global.css.add($$ttunlov_css);"),
        "server output with <style> should register CSS on $$renderer.global.css:\n{}",
        output.code
    );

    let decoded_map = sourcemap::SourceMap::from_slice(output.sourcemap_json.as_bytes())
        .expect("server sourcemap should remain valid V3 JSON after CSS registration");
    assert_eq!(decoded_map.get_source(0), Some("SsrPage.svelte"));
}

#[test]
fn injects_blitz_css_hook_after_imports_for_client_component_with_style() {
    let source = r#"<div class="card">
  <p class="title">Hello</p>
</div>

<style>
  .card {
    background: var(--bg);
  }
  .title:hover {
    color: blue;
  }
  :global(.external-theme) {
    margin: 0;
  }
</style>
"#;

    let output = compile_svelte_component_for_target("Styled.svelte", source, SvelteTarget::Client)
        .expect("styled component should compile");

    let scope_class = output
        .scope_class
        .expect("styled component should produce deterministic scope class");
    assert!(scope_class.starts_with("svelte-"));

    let scoped_css = output.scoped_css.expect("should produce scoped CSS");
    assert!(scoped_css.contains(&format!(".card.{scope_class}")));
    assert!(scoped_css.contains(&format!(".title.{scope_class}:hover")));
    assert!(scoped_css.contains(".external-theme"));
    assert!(!scoped_css.contains(&format!(".external-theme.{scope_class}")));

    let hook_position = output
        .code
        .find("globalThis.__ttunlov_register_component_css?.(")
        .expect("client output with <style> should inject Blitz CSS hook");
    let last_import_position = output
        .code
        .rfind("import ")
        .expect("client output should contain import declarations");
    assert!(
        hook_position > last_import_position,
        "Blitz CSS hook must appear after top-level imports:\n{}",
        output.code
    );

    let decoded_map = sourcemap::SourceMap::from_slice(output.sourcemap_json.as_bytes())
        .expect("sourcemap should remain valid V3 JSON after CSS hook injection");
    assert_eq!(decoded_map.get_source(0), Some("Styled.svelte"));

    let second_output =
        compile_svelte_component_for_target("Styled.svelte", source, SvelteTarget::Client)
            .expect("second compile should succeed");
    assert_eq!(
        second_output.scope_class.as_deref(),
        Some(scope_class.as_str())
    );
}

#[test]
fn compiles_svelte_ts_runes_module_for_client_and_server() {
    let source = r"export function createCounter(initial: number = 0) {
  let count = $state(initial);
  const doubled = $derived(count * 2);
  const rawList = $state.raw<number[]>([]);

  return {
    get count() {
      return count;
    },
    get doubled() {
      return doubled;
    },
    increment(): void {
      count += 1;
    },
    snapshot() {
      return $state.snapshot(rawList);
    },
  };
}
";

    let client_output =
        compile_svelte_ts_module_for_target("counter.svelte.ts", source, SvelteTarget::Client)
            .expect(".svelte.ts module should compile for client target");

    assert!(
        client_output.code.contains("svelte/internal/client"),
        "expected svelte/internal/client import:\n{}",
        client_output.code
    );
    assert!(client_output.code.contains("$.state("));
    assert!(client_output.code.contains("$.derived("));
    assert!(client_output.code.contains("$.snapshot("));
    assert!(client_output.scoped_css.is_none());
    assert!(client_output.scope_class.is_none());

    let parsed_map: serde_json::Value =
        serde_json::from_str(&client_output.sourcemap_json).expect("valid V3 sourcemap JSON");
    assert_eq!(parsed_map["version"], 3);
    assert_eq!(parsed_map["sources"][0], "counter.svelte.ts");

    let server_output =
        compile_svelte_ts_module_for_target("counter.svelte.ts", source, SvelteTarget::Server)
            .expect(".svelte.ts module should compile for server target");
    assert!(
        !server_output.code.contains("svelte/internal/client"),
        "server module should not import svelte/internal/client:\n{}",
        server_output.code
    );
    assert!(server_output.code.contains("export function createCounter"));
}

#[test]
fn emits_virtual_tsx_with_valid_sourcemap() {
    let source = r##"<script module lang="ts">
  export const VERSION = "1.0";
</script>
<script lang="ts">
  interface Props {
    readonly title: string;
  }
  const { title }: Props = $props();
  let bg = $state("#fff");
</script>

<div style:--bg={bg}>
  <h1>{title}</h1>
</div>
"##;

    let output =
        emit_virtual_tsx("App.svelte", source).expect("virtual TSX emission should succeed");

    assert!(
        output.code.contains("export const VERSION = \"1.0\";"),
        "expected module script export in projection:\n{}",
        output.code
    );
    assert!(
        output.code.contains("interface Props"),
        "expected Props interface in projection:\n{}",
        output.code
    );
    assert!(
        output.code.contains("export default"),
        "expected default export in projection:\n{}",
        output.code
    );

    let decoded_map = sourcemap::SourceMap::from_slice(output.sourcemap_json.as_bytes())
        .expect("virtual TSX sourcemap should decode as V3 JSON");
    assert_eq!(decoded_map.get_source(0), Some("App.svelte"));
    assert!(decoded_map.get_token_count() > 0);
}

#[test]
fn extracts_svelte_scripts_and_explicit_props_type() {
    let source = r#"<script module lang="ts">
  export const DEFAULT_TITLE = "Hello";
</script>
<script lang="ts">
  export interface CardProps {
    readonly title: string;
  }
  let { title }: CardProps = $props();
</script>

<h2>{title}</h2>
"#;

    let scripts = extract_svelte_scripts("Card.svelte", source)
        .expect("extract_svelte_scripts should succeed");

    assert!(
        scripts
            .module_script
            .as_deref()
            .is_some_and(|text| text.contains("DEFAULT_TITLE"))
    );
    assert!(
        scripts
            .instance_script
            .as_deref()
            .is_some_and(|text| text.contains("interface CardProps"))
    );
    assert_eq!(scripts.props_type.as_deref(), Some("CardProps"));

    let untyped = extract_svelte_scripts("Plain.svelte", "<script>let x = 1;</script><p>{x}</p>")
        .expect("plain component without module script or typed props should succeed");
    assert!(untyped.module_script.is_none());
    assert_eq!(untyped.instance_script.as_deref(), Some("let x = 1;"));
    assert!(untyped.props_type.is_none());
}

#[test]
fn compiles_experimental_async_components_and_modules_for_client_and_server() {
    let component_source = r#"<script lang="ts">
  let { loadName }: { readonly loadName: () => Promise<string> } = $props();
  const initialName = await loadName();
  let greeting = $derived(`Hello, ${await Promise.resolve(initialName)}`);
</script>

<main>{greeting}: {await Promise.resolve("ready")}</main>

<style>
  main { color: teal; }
</style>
"#;

    let client = compile_svelte_component_for_target(
        "AsyncPage.svelte",
        component_source,
        SvelteTarget::Client,
    )
    .expect("client compilation with experimental.async should succeed");
    assert!(
        client.code.contains("svelte/internal/flags/async"),
        "expected svelte/internal/flags/async import in client output:\n{}",
        client.code
    );
    assert!(
        client.code.contains("__ttunlov_register_component_css"),
        "expected Blitz CSS hook in async client output:\n{}",
        client.code
    );

    let server = compile_svelte_component_for_target(
        "AsyncPage.svelte",
        component_source,
        SvelteTarget::Server,
    )
    .expect("server compilation with experimental.async should succeed");
    assert!(
        server.code.contains("svelte/internal/flags/async"),
        "expected svelte/internal/flags/async import in server output:\n{}",
        server.code
    );
    assert!(
        server
            .code
            .contains("$$renderer.global.css.add($$ttunlov_css)"),
        "expected server CSS registration in async server output:\n{}",
        server.code
    );

    let tsx = emit_virtual_tsx("AsyncPage.svelte", component_source)
        .expect("virtual TSX emission for async component should succeed");
    assert!(
        tsx.code.contains("async"),
        "expected async projection in virtual TSX:\n{}",
        tsx.code
    );

    let module_source = r#"
const value: number = $derived(await Promise.resolve(42));
export function readValue(): number {
  return value;
}
"#;
    let client_module = compile_svelte_ts_module_for_target(
        "async_state.svelte.ts",
        module_source,
        SvelteTarget::Client,
    )
    .expect("client .svelte.ts compilation with experimental.async should succeed");
    assert!(
        client_module.code.contains("svelte/internal/client"),
        "expected client runtime import:\n{}",
        client_module.code
    );

    let server_module = compile_svelte_ts_module_for_target(
        "async_state.svelte.ts",
        module_source,
        SvelteTarget::Server,
    )
    .expect("server .svelte.ts compilation with experimental.async should succeed");
    assert!(
        !server_module.code.contains("svelte/internal/client"),
        "server module should not import client runtime:\n{}",
        server_module.code
    );
}

#[test]
fn compiles_browser_component_without_blitz_css_hook_and_extracts_scoped_css() {
    let source = r#"<script lang="ts">
  let label = $state("hello");
</script>
<p>{label}</p>
<style>
  p { color: navy; }
</style>
"#;

    let output = compile_svelte_component_for_browser("BrowserCard.svelte", source)
        .expect("browser component compilation should succeed");
    assert!(
        !output.code.contains("__ttunlov_register_component_css"),
        "browser compilation must not inject Blitz CSS hook:\n{}",
        output.code
    );
    assert!(
        output
            .scoped_css
            .as_deref()
            .is_some_and(|css| css.contains("color: navy")),
        "expected extracted scoped CSS"
    );
    assert!(output.scope_class.is_some());
}

#[test]
fn reports_structured_compile_error_for_invalid_svelte_markup() {
    let error = compile_svelte_component_for_target(
        "Broken.svelte",
        "{#if true}<p>unclosed",
        SvelteTarget::Client,
    )
    .expect_err("unclosed #if block should return SvelteCompileError");
    assert_eq!(error.filename, "Broken.svelte");
    assert!(error.line >= 1);
    assert!(error.column >= 1);
    assert_ne!(error.message, "");
}
