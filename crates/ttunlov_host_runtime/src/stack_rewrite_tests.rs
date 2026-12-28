use sourcemap::SourceMapBuilder;

use super::rewrite_stack_trace_with_map;

#[test]
fn rewrites_hermes_stack_frames_to_original_ts_coordinates() {
    let mut builder = SourceMapBuilder::new(Some("bundle.js"));
    builder.add(10, 8, 3, 4, Some("helper.ts"), Some("explode"), false);
    builder.add(20, 6, 7, 2, Some("main.ts"), None, false);
    let source_map = builder.into_sourcemap();

    let raw_stack = "Error: boom\n    at explode$1 (/tmp/app/.ttunlov/cache/stage/bundle.js:11:9)\n    at ?anon_0_ (bundle.js:21:7)\n    at next (native)\n";
    let rewritten_stack = rewrite_stack_trace_with_map(raw_stack, &source_map);

    assert_eq!(
        rewritten_stack,
        "Error: boom\n    at explode (helper.ts:4:5)\n    at <anonymous> (main.ts:8:3)\n    at next (native)\n"
    );
}
