use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use ttunlov_svelte_compiler::SvelteTarget;

use crate::capabilities::{CapabilityId, CapabilityReport, analyze_capabilities};
use crate::frontend::{
    FrontendError, TypeDiagnostic, bundle_application_in_project,
    check_entry_files_with_diagnostics,
};
use crate::importmap::ImportMap;
use crate::lowering::{lower_loop_lexical_closures, lower_template_literals};
use crate::module_graph::{SvelteVariantKey, build_module_graph};

#[derive(Debug)]
struct CheckedBundle {
    entry_js: String,
    capabilities: CapabilityReport,
}

fn compile_single_entry(entry: &Path) -> Result<CheckedBundle, FrontendError> {
    let project_root = entry.parent().unwrap_or_else(|| Path::new("."));
    let stage_root = project_root.join(".ttunlov/cache/module_graph_test");
    let diagnostics = check_entry_files_with_diagnostics(
        project_root,
        &[entry.to_path_buf()],
        &stage_root,
        None,
    )?;
    if !diagnostics.is_empty() {
        return Err(FrontendError::TypeCheckFailed {
            diagnostics: diagnostics
                .into_iter()
                .map(|diagnostic| TypeDiagnostic {
                    message: diagnostic.message,
                })
                .collect(),
        });
    }
    let bundled =
        bundle_application_in_project(project_root, entry, false, false, Some(&stage_root))?;
    let entry_js = lower_loop_lexical_closures(&lower_template_literals(&bundled.code));
    let mut combined_for_analysis = entry_js.clone();
    for worker_code in &bundled.workers {
        let lowered_worker = lower_loop_lexical_closures(&lower_template_literals(worker_code));
        combined_for_analysis.push('\n');
        combined_for_analysis.push_str(&lowered_worker);
    }
    let capabilities = analyze_capabilities(&combined_for_analysis, &bundled.used_modules);
    Ok(CheckedBundle {
        entry_js,
        capabilities,
    })
}

