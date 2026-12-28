use std::path::PathBuf;

use super::{HotControlCommand, parse_control_line};

#[test]
fn round_trips_reload_control_lines() {
    let with_map = "RELOAD\t/tmp/app_unit_1.so\t/tmp/bundle_1.js.map\n";
    assert_eq!(
        parse_control_line(with_map),
        Some(HotControlCommand::Reload {
            unit_path: PathBuf::from("/tmp/app_unit_1.so"),
            sourcemap_path: Some(PathBuf::from("/tmp/bundle_1.js.map")),
        })
    );

    let without_map = "RELOAD\t/tmp/app_unit_2.so\n";
    assert_eq!(
        parse_control_line(without_map),
        Some(HotControlCommand::Reload {
            unit_path: PathBuf::from("/tmp/app_unit_2.so"),
            sourcemap_path: None,
        })
    );
}

#[test]
fn round_trips_css_update_and_shutdown_lines() {
    let css_texts = vec![
        ".btn.svelte-abc {\n  color: red;\n}\n".to_owned(),
        "body { margin: 0; }".to_owned(),
    ];
    let line = format!(
        "CSS\t{}\t{}\n",
        crate::hex::encode_hexadecimal(css_texts[0].as_bytes()),
        crate::hex::encode_hexadecimal(css_texts[1].as_bytes()),
    );
    assert_eq!(
        parse_control_line(&line),
        Some(HotControlCommand::CssUpdate { css_texts })
    );
    assert_eq!(
        parse_control_line("SHUTDOWN\n"),
        Some(HotControlCommand::Shutdown)
    );
    assert_eq!(parse_control_line(""), None);
    assert_eq!(parse_control_line("UNKNOWN\tfoo"), None);
}
