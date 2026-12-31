use super::discover_static_browser_entry_calls;

#[test]
fn discovers_spa_and_mpa_static_url_entries() {
    let source = r#"
import { createSPAWebApp, exportSPAWebApp, serveSPAWebApp } from "ttunlov:webapp/spa";
import { createMPAWebApp, exportMPAWebApp, serveMPAWebApp } from "ttunlov:webapp/mpa";

const spa = await createSPAWebApp({
  entry: new URL("./client.ts", import.meta.url),
  minify: true,
  publicPath: "/app/",
  title: "Calc",
});
const spaServer = await serveSPAWebApp({
  entry: new URL("./client.ts", import.meta.url),
  port: 3000,
  title: "Calc",
});
await exportSPAWebApp({
  entry: new URL("./client.ts", import.meta.url),
  outputDirectory: "dist",
});
const mpa = await createMPAWebApp({
  entry: new URL("./mpa-client.ts", import.meta.url),
  routes: [],
  sourceMap: true,
});
const mpaServer = await serveMPAWebApp({
  entry: new URL("./mpa-client.ts", import.meta.url),
  port: 3001,
  routes: [],
});
await exportMPAWebApp({
  entry: new URL("./mpa-client.ts", import.meta.url),
  outputDirectory: "dist",
  routes: [],
});
"#;

    let calls = discover_static_browser_entry_calls(source, false).expect("valid calls");
    assert_eq!(calls.len(), 6);

    assert_eq!(calls[0].callee_name, "createSPAWebApp");
    assert_eq!(calls[0].specifier, "./client.ts");
    assert_eq!(calls[0].minify, Some(true));
    assert_eq!(calls[0].public_path.as_deref(), Some("/app/"));
    assert!(!calls[0].is_export);

    assert_eq!(calls[1].callee_name, "serveSPAWebApp");
    assert_eq!(calls[1].specifier, "./client.ts");
    assert!(!calls[1].is_export);

    assert_eq!(calls[2].callee_name, "exportSPAWebApp");
    assert!(calls[2].is_export);

    assert_eq!(calls[3].callee_name, "createMPAWebApp");
    assert_eq!(calls[3].specifier, "./mpa-client.ts");
    assert_eq!(calls[3].source_map, Some(true));

    assert_eq!(calls[4].callee_name, "serveMPAWebApp");
    assert_eq!(calls[4].specifier, "./mpa-client.ts");
    assert!(!calls[4].is_export);

    assert_eq!(calls[5].callee_name, "exportMPAWebApp");
    assert!(calls[5].is_export);
}

#[test]
fn rejects_dynamic_or_remote_entry_expressions() {
    let dynamic_source = r#"
import { createSPAWebApp } from "ttunlov:webapp/spa";
const target = "./client.ts";
await createSPAWebApp({ entry: new URL(target, import.meta.url) });
"#;
    assert!(discover_static_browser_entry_calls(dynamic_source, false).is_err());

    let remote_source = r#"
import { exportSPAWebApp } from "ttunlov:webapp/spa";
await exportSPAWebApp({
  entry: new URL("https://example.com/client.ts", import.meta.url),
  outputDirectory: "dist",
});
"#;
    assert!(discover_static_browser_entry_calls(remote_source, false).is_err());

    let string_source = r#"
import { createSPAWebApp } from "ttunlov:webapp/spa";
await createSPAWebApp({ entry: "client.ts" });
"#;
    assert!(discover_static_browser_entry_calls(string_source, false).is_err());
}

#[test]
fn ignores_bundle_only_calls_without_entry() {
    let source = r#"
import { createSPAWebApp } from "ttunlov:webapp/spa";
await createSPAWebApp({ bundle: prebuiltBundle });
"#;
    let calls = discover_static_browser_entry_calls(source, false).expect("bundle-only allowed");
    assert_eq!(calls, Vec::new());
}
