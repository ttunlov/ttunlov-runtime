use super::{
    lower_hermes_unsupported_syntax, lower_loop_lexical_closures, lower_template_literals,
    resolve_oxc_runtime_helper,
};

#[test]
fn lowers_for_of_const_closure_bindings() {
    let source = r#"
for (const key of KEYPAD_KEYS) {
  const buttonElement = doc.createElement("button");
  buttonElement.addEventListener("click", () => {
    handleInput(key);
  });
}
"#;
    let lowered = lower_loop_lexical_closures(source);
    assert!(
        lowered.contains("((key) => {"),
        "expected per-iteration arrow IIFE for `key`: {lowered}"
    );
    assert!(
        lowered.contains("})(key);"),
        "expected IIFE invocation passing `key`: {lowered}"
    );
}

#[test]
fn lowers_c_style_for_let_closure_bindings() {
    let source = "for (let index = 0; index < 3; index += 1) { callbacks.push(() => index); }";
    let lowered = lower_loop_lexical_closures(source);
    assert!(
        lowered.contains("((index) => {"),
        "expected per-iteration arrow IIFE for `index`: {lowered}"
    );
    assert!(
        lowered.contains("})(index);"),
        "expected IIFE invocation passing `index`: {lowered}"
    );
}

#[test]
fn preserves_async_await_inside_lowered_loop_body() {
    let source = "async function run() { for (const item of items) { await setup(item); handlers.push(() => item); } }";
    let lowered = lower_loop_lexical_closures(source);
    assert!(
        lowered.contains("await (async (item) => {"),
        "expected async arrow IIFE when loop body awaits: {lowered}"
    );
}

#[test]
fn skips_loop_without_closures_or_with_break() {
    let no_closure = "for (const key of keys) { total += key.length; }";
    assert_eq!(lower_loop_lexical_closures(no_closure), no_closure);

    let with_break = "for (const key of keys) { if (key === 'x') break; fns.push(() => key); }";
    assert_eq!(lower_loop_lexical_closures(with_break), with_break);
}

#[test]
fn lowers_untagged_template_literals() {
    let source = "const greeting = `hello ${name}!`;";
    let lowered = lower_template_literals(source);
    assert_eq!(
        lowered,
        "const greeting = (\"hello \" + String(name) + \"!\");"
    );
}

#[test]
fn lowers_async_generator_functions_and_for_await_via_oxc() {
    let source = r#"
async function* count() {
  await Promise.resolve();
  yield 1;
}
async function consume() {
  let sum = 0;
  for await (const value of count()) {
    sum += value;
  }
  return sum;
}
"#;
    let lowered = lower_hermes_unsupported_syntax("test.js", source)
        .expect("async generator and for-await must be lowered");
    assert!(
        !lowered.contains("async function*"),
        "expected async function* to be lowered: {lowered}"
    );
    assert!(
        lowered.contains("@oxc-project/runtime/helpers/wrapAsyncGenerator"),
        "expected wrapAsyncGenerator helper import: {lowered}"
    );
    assert!(
        lowered.contains("@oxc-project/runtime/helpers/awaitAsyncGenerator"),
        "expected awaitAsyncGenerator helper import: {lowered}"
    );
    assert!(
        lowered.contains("@oxc-project/runtime/helpers/asyncIterator"),
        "expected asyncIterator helper import: {lowered}"
    );
}

#[test]
fn lowers_using_and_await_using_via_oxc() {
    let source = r#"
async function run(makeSync, makeAsync) {
  using first = makeSync();
  await using second = makeAsync();
  return [first, second];
}
"#;
    let lowered = lower_hermes_unsupported_syntax("test.js", source)
        .expect("using and await using must be lowered");
    assert!(
        lowered.contains("@oxc-project/runtime/helpers/usingCtx"),
        "expected usingCtx helper import: {lowered}"
    );
    assert!(
        resolve_oxc_runtime_helper("@oxc-project/runtime/helpers/usingCtx").is_some(),
        "usingCtx helper must resolve"
    );
}

#[test]
fn skips_oxc_hermes_lowering_when_unsupported_syntax_is_absent() {
    let source = "export async function fetchValue(url) { return await fetch(url); }";
    assert!(lower_hermes_unsupported_syntax("test.js", source).is_none());
}