fn create_temp_project(prefix: &str) -> PathBuf {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let suffix = COUNTER.fetch_add(1, Ordering::Relaxed);
    let directory = std::env::temp_dir().join(format!(
        "ttunlov_import_attr_{prefix}_{}_{suffix}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&directory);
    fs::create_dir_all(&directory).expect("create temp test directory");
    directory
}

#[test]
fn import_attributes_json_text_and_bytes_compile_without_blob_capability() {
    let project = create_temp_project("json_text_bytes");
    fs::write(
        project.join("config.json"),
        r#"{"name":"demo","port":8080,"tags":["a","b"],"nested":{"ok":true}}"#,
    )
    .expect("write config.json");
    fs::write(project.join("styles.css"), "body { color: red; }\n").expect("write styles.css");
    fs::write(project.join("icon.bin"), [0_u8, 1, 2, 255]).expect("write icon.bin");
    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"
import config from "./config.json" with { type: "json" };
import styles from "./styles.css" with { type: "text" };
import raw from "./icon.bin" with { type: "bytes" };

const title: string = config.name.toUpperCase();
const nextPort: number = config.port + 1;
const tagCount: number = config.tags.length;
const isOk: boolean = config.nested.ok;
const hasBody: boolean = styles.includes("body");
const firstByte: number = raw[0] ?? 0;
console.log(title, nextPort, tagCount, isOk, hasBody, firstByte, raw.byteLength);
"#,
    )
    .expect("write mod.ts");

    let output = compile_single_entry(&entry).expect("compile json/text/bytes imports");
    assert!(output.entry_js.contains("body { color: red; }"));
    assert!(output.entry_js.contains("new Uint8Array(["));
    assert!(output.entry_js.contains("255"));
    assert!(
        !output.capabilities.live.contains(&CapabilityId::WebBlob),
        "json/text/bytes imports should not pull in WebBlob"
    );

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn import_attributes_blob_and_file_compile_and_activate_web_blob() {
    let project = create_temp_project("blob_file");
    fs::write(project.join("logo.png"), [137_u8, 80, 78, 71]).expect("write logo.png");
    fs::write(project.join("notes.md"), "# Hello\n").expect("write notes.md");
    fs::write(project.join("styles.css"), "main { display: flex; }").expect("write styles.css");
    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"
import logoBlob from "./logo.png" with { type: "blob" };
import notesFile from "./notes.md" with { type: "file" };
import cssText from "./styles.css" with { type: "text" };
import cssBlob from "./styles.css" with { type: "blob" };

const mime: string = logoBlob.type;
const fileName: string = notesFile.name;
console.log(mime, logoBlob.size, fileName, notesFile.type, cssText.length, cssBlob.type);
"#,
    )
    .expect("write mod.ts");

    let output = compile_single_entry(&entry).expect("compile blob/file imports");
    assert!(output.entry_js.contains("\"image/png\""));
    assert!(output.entry_js.contains("\"notes.md\""));
    assert!(output.entry_js.contains("\"text/markdown\""));
    assert!(output.entry_js.contains("\"text/css\""));
    assert!(
        output.capabilities.live.contains(&CapabilityId::WebBlob),
        "blob/file imports must automatically retain WebBlob"
    );

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn import_attributes_structured_formats_compile_with_inferred_types() {
    let project = create_temp_project("structured_formats");
    fs::write(
        project.join("app.toml"),
        "title = \"demo\"\n[server]\nport = 8080\n",
    )
    .expect("write app.toml");
    fs::write(project.join("settings.yaml"), "env: prod\nreplicas: 3\n")
        .expect("write settings.yaml");
    fs::write(
        project.join("theme.json5"),
        "{ // comment\n primary: '#ff0000', spacing: 0x10, }\n",
    )
    .expect("write theme.json5");
    fs::write(
        project.join("flags.jsonc"),
        "{ /* block */ \"beta\": true, }\n",
    )
    .expect("write flags.jsonc");
    fs::write(
        project.join("events.jsonl"),
        "{\"id\":1,\"kind\":\"boot\"}\n{\"id\":2,\"kind\":\"ready\"}\n",
    )
    .expect("write events.jsonl");
    fs::write(
        project.join("users.csv"),
        "name,role\nalice,admin\nbob,user\n",
    )
    .expect("write users.csv");

    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"
import app from "./app.toml" with { type: "toml" };
import settings from "./settings.yaml" with { type: "yaml" };
import theme from "./theme.json5" with { type: "json5" };
import flags from "./flags.jsonc" with { type: "jsonc" };
import events from "./events.jsonl" with { type: "jsonl" };
import users from "./users.csv" with { type: "csv" };

const title: string = app.title;
const port: number = app.server.port;
const env: string = settings.env;
const replicas: number = settings.replicas;
const primary: string = theme.primary;
const spacing: number = theme.spacing;
const beta: boolean = flags.beta;
const firstEventId: number = events[0]?.id ?? 0;
const firstEventKind: string = events[0]?.kind ?? "";
const firstUser: string = users[0]?.name ?? "";
console.log(title, port, env, replicas, primary, spacing, beta, firstEventId, firstEventKind, firstUser);
"#,
    )
    .expect("write mod.ts");

    let output = compile_single_entry(&entry).expect("compile structured format imports");
    assert!(output.entry_js.contains("alice"));
    assert!(output.entry_js.contains("#ff0000"));
    assert!(output.entry_js.contains("ready"));
    assert!(
        output
            .capabilities
            .live
            .iter()
            .all(|capability| *capability == CapabilityId::WebConsole),
        "compile-time structured asset imports should not retain runtime serializer capabilities"
    );

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn import_attributes_reject_unsupported_type_and_invalid_json() {
    let project = create_temp_project("errors");
    fs::write(project.join("broken.json"), "{ invalid json").expect("write broken.json");
    fs::write(project.join("broken.jsonl"), "{\"ok\":true}\n{invalid}\n")
        .expect("write broken.jsonl");
    fs::write(project.join("data.xml"), "<root />\n").expect("write data.xml");

    let bad_type_entry = project.join("bad_type.ts");
    fs::write(
        &bad_type_entry,
        r#"import data from "./data.xml" with { type: "xml" }; console.log(data);"#,
    )
    .expect("write bad_type.ts");
    let err = compile_single_entry(&bad_type_entry).expect_err("unsupported type must fail");
    assert!(
        matches!(err, FrontendError::ResolutionFailed { ref message } if message.contains("unsupported import attribute type `xml`")),
        "unexpected error: {err}"
    );

    let bad_json_entry = project.join("bad_json.ts");
    fs::write(
        &bad_json_entry,
        r#"import data from "./broken.json" with { type: "json" }; console.log(data);"#,
    )
    .expect("write bad_json.ts");
    let err = compile_single_entry(&bad_json_entry).expect_err("invalid json must fail");
    assert!(
        matches!(err, FrontendError::ResolutionFailed { ref message } if message.contains("failed to parse JSON asset")),
        "unexpected error: {err}"
    );

    let invalid_json_lines_entry = project.join("bad_jsonl.ts");
    fs::write(
        &invalid_json_lines_entry,
        r#"import data from "./broken.jsonl" with { type: "jsonl" }; console.log(data);"#,
    )
    .expect("write bad_jsonl.ts");
    let err = compile_single_entry(&invalid_json_lines_entry).expect_err("invalid jsonl must fail");
    assert!(
        matches!(err, FrontendError::ResolutionFailed { ref message } if message.contains("failed to parse JSONL asset")),
        "unexpected error: {err}"
    );

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn import_attributes_structured_formats_support_non_finite_floats_and_empty_csv_headers() {
    let project = create_temp_project("structured_edge_cases");
    fs::write(
        project.join("metrics.toml"),
        "ratio = nan\nlimit = inf\nfloor = -inf\ncreated = 2026-12-22T01:00:00Z\n",
    )
    .expect("write metrics.toml");
    fs::write(
        project.join("limits.yaml"),
        "missing: .nan\nupper: .inf\nlower: -.inf\n",
    )
    .expect("write limits.yaml");
    fs::write(project.join("empty.csv"), "name,role\n").expect("write empty.csv");

    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"
import metrics from "./metrics.toml" with { type: "toml" };
import limits from "./limits.yaml" with { type: "yaml" };
import emptyRows from "./empty.csv" with { type: "csv" };

const ratio: number = metrics.ratio;
const limit: number = metrics.limit;
const created: string = metrics.created;
const upper: number = limits.upper;
const firstName: string = emptyRows[0]?.name ?? "";
console.log(ratio, limit, created, upper, firstName);
"#,
    )
    .expect("write mod.ts");

    let output = compile_single_entry(&entry).expect("compile edge cases");
    assert!(output.entry_js.contains("2026-12-22T01:00:00Z"));
    assert!(
        output.entry_js.contains("NaN"),
        "expected NaN in:\n{}",
        output.entry_js
    );
    assert!(
        output.entry_js.contains("Infinity") || output.entry_js.contains("1e400"),
        "expected Infinity/1e400 in:\n{}",
        output.entry_js
    );

    let bad_csv_entry = project.join("bad_csv.ts");
    fs::write(
        &bad_csv_entry,
        r#"
import emptyRows from "./empty.csv" with { type: "csv" };
const wrong: number = emptyRows[0]?.name ?? 0;
console.log(wrong);
"#,
    )
    .expect("write bad_csv.ts");
    let err = compile_single_entry(&bad_csv_entry).expect_err("csv cell is string, not number");
    assert!(
        matches!(err, FrontendError::TypeCheckFailed { .. }),
        "expected TypeCheckFailed, got: {err}"
    );

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn import_attributes_json_enforces_inferred_typescript_types() {
    let project = create_temp_project("json_typecheck");
    fs::write(project.join("config.json"), r#"{"port":8080}"#).expect("write config.json");
    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"
import config from "./config.json" with { type: "json" };
const wrong: string = config.port;
console.log(wrong);
"#,
    )
    .expect("write mod.ts");

    let err = compile_single_entry(&entry).expect_err("type mismatch must fail tsrs");
    assert!(
        matches!(err, FrontendError::TypeCheckFailed { .. }),
        "expected TypeCheckFailed, got: {err}"
    );

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn pure_javascript_entry_compiles_without_type_checking() {
    let project = create_temp_project("pure_js_entry");
    let helper = project.join("helper.js");
    fs::write(
        &helper,
        r"
export function combine(a, b) {
  const notAFunction = 42;
  if (false) {
    notAFunction();
  }
  return a + b;
}
",
    )
    .expect("write helper.js");
    let entry = project.join("mod.js");
    fs::write(
        &entry,
        r#"
import { combine } from "./helper.js";
console.log(combine(2, 3));
"#,
    )
    .expect("write mod.js");

    let output = compile_single_entry(&entry).expect("pure JS entry must compile unchecked");
    assert!(output.entry_js.contains("combine"));

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn typescript_imports_untyped_javascript_without_checking_js() {
    let project = create_temp_project("ts_imports_js");
    let helper = project.join("helper.js");
    fs::write(
        &helper,
        r"
export function addValues(a, b) {
  const untyped = 123;
  if (false) {
    untyped.nonExistentMethod();
  }
  return a + b;
}
",
    )
    .expect("write helper.js");
    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"
import { addValues } from "./helper.js";
const sum = addValues(10, 20);
console.log(sum);
"#,
    )
    .expect("write mod.ts");

    let output = compile_single_entry(&entry).expect("TS importing unchecked JS must succeed");
    assert!(output.entry_js.contains("addValues"));

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn typescript_still_strictly_checked_when_importing_javascript() {
    let project = create_temp_project("ts_strict_with_js");
    fs::write(project.join("helper.js"), "export const answer = 42;\n").expect("write helper.js");
    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"
import { answer } from "./helper.js";
const bad: string = answer;
console.log(bad);
"#,
    )
    .expect("write mod.ts");

    let err = compile_single_entry(&entry).expect_err("TS type error must still fail tsrs");
    assert!(
        matches!(err, FrontendError::TypeCheckFailed { .. }),
        "expected TypeCheckFailed, got: {err}"
    );

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn svelte_pure_ssr_compiles_server_target_without_blitz_capability() {
    let project = create_temp_project("svelte_pure_ssr");
    fs::write(
        project.join("Badge.svelte"),
        r#"<script lang="ts">
  interface Props {
    readonly text: string;
  }
  let { text }: Props = $props();
</script>
<span class="badge">{text}</span>
<style>
  .badge { font-weight: bold; }
</style>
"#,
    )
    .expect("write Badge.svelte");
    fs::write(
        project.join("Card.svelte"),
        r#"<script lang="ts">
  import Badge from "./Badge.svelte";
  interface Props {
    readonly title: string;
  }
  let { title }: Props = $props();
</script>
<section>
  <h1>{title}</h1>
  <Badge text="ssr" />
</section>
"#,
    )
    .expect("write Card.svelte");
    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"import { render } from "svelte/server";
import Card from "./Card.svelte";

const result = render(Card, { props: { title: "Hello SSR" } });
console.log(result.body, result.head);
"#,
    )
    .expect("write mod.ts");

    let import_map = ImportMap::load(&project).expect("load import map");
    let graph = build_module_graph(&project, &entry, &import_map).expect("build ssr graph");
    assert_eq!(graph.default_svelte_target, SvelteTarget::Server);
    let card_canonical = fs::canonicalize(project.join("Card.svelte")).expect("canonical Card");
    let badge_canonical = fs::canonicalize(project.join("Badge.svelte")).expect("canonical Badge");
    assert!(graph.svelte_variants.contains_key(&SvelteVariantKey {
        path: card_canonical.clone(),
        target: SvelteTarget::Server,
    }));
    assert!(!graph.svelte_variants.contains_key(&SvelteVariantKey {
        path: card_canonical,
        target: SvelteTarget::Client,
    }));
    assert!(graph.svelte_variants.contains_key(&SvelteVariantKey {
        path: badge_canonical,
        target: SvelteTarget::Server,
    }));

    let output = compile_single_entry(&entry).expect("compile pure ssr app");
    assert!(
        !output.capabilities.is_live(CapabilityId::AppWindow),
        "pure SSR app must not pull in UiWindow capability"
    );
    assert!(output.entry_js.contains("Hello SSR"));

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn svelte_pure_client_compiles_client_target_with_patched_runtime() {
    let project = create_temp_project("svelte_pure_client");
    fs::write(
        project.join("App.svelte"),
        r#"<script lang="ts">
  let count = $state(0);
</script>
<button onclick={() => { count += 1; }}>Count: {count}</button>
<style>
  button { color: green; }
</style>
"#,
    )
    .expect("write App.svelte");
    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"import { mount, unmount } from "svelte";
import { openWindow } from "ttunlov:app/window";
import App from "./App.svelte";

const win = await openWindow({ title: "Client App", width: 400, height: 300 });
const instance = mount(App, { target: win.document.body });
await unmount(instance);
"#,
    )
    .expect("write mod.ts");

    let import_map = ImportMap::load(&project).expect("load import map");
    let graph = build_module_graph(&project, &entry, &import_map).expect("build client graph");
    assert_eq!(graph.default_svelte_target, SvelteTarget::Client);
    let app_canonical = fs::canonicalize(project.join("App.svelte")).expect("canonical App");
    assert!(graph.svelte_variants.contains_key(&SvelteVariantKey {
        path: app_canonical.clone(),
        target: SvelteTarget::Client,
    }));
    assert!(!graph.svelte_variants.contains_key(&SvelteVariantKey {
        path: app_canonical,
        target: SvelteTarget::Server,
    }));

    let output = compile_single_entry(&entry).expect("compile pure client app");
    assert!(
        output.capabilities.is_live(CapabilityId::AppWindow),
        "client Blitz app must retain UiWindow capability"
    );
    assert!(
        output.entry_js.contains("__ttunlov_register_component_css"),
        "client bundle must include Blitz CSS registration hook"
    );

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn svelte_mixed_app_dual_compiles_same_component_and_propagates_child_targets() {
    let project = create_temp_project("svelte_mixed_dual");
    fs::write(
        project.join("Badge.svelte"),
        r#"<script lang="ts">
  interface Props {
    readonly label: string;
  }
  let { label }: Props = $props();
</script>
<span class="pill">{label}</span>
"#,
    )
    .expect("write Badge.svelte");
    fs::write(
        project.join("Card.svelte"),
        r#"<script lang="ts">
  import Badge from "./Badge.svelte";
  interface Props {
    readonly label: string;
  }
  let { label }: Props = $props();
</script>
<article>
  <Badge {label} />
</article>
"#,
    )
    .expect("write Card.svelte");
    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"import { mount } from "svelte";
import { render } from "svelte/server";
import { openWindow } from "ttunlov:app/window";
import Card from "./Card.svelte";
import ExplicitServerCard from "./Card.svelte" with { target: "server" };

const ssrHtml = render(Card, { props: { label: "auto-ssr" } });
const explicitHtml = render(ExplicitServerCard, { props: { label: "explicit-ssr" } });
const win = await openWindow({ title: "Mixed App", width: 400, height: 300 });
mount(Card, { target: win.document.body, props: { label: "client-mount" } });
console.log(ssrHtml.body, explicitHtml.body);
"#,
    )
    .expect("write mod.ts");

    let import_map = ImportMap::load(&project).expect("load import map");
    let graph = build_module_graph(&project, &entry, &import_map).expect("build mixed graph");
    let card_canonical = fs::canonicalize(project.join("Card.svelte")).expect("canonical Card");
    let badge_canonical = fs::canonicalize(project.join("Badge.svelte")).expect("canonical Badge");

    assert!(
        graph.svelte_variants.contains_key(&SvelteVariantKey {
            path: card_canonical.clone(),
            target: SvelteTarget::Client,
        }),
        "mixed app must compile Card.svelte for Client"
    );
    assert!(
        graph.svelte_variants.contains_key(&SvelteVariantKey {
            path: card_canonical,
            target: SvelteTarget::Server,
        }),
        "mixed app must compile Card.svelte for Server"
    );
    assert!(
        graph.svelte_variants.contains_key(&SvelteVariantKey {
            path: badge_canonical.clone(),
            target: SvelteTarget::Client,
        }),
        "mixed app must propagate Client target to child Badge.svelte"
    );
    assert!(
        graph.svelte_variants.contains_key(&SvelteVariantKey {
            path: badge_canonical,
            target: SvelteTarget::Server,
        }),
        "mixed app must propagate Server target to child Badge.svelte"
    );

    let output = compile_single_entry(&entry).expect("compile mixed dual-target app");
    assert!(output.entry_js.contains("auto-ssr"));
    assert!(output.entry_js.contains("explicit-ssr"));
    assert!(output.entry_js.contains("client-mount"));

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn jsx_and_tsx_automatic_runtime_resolves_via_importmap_without_react() {
    let project = create_temp_project("jsx_automatic_runtime");
    fs::write(
        project.join("importmap.json"),
        r#"{
  "imports": {
    "my-preact/jsx-runtime": "./runtime.ts"
  }
}"#,
    )
    .expect("write importmap.json");
    fs::write(
        project.join("runtime.ts"),
        r#"export interface VNode {
  readonly props: Readonly<Record<string, unknown>>;
  readonly tag: unknown;
}

export const Fragment: unique symbol = Symbol("Fragment");

export function jsx(tag: unknown, props: Readonly<Record<string, unknown>>): VNode {
  return { tag, props };
}

export function jsxs(tag: unknown, props: Readonly<Record<string, unknown>>): VNode {
  return { tag, props };
}

export declare namespace JSX {
  export interface IntrinsicElements {
    readonly [elementName: string]: Readonly<Record<string, unknown>>;
  }
}
"#,
    )
    .expect("write runtime.ts");
    fs::write(
        project.join("Greeting.tsx"),
        r#"/** @jsxImportSource my-preact */
import type { VNode } from "./runtime.ts";

export function Greeting(name: string): VNode {
  return <section class="card"><h1>Hello {name}</h1></section>;
}
"#,
    )
    .expect("write Greeting.tsx");
    fs::write(
        project.join("Badge.jsx"),
        r"/** @jsxImportSource my-preact */
export function Badge(label) {
  return <span>{label}</span>;
}
",
    )
    .expect("write Badge.jsx");
    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"import { Greeting } from "./Greeting.tsx";
import { Badge } from "./Badge.jsx";

console.log(JSON.stringify([Greeting("ttunlov"), Badge("ok")]));
"#,
    )
    .expect("write mod.ts");

    let output = compile_single_entry(&entry).expect("compile automatic jsx/tsx project");
    assert!(
        !output.entry_js.contains("react/jsx-runtime"),
        "bundled JSX must not emit React-specific imports:\n{}",
        output.entry_js
    );
    assert!(output.entry_js.contains("Hello "));
    assert!(output.entry_js.contains("section"));
    assert!(output.entry_js.contains("span"));

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn jsx_and_tsx_classic_factory_and_ttunlov_toml_config() {
    let project = create_temp_project("jsx_classic_and_toml");
    fs::write(
        project.join("ttunlov.toml"),
        "[project]\nidentifier = \"com.example.jsxclassic\"\n\n[jsx]\nfactory = \"h\"\nfragment = \"Fragment\"\n",
    )
    .expect("write ttunlov.toml");
    fs::write(
        project.join("View.jsx"),
        r#"export function h(tag, props, ...children) {
  return { tag, props, children };
}
export const Fragment = "fragment";

export function renderView(title) {
  return <><header>{title}</header><main>Body</main></>;
}
"#,
    )
    .expect("write View.jsx");
    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"import { renderView } from "./View.jsx";
console.log(JSON.stringify(renderView("Hi")));
"#,
    )
    .expect("write mod.ts");

    let output = compile_single_entry(&entry).expect("compile classic jsx project");
    assert!(
        !output.entry_js.contains("react"),
        "classic JSX must not reference react:\n{}",
        output.entry_js
    );
    assert!(output.entry_js.contains("header"));
    assert!(output.entry_js.contains("Body"));

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn jsx_without_pragma_or_ttunlov_toml_section_is_rejected() {
    let project = create_temp_project("jsx_missing_config");
    let entry = project.join("App.jsx");
    fs::write(
        &entry,
        r"export function App() {
  return <div>No pragma</div>;
}
",
    )
    .expect("write App.jsx");

    let error = compile_single_entry(&entry).expect_err("unannotated jsx must fail");
    let message = error.to_string();
    assert!(
        message.contains("@jsxImportSource") && message.contains("[jsx]"),
        "expected actionable JSX pragma/config error, got: {message}"
    );

    let _ = fs::remove_dir_all(&project);
}

#[test]
fn svelte_async_ssr_component_compiles_for_server_with_webapp_svelte() {
    let project = create_temp_project("svelte_async_ssr");
    fs::write(
        project.join("NoteView.svelte"),
        r#"<script lang="ts">
  import { getRequestContext } from "ttunlov:webapp/request";

  const _props: Record<string, never> = $props();
  void _props;
  const { parameters } = getRequestContext<"/notes/:slug">();
</script>
<h1>Note: {parameters.slug}</h1>
"#,
    )
    .expect("write NoteView.svelte");
    let entry = project.join("mod.ts");
    fs::write(
        &entry,
        r#"import { defineRouter } from "ttunlov:webapp/router";
import { createWebApp } from "ttunlov:webapp/server";
import { withSSR } from "ttunlov:webapp/ssr";
import { defineView } from "ttunlov:webapp/svelte";
import NoteView from "./NoteView.svelte";

const router = defineRouter(withSSR(defineView("/notes/:slug", NoteView)));
const app = createWebApp({ router });
console.log(typeof app.fetch);
"#,
    )
    .expect("write mod.ts");

    let output = compile_single_entry(&entry).expect("compile async Svelte SSR app");
    assert!(
        !output.capabilities.is_live(CapabilityId::AppWindow),
        "pure SSR async Svelte app must not pull in UiWindow"
    );
    assert!(
        output.entry_js.contains("enable_async_mode_flag"),
        "bundled async Svelte SSR app must enable Svelte 5 async_mode_flag"
    );

    let _ = fs::remove_dir_all(&project);
}
