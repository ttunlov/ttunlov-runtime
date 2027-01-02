//! Embedded `stdlib/` TypeScript runtime shims and ambient declarations.

use std::sync::LazyLock;

use ttunlov_svelte_compiler::SvelteTarget;

use crate::capabilities::CapabilityId;
use crate::frontend::bundle_embedded_entry_js;
use crate::lowering::{
    OXC_RUNTIME_HELPER_PREFIX, generate_ambient_module_dts, transpile_stdlib_ts,
};

mod vendored_svelte {
    include!(concat!(env!("OUT_DIR"), "/vendored_svelte_files.rs"));
}

const MIME_GUESS_TABLE_JS: &str = include_str!(concat!(env!("OUT_DIR"), "/mime_guess_table.js"));
const HTML_ENTITIES_TABLE_JS: &str =
    include_str!(concat!(env!("OUT_DIR"), "/html_entities_table.js"));
const DEUNICODE_TABLE_JS: &str = include_str!(concat!(env!("OUT_DIR"), "/deunicode_table.js"));
const BUILD_METADATA_TABLE_JS: &str =
    include_str!(concat!(env!("OUT_DIR"), "/build_metadata_table.js"));

/// A single embedded standard library asset loaded at compile time.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct StdlibAsset {
    /// Virtual module or declaration path used by `tsrs` or `rolldown`.
    pub virtual_path: &'static str,
    /// UTF-8 source contents of the asset.
    pub contents: &'static str,
}

macro_rules! dts_asset {
    ($relative:literal) => {
        StdlibAsset {
            virtual_path: concat!("stdlib/", $relative),
            contents: include_str!(concat!("../../../stdlib/", $relative)),
        }
    };
}

fn bundle_shim_inline(entry_id: &str, entry_code: &str) -> String {
    let raw_code = bundle_embedded_entry_js(entry_id, entry_code);
    let mut stripped = String::with_capacity(raw_code.len());
    for line in raw_code.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("export {") && trimmed.ends_with("};") {
            continue;
        }
        stripped.push_str(line);
        stripped.push('\n');
    }
    stripped
}

macro_rules! define_cached_stdlib_modules {
    ($( $fn_name:ident => $relative:literal ),* $(,)?) => {
        $(
            /// Returns the type-stripped, ES2021-lowered JavaScript for this embedded `stdlib/` module.
            #[must_use]
            pub fn $fn_name() -> &'static str {
                static CACHED: LazyLock<String> = LazyLock::new(|| {
                    let transpiled = transpile_stdlib_ts(
                        concat!("stdlib/", $relative),
                        include_str!(concat!("../../../stdlib/", $relative)),
                    );
                    if transpiled.contains(OXC_RUNTIME_HELPER_PREFIX)
                        || transpiled.contains("from \"ttunlov:")
                        || transpiled.contains("from \"./")
                        || transpiled.contains("from \"../")
                    {
                        bundle_shim_inline(concat!("\0stdlib/", $relative), &transpiled)
                    } else {
                        transpiled
                    }
                });
                CACHED.as_str()
            }
        )*

        #[cfg(test)]
        const GLOBAL_RUNTIME_TS_ASSETS: &[StdlibAsset] = &[
            $( ts_asset!($relative), )*
        ];
    };
}

#[cfg(test)]
macro_rules! ts_asset {
    ($relative:literal) => {
        StdlibAsset {
            virtual_path: concat!("stdlib/", $relative),
            contents: include_str!(concat!("../../../stdlib/", $relative)),
        }
    };
}

// Global Web and JS capability shims referenced by `capabilities.rs`.
define_cached_stdlib_modules! {
    web_console_js => "web/console.ts",
    web_core_js => "web/core.ts",
    web_performance_js => "web/performance.ts",
    web_scheduling_js => "web/scheduling.ts",
    web_timers_js => "web/timers.ts",
    js_async_context_js => "js/async_context.ts",
    js_explicit_resource_management_js => "js/explicit_resource_management.ts",
    js_es2026_builtins_js => "js/es2026_builtins.ts",
    js_temporal_js => "js/temporal.ts",
    js_intl_js => "js/intl.ts",
    web_streams_js => "web/streams.ts",
    web_encoding_streams_js => "web/encoding_streams.ts",
    web_compression_js => "web/compression.ts",
    web_blob_js => "web/blob.ts",
    web_url_js => "web/url.ts",
    web_urlpattern_js => "web/urlpattern.ts",
    web_crypto_js => "web/crypto.ts",
    web_filesystem_js => "web/filesystem.ts",
    web_storage_js => "web/storage.ts",
    web_channels_js => "web/channels.ts",
    web_locks_js => "web/locks.ts",
    web_pickers_js => "web/pickers.ts",
    web_navigator_js => "web/navigator.ts",
    web_fetch_js => "web/fetch.ts",
    web_websocket_js => "web/websocket.ts",
    web_webtransport_js => "web/webtransport.ts",
    web_webrtc_js => "web/webrtc.ts",
}

fn prepend_generated_table(relative_path: &str, transpiled: String) -> String {
    let table = match relative_path {
        "text/media-types.ts" => MIME_GUESS_TABLE_JS,
        "encoding/entities.ts" => HTML_ENTITIES_TABLE_JS,
        "text/slugify.ts" => DEUNICODE_TABLE_JS,
        "platform/build.ts" => BUILD_METADATA_TABLE_JS,
        _ => return transpiled,
    };
    let mut combined = String::with_capacity(table.len() + transpiled.len());
    combined.push_str(table);
    combined.push_str(&transpiled);
    combined
}

/// Single declarative registry pairing every built-in `ttunlov:*` / `svelte/*` module with its
/// cached JS loader, `stdlib/` source path, optional `.d.ts` path, optional [`CapabilityId`],
/// and strict `tsrs` self-check flag.
macro_rules! stdlib_modules {
    (
        $(
            ($specifier:literal, $loader:ident, $relative:literal, $dts_kind:ident $(($relative_dts:literal))?, $capability:expr, $ts_check:tt)
        ),* $(,)?
    ) => {
        $(
            /// Returns the type-stripped, ES2021-lowered JavaScript for this embedded `stdlib/` module.
            #[must_use]
            pub fn $loader() -> &'static str {
                static CACHED: LazyLock<String> = LazyLock::new(|| {
                    let transpiled = transpile_stdlib_ts(
                        concat!("stdlib/", $relative),
                        include_str!(concat!("../../../stdlib/", $relative)),
                    );
                    prepend_generated_table($relative, transpiled)
                });
                CACHED.as_str()
            }
        )*

        /// Resolves a built-in `ttunlov:*` or `svelte*` specifier to its embedded JavaScript module.
        #[must_use]
        pub fn resolve_builtin_module(specifier: &str) -> Option<&'static str> {
            match specifier {
                $( $specifier => Some($loader()), )*
                _ => None,
            }
        }

        const GENERATED_MODULE_SOURCES: &[(&str, &str, &str)] = &[
            $(
                stdlib_modules!(@dts_entry $specifier, $dts_kind $(($relative_dts))?, $relative),
            )*
        ];

        /// Resolves a surviving scoped `ttunlov:*` / `svelte/*` specifier to its native capability.
        pub(crate) fn scoped_module_capability(specifier: &str) -> Option<CapabilityId> {
            match specifier {
                $( $specifier => $capability, )*
                _ => None,
            }
        }

        #[cfg(test)]
        const SCOPED_RUNTIME_TS_ASSETS: &[StdlibAsset] = &[
            $(
                stdlib_modules!(@ts_asset_entry $relative, $ts_check),
            )*
        ];
    };
    (@dts_entry $specifier:literal, Some($relative_dts:literal), $relative:literal) => {
        (
            $specifier,
            concat!("stdlib/", $relative_dts),
            include_str!(concat!("../../../stdlib/", $relative)),
        )
    };
    (@dts_entry $specifier:literal, None, $relative:literal) => {
        ("", "", "")
    };
    (@ts_asset_entry $relative:literal, true) => {
        ts_asset!($relative)
    };
    (@ts_asset_entry $relative:literal, false) => {
        StdlibAsset {
            virtual_path: "",
            contents: "",
        }
    };
}

stdlib_modules! {
    ("ttunlov:archive/types", archive_types_js, "archive/types.ts", Some("archive/types.d.ts"), None, true),
    ("ttunlov:archive/values", archive_values_js, "archive/values.ts", Some("archive/values.d.ts"), None, true),
    ("ttunlov:archive/_directory", archive_directory_js, "archive/_directory.ts", Some("archive/_directory.d.ts"), None, true),
    ("ttunlov:archive/_tar/format", archive_tar_format_js, "archive/_tar/format.ts", Some("archive/_tar/format.d.ts"), None, true),
    ("ttunlov:archive/_tar/pack", archive_tar_pack_js, "archive/_tar/pack.ts", Some("archive/_tar/pack.d.ts"), None, true),
    ("ttunlov:archive/_tar/unpack", archive_tar_unpack_js, "archive/_tar/unpack.ts", Some("archive/_tar/unpack.d.ts"), None, true),
    ("ttunlov:archive/tar", archive_tar_js, "archive/tar.ts", Some("archive/tar.d.ts"), None, true),
    ("ttunlov:archive/_vfsar/entries", archive_vfsar_entries_js, "archive/_vfsar/entries.ts", Some("archive/_vfsar/entries.d.ts"), None, true),
    ("ttunlov:archive/_vfsar/format", archive_vfsar_format_js, "archive/_vfsar/format.ts", Some("archive/_vfsar/format.d.ts"), None, true),
    ("ttunlov:archive/_vfsar/pack", archive_vfsar_pack_js, "archive/_vfsar/pack.ts", Some("archive/_vfsar/pack.d.ts"), None, true),
    ("ttunlov:archive/_vfsar/unpack", archive_vfsar_unpack_js, "archive/_vfsar/unpack.ts", Some("archive/_vfsar/unpack.d.ts"), None, true),
    ("ttunlov:archive/vfsar", archive_vfsar_js, "archive/vfsar.ts", Some("archive/vfsar.d.ts"), None, true),
    ("ttunlov:bytes/buffer", bytes_buffer_js, "bytes/buffer.ts", Some("bytes/buffer.d.ts"), None, true),
    ("ttunlov:bytes/stream", bytes_stream_js, "bytes/stream.ts", Some("bytes/stream.d.ts"), None, true),
    ("ttunlov:async/_internal/scheduled-runner", async_internal_scheduled_runner_js, "async/_internal/scheduled-runner.ts", Some("async/_internal/scheduled-runner.d.ts"), None, true),
    ("ttunlov:async/_internal/validation", async_internal_validation_js, "async/_internal/validation.ts", Some("async/_internal/validation.d.ts"), None, true),
    ("ttunlov:async/abort", async_abort_js, "async/abort.ts", Some("async/abort.d.ts"), None, true),
    ("ttunlov:async/batch", async_batch_js, "async/batch.ts", Some("async/batch.d.ts"), None, true),
    ("ttunlov:async/coalesce", async_coalesce_js, "async/coalesce.ts", Some("async/coalesce.d.ts"), None, true),
    ("ttunlov:async/debounce", async_debounce_js, "async/debounce.ts", Some("async/debounce.d.ts"), None, true),
    ("ttunlov:async/deduplicate", async_deduplicate_js, "async/deduplicate.ts", Some("async/deduplicate.d.ts"), None, true),
    ("ttunlov:async/group", async_group_js, "async/group.ts", Some("async/group.d.ts"), None, true),
    ("ttunlov:async/_locks/local-bridge", async_locks_local_bridge_js, "async/_locks/local-bridge.ts", Some("async/_locks/local-bridge.d.ts"), Some(CapabilityId::AsyncLocks), true),
    ("ttunlov:async/_locks/types", async_locks_types_js, "async/_locks/types.ts", Some("async/_locks/types.d.ts"), Some(CapabilityId::AsyncLocks), true),
    ("ttunlov:async/_locks/operations", async_locks_operations_js, "async/_locks/operations.ts", Some("async/_locks/operations.d.ts"), Some(CapabilityId::AsyncLocks), true),
    ("ttunlov:async/mutex", async_mutex_js, "async/mutex.ts", Some("async/mutex.d.ts"), Some(CapabilityId::AsyncLocks), true),
    ("ttunlov:async/pool", async_pool_js, "async/pool.ts", Some("async/pool.d.ts"), None, true),
    ("ttunlov:async/queue", async_queue_js, "async/queue.ts", Some("async/queue.d.ts"), None, true),
    ("ttunlov:async/retry", async_retry_js, "async/retry.ts", Some("async/retry.d.ts"), None, true),
    ("ttunlov:async/rwlock", async_rwlock_js, "async/rwlock.ts", Some("async/rwlock.d.ts"), Some(CapabilityId::AsyncLocks), true),
    ("ttunlov:async/scheduler", async_scheduler_js, "async/scheduler.ts", Some("async/scheduler.d.ts"), None, true),
    ("ttunlov:async/semaphore", async_semaphore_js, "async/semaphore.ts", Some("async/semaphore.d.ts"), None, true),
    ("ttunlov:async/throttle", async_throttle_js, "async/throttle.ts", Some("async/throttle.d.ts"), None, true),
    ("ttunlov:compression/_internal/codec", compression_internal_codec_js, "compression/_internal/codec.ts", Some("compression/_internal/codec.d.ts"), Some(CapabilityId::Compression), true),
    ("ttunlov:compression/deflate", compression_deflate_js, "compression/deflate.ts", Some("compression/deflate.d.ts"), Some(CapabilityId::Compression), true),
    ("ttunlov:compression/gzip", compression_gzip_js, "compression/gzip.ts", Some("compression/gzip.d.ts"), Some(CapabilityId::Compression), true),
    ("ttunlov:compression/zlib", compression_zlib_js, "compression/zlib.ts", Some("compression/zlib.d.ts"), Some(CapabilityId::Compression), true),
    ("ttunlov:compression/zstd", compression_zstd_js, "compression/zstd.ts", Some("compression/zstd.d.ts"), Some(CapabilityId::Compression), true),
    ("ttunlov:shared/listeners", shared_listeners_js, "shared/listeners.ts", Some("shared/listeners.d.ts"), None, true),
    ("ttunlov:shared/types", shared_types_js, "shared/types.ts", Some("shared/types.d.ts"), None, true),
    ("ttunlov:shared/errors", shared_errors_js, "shared/errors.ts", Some("shared/errors.d.ts"), None, true),
    ("ttunlov:shared/_assets/types", shared_assets_types_js, "shared/_assets/types.ts", Some("shared/_assets/types.d.ts"), None, true),
    ("ttunlov:shared/_assets/store", shared_assets_store_js, "shared/_assets/store.ts", Some("shared/_assets/store.d.ts"), None, true),
    ("ttunlov:shared/_assets/adapters", shared_assets_adapters_js, "shared/_assets/adapters.ts", Some("shared/_assets/adapters.d.ts"), None, true),
    ("ttunlov:shared/assets", shared_assets_js, "shared/assets.ts", Some("shared/assets.d.ts"), None, true),
    ("ttunlov:shared/dependency-injection", shared_dependency_injection_js, "shared/dependency-injection.ts", Some("shared/dependency-injection.d.ts"), None, true),
    ("ttunlov:shared/_values/equality", shared_values_equality_js, "shared/_values/equality.ts", Some("shared/_values/equality.d.ts"), None, true),
    ("ttunlov:shared/_values/guards", shared_values_guards_js, "shared/_values/guards.ts", Some("shared/_values/guards.d.ts"), None, true),
    ("ttunlov:shared/_values/pretty-print", shared_values_pretty_print_js, "shared/_values/pretty-print.ts", Some("shared/_values/pretty-print.d.ts"), None, true),
    ("ttunlov:shared/_values/table", shared_values_table_js, "shared/_values/table.ts", Some("shared/_values/table.d.ts"), None, true),
    ("ttunlov:shared/values", shared_values_js, "shared/values.ts", Some("shared/values.d.ts"), None, true),
    ("ttunlov:runtime/lifecycle", runtime_lifecycle_js, "runtime/lifecycle.ts", Some("runtime/lifecycle.d.ts"), Some(CapabilityId::RuntimeLifecycle), true),
    ("ttunlov:io/_filesystem/handle", io_filesystem_handle_js, "io/_filesystem/handle.ts", Some("io/_filesystem/handle.d.ts"), Some(CapabilityId::IoFilesystem), true),
    ("ttunlov:io/_filesystem/temporary", io_filesystem_temporary_js, "io/_filesystem/temporary.ts", Some("io/_filesystem/temporary.d.ts"), Some(CapabilityId::IoFilesystem), true),
    ("ttunlov:io/_filesystem/walk", io_filesystem_walk_js, "io/_filesystem/walk.ts", Some("io/_filesystem/walk.d.ts"), Some(CapabilityId::IoFilesystem), true),
    ("ttunlov:io/_filesystem/watch", io_filesystem_watch_js, "io/_filesystem/watch.ts", Some("io/_filesystem/watch.d.ts"), Some(CapabilityId::IoFilesystem), true),
    ("ttunlov:io/_filesystem/operations", io_filesystem_operations_js, "io/_filesystem/operations.ts", Some("io/_filesystem/operations.d.ts"), Some(CapabilityId::IoFilesystem), true),
    ("ttunlov:io/_filesystem/glob", io_filesystem_glob_js, "io/_filesystem/glob.ts", Some("io/_filesystem/glob.d.ts"), Some(CapabilityId::IoFilesystem), true),
    ("ttunlov:io/filesystem", io_filesystem_js, "io/filesystem.ts", Some("io/filesystem.d.ts"), Some(CapabilityId::IoFilesystem), true),
    ("ttunlov:io/embedded", io_embedded_js, "io/embedded.ts", Some("io/embedded.d.ts"), Some(CapabilityId::IoEmbedded), true),
    ("ttunlov:io/errors", io_errors_js, "io/errors.ts", Some("io/errors.d.ts"), None, true),
    ("ttunlov:toolchain/bundling", toolchain_bundling_js, "toolchain/bundling.ts", Some("toolchain/bundling.d.ts"), Some(CapabilityId::ToolchainBundling), true),
    ("ttunlov:toolchain/compiling", toolchain_compiling_js, "toolchain/compiling.ts", Some("toolchain/compiling.d.ts"), Some(CapabilityId::ToolchainCompiling), true),
    ("ttunlov:toolchain/formatting", toolchain_format_js, "toolchain/formatting.ts", Some("toolchain/formatting.d.ts"), Some(CapabilityId::ToolchainFormatting), true),
    ("ttunlov:toolchain/_internal/discovery", toolchain_internal_discovery_js, "toolchain/_internal/discovery.ts", Some("toolchain/_internal/discovery.d.ts"), None, true),
    ("ttunlov:toolchain/_internal/validation", toolchain_internal_validation_js, "toolchain/_internal/validation.ts", Some("toolchain/_internal/validation.d.ts"), None, true),
    ("ttunlov:toolchain/languages", toolchain_languages_js, "toolchain/languages.ts", Some("toolchain/languages.d.ts"), None, true),
    ("ttunlov:toolchain/targeting", toolchain_targeting_js, "toolchain/targeting.ts", Some("toolchain/targeting.d.ts"), None, true),
    ("ttunlov:toolchain/linking", toolchain_linking_js, "toolchain/linking.ts", Some("toolchain/linking.d.ts"), None, true),
    ("ttunlov:toolchain/linting", toolchain_lint_js, "toolchain/linting.ts", Some("toolchain/linting.d.ts"), Some(CapabilityId::ToolchainLinting), true),
    ("ttunlov:toolchain/packaging", toolchain_packaging_js, "toolchain/packaging.ts", Some("toolchain/packaging.d.ts"), Some(CapabilityId::ToolchainPackaging), true),
    ("ttunlov:toolchain/pathing", toolchain_pathing_js, "toolchain/pathing.ts", Some("toolchain/pathing.d.ts"), None, true),
    ("ttunlov:toolchain/_running/build", toolchain_running_build_js, "toolchain/_running/build.ts", Some("toolchain/_running/build.d.ts"), None, true),
    ("ttunlov:toolchain/running", toolchain_running_js, "toolchain/running.ts", Some("toolchain/running.d.ts"), None, true),
    ("ttunlov:toolchain/hot-reload", toolchain_hot_reload_js, "toolchain/hot-reload.ts", Some("toolchain/hot-reload.d.ts"), None, true),
    ("ttunlov:toolchain/signing", toolchain_signing_js, "toolchain/signing.ts", Some("toolchain/signing.d.ts"), Some(CapabilityId::ToolchainSigning), true),
    ("ttunlov:toolchain/_sourcemap/builder", toolchain_sourcemap_builder_js, "toolchain/_sourcemap/builder.ts", Some("toolchain/_sourcemap/builder.d.ts"), None, true),
    ("ttunlov:toolchain/_sourcemap/parser", toolchain_sourcemap_parser_js, "toolchain/_sourcemap/parser.ts", Some("toolchain/_sourcemap/parser.d.ts"), None, true),
    ("ttunlov:toolchain/_sourcemap/symbolicate", toolchain_sourcemap_symbolicate_js, "toolchain/_sourcemap/symbolicate.ts", Some("toolchain/_sourcemap/symbolicate.d.ts"), None, true),
    ("ttunlov:toolchain/_sourcemap/types", toolchain_sourcemap_types_js, "toolchain/_sourcemap/types.ts", Some("toolchain/_sourcemap/types.d.ts"), None, true),
    ("ttunlov:toolchain/_sourcemap/vlq", toolchain_sourcemap_vlq_js, "toolchain/_sourcemap/vlq.ts", Some("toolchain/_sourcemap/vlq.d.ts"), None, true),
    ("ttunlov:toolchain/sourcemap", toolchain_sourcemap_js, "toolchain/sourcemap.ts", Some("toolchain/sourcemap.d.ts"), None, true),
    ("ttunlov:toolchain/symbols", toolchain_symbols_js, "toolchain/symbols.ts", Some("toolchain/symbols.d.ts"), Some(CapabilityId::ToolchainSymbols), true),
    ("ttunlov:toolchain/_templating/types", toolchain_templating_types_js, "toolchain/_templating/types.ts", Some("toolchain/_templating/types.d.ts"), None, true),
    ("ttunlov:toolchain/_templating/target", toolchain_templating_target_js, "toolchain/_templating/target.ts", Some("toolchain/_templating/target.d.ts"), None, true),
    ("ttunlov:toolchain/_templating/store", toolchain_templating_store_js, "toolchain/_templating/store.ts", Some("toolchain/_templating/store.d.ts"), None, true),
    ("ttunlov:toolchain/templating", toolchain_templating_js, "toolchain/templating.ts", Some("toolchain/templating.d.ts"), None, true),
    ("ttunlov:toolchain/testing", toolchain_testing_js, "toolchain/testing.ts", Some("toolchain/testing.d.ts"), None, true),
    ("ttunlov:toolchain/typechecking", toolchain_typechecking_js, "toolchain/typechecking.ts", Some("toolchain/typechecking.d.ts"), Some(CapabilityId::ToolchainTypechecking), true),
    ("ttunlov:io/_internal/errors", io_internal_errors_js, "io/_internal/errors.ts", Some("io/_internal/errors.d.ts"), None, true),
    ("ttunlov:io/_internal/observers", io_internal_observers_js, "io/_internal/observers.ts", Some("io/_internal/observers.d.ts"), None, true),
    ("ttunlov:io/_internal/paths", io_internal_paths_js, "io/_internal/paths.ts", Some("io/_internal/paths.d.ts"), None, true),
    ("ttunlov:io/_ffi/types", io_ffi_types_js, "io/_ffi/types.ts", Some("io/_ffi/types.d.ts"), Some(CapabilityId::IoFfi), true),
    ("ttunlov:io/_ffi/marshaling", io_ffi_marshaling_js, "io/_ffi/marshaling.ts", Some("io/_ffi/marshaling.d.ts"), Some(CapabilityId::IoFfi), true),
    ("ttunlov:io/_ffi/callbacks", io_ffi_callbacks_js, "io/_ffi/callbacks.ts", Some("io/_ffi/callbacks.d.ts"), Some(CapabilityId::IoFfi), true),
    ("ttunlov:io/_ffi/library", io_ffi_library_js, "io/_ffi/library.ts", Some("io/_ffi/library.d.ts"), Some(CapabilityId::IoFfi), true),
    ("ttunlov:io/ffi", io_ffi_js, "io/ffi.ts", Some("io/ffi.d.ts"), Some(CapabilityId::IoFfi), true),
    ("ttunlov:io/keyvalues", io_keyvalues_js, "io/keyvalues.ts", Some("io/keyvalues.d.ts"), Some(CapabilityId::IoKeyvalues), true),
    ("ttunlov:io/_logger/formatters", io_logger_formatters_js, "io/_logger/formatters.ts", Some("io/_logger/formatters.d.ts"), None, true),
    ("ttunlov:io/_logger/sinks", io_logger_sinks_js, "io/_logger/sinks.ts", Some("io/_logger/sinks.d.ts"), None, true),
    ("ttunlov:io/_logger/logger", io_logger_logger_js, "io/_logger/logger.ts", Some("io/_logger/logger.d.ts"), None, true),
    ("ttunlov:io/logger", io_logger_js, "io/logger.ts", Some("io/logger.d.ts"), None, true),
    ("ttunlov:io/memory", io_memory_js, "io/memory.ts", Some("io/memory.d.ts"), None, true),
    ("ttunlov:io/shell", io_shell_js, "io/shell.ts", Some("io/shell.d.ts"), Some(CapabilityId::IoShell), true),
    ("ttunlov:io/types", io_types_js, "io/types.ts", Some("io/types.d.ts"), None, true),
    ("ttunlov:io/vfs", io_vfs_js, "io/vfs.ts", Some("io/vfs.d.ts"), None, true),
    ("ttunlov:platform/build", platform_build_js, "platform/build.ts", Some("platform/build.d.ts"), None, true),
    ("ttunlov:platform/hot-reload", platform_hot_reload_js, "platform/hot-reload.ts", Some("platform/hot-reload.d.ts"), None, true),
    ("ttunlov:platform/environment", platform_environment_js, "platform/environment.ts", Some("platform/environment.d.ts"), Some(CapabilityId::PlatformEnvironment), true),
    ("ttunlov:platform/operating-system", platform_operating_system_js, "platform/operating-system.ts", Some("platform/operating-system.d.ts"), Some(CapabilityId::PlatformOperatingSystem), true),
    ("ttunlov:platform/_path/snapshot", platform_path_snapshot_js, "platform/_path/snapshot.ts", Some("platform/_path/snapshot.d.ts"), Some(CapabilityId::PlatformPath), true),
    ("ttunlov:platform/_path/operations", platform_path_operations_js, "platform/_path/operations.ts", Some("platform/_path/operations.d.ts"), Some(CapabilityId::PlatformPath), true),
    ("ttunlov:platform/path", platform_path_js, "platform/path.ts", Some("platform/path.d.ts"), Some(CapabilityId::PlatformPath), true),
    ("ttunlov:platform/text", platform_text_js, "platform/text.ts", Some("platform/text.d.ts"), Some(CapabilityId::PlatformOperatingSystem), true),
    ("ttunlov:platform/url", platform_url_js, "platform/url.ts", Some("platform/url.d.ts"), None, true),
    ("ttunlov:runtime/_channels/local-bridge", runtime_channels_local_bridge_js, "runtime/_channels/local-bridge.ts", Some("runtime/_channels/local-bridge.d.ts"), Some(CapabilityId::RuntimeChannels), true),
    ("ttunlov:runtime/_channels/types", runtime_channels_types_js, "runtime/_channels/types.ts", Some("runtime/_channels/types.d.ts"), Some(CapabilityId::RuntimeChannels), true),
    ("ttunlov:runtime/_channels/operations", runtime_channels_operations_js, "runtime/_channels/operations.ts", Some("runtime/_channels/operations.d.ts"), Some(CapabilityId::RuntimeChannels), true),
    ("ttunlov:runtime/channels", runtime_channels_js, "runtime/channels.ts", Some("runtime/channels.d.ts"), Some(CapabilityId::RuntimeChannels), true),
    ("ttunlov:runtime/environment", runtime_environment_js, "runtime/environment.ts", Some("runtime/environment.d.ts"), Some(CapabilityId::PlatformEnvironment), true),
    ("ttunlov:runtime/performance", runtime_performance_js, "runtime/performance.ts", Some("runtime/performance.d.ts"), None, true),
    ("ttunlov:runtime/process", runtime_process_js, "runtime/process.ts", Some("runtime/process.d.ts"), Some(CapabilityId::RuntimeProcess), true),
    ("ttunlov:concurrency/_internal/bridge", concurrency_internal_bridge_js, "concurrency/_internal/bridge.ts", Some("concurrency/_internal/bridge.d.ts"), None, true),
    ("ttunlov:concurrency/_internal/launcher", concurrency_internal_launcher_js, "concurrency/_internal/launcher.ts", Some("concurrency/_internal/launcher.d.ts"), None, true),
    ("ttunlov:concurrency/errors", concurrency_errors_js, "concurrency/errors.ts", Some("concurrency/errors.d.ts"), None, true),
    ("ttunlov:concurrency/pool", concurrency_pool_js, "concurrency/pool.ts", Some("concurrency/pool.d.ts"), None, true),
    ("ttunlov:concurrency/processes", concurrency_processes_js, "concurrency/processes.ts", Some("concurrency/processes.d.ts"), Some(CapabilityId::ConcurrencyProcesses), true),
    ("ttunlov:concurrency/threads", concurrency_threads_js, "concurrency/threads.ts", Some("concurrency/threads.d.ts"), Some(CapabilityId::ConcurrencyThreads), true),
    ("ttunlov:concurrency/types", concurrency_types_js, "concurrency/types.ts", Some("concurrency/types.d.ts"), None, true),
    ("ttunlov:concurrency/workers", concurrency_workers_js, "concurrency/workers.ts", Some("concurrency/workers.d.ts"), None, true),
    ("ttunlov:richtext/_markdown/block-matchers", richtext_markdown_block_matchers_js, "richtext/_markdown/block-matchers.ts", Some("richtext/_markdown/block-matchers.d.ts"), None, true),
    ("ttunlov:richtext/_markdown/blocks", richtext_markdown_blocks_js, "richtext/_markdown/blocks.ts", Some("richtext/_markdown/blocks.d.ts"), None, true),
    ("ttunlov:richtext/_markdown/delimiters", richtext_markdown_delimiters_js, "richtext/_markdown/delimiters.ts", Some("richtext/_markdown/delimiters.d.ts"), None, true),
    ("ttunlov:richtext/_markdown/inlines", richtext_markdown_inlines_js, "richtext/_markdown/inlines.ts", Some("richtext/_markdown/inlines.d.ts"), None, true),
    ("ttunlov:richtext/_markdown/references", richtext_markdown_references_js, "richtext/_markdown/references.ts", Some("richtext/_markdown/references.d.ts"), None, true),
    ("ttunlov:richtext/_markdown/renderer", richtext_markdown_renderer_js, "richtext/_markdown/renderer.ts", Some("richtext/_markdown/renderer.d.ts"), None, true),
    ("ttunlov:richtext/_markdown/tables", richtext_markdown_tables_js, "richtext/_markdown/tables.ts", Some("richtext/_markdown/tables.d.ts"), None, true),
    ("ttunlov:richtext/_markdown/text", richtext_markdown_text_js, "richtext/_markdown/text.ts", Some("richtext/_markdown/text.d.ts"), None, true),
    ("ttunlov:richtext/_markdown/types", richtext_markdown_types_js, "richtext/_markdown/types.ts", Some("richtext/_markdown/types.d.ts"), None, true),
    ("ttunlov:richtext/_markdown/api", richtext_markdown_api_js, "richtext/_markdown/api.ts", Some("richtext/_markdown/api.d.ts"), None, true),
    ("ttunlov:richtext/html", richtext_html_js, "richtext/html.ts", Some("richtext/html.d.ts"), None, true),
    ("ttunlov:richtext/markdown", richtext_markdown_js, "richtext/markdown.ts", Some("richtext/markdown.d.ts"), None, true),
    ("ttunlov:rpc/errors", rpc_errors_js, "rpc/errors.ts", Some("rpc/errors.d.ts"), None, true),
    ("ttunlov:rpc/codec", rpc_codec_js, "rpc/codec.ts", Some("rpc/codec.d.ts"), None, true),
    ("ttunlov:rpc/types", rpc_types_js, "rpc/types.ts", Some("rpc/types.d.ts"), None, true),
    ("ttunlov:rpc/_session/context", rpc_session_context_js, "rpc/_session/context.ts", Some("rpc/_session/context.d.ts"), None, true),
    ("ttunlov:rpc/_session/target", rpc_session_target_js, "rpc/_session/target.ts", Some("rpc/_session/target.d.ts"), None, true),
    ("ttunlov:rpc/_session/value", rpc_session_value_js, "rpc/_session/value.ts", Some("rpc/_session/value.d.ts"), None, true),
    ("ttunlov:rpc/_session/proxy", rpc_session_proxy_js, "rpc/_session/proxy.ts", Some("rpc/_session/proxy.d.ts"), None, true),
    ("ttunlov:rpc/_session/session", rpc_session_session_js, "rpc/_session/session.ts", Some("rpc/_session/session.d.ts"), None, true),
    ("ttunlov:rpc/session", rpc_session_js, "rpc/session.ts", Some("rpc/session.d.ts"), None, true),
    ("ttunlov:rpc/http", rpc_http_js, "rpc/http.ts", Some("rpc/http.d.ts"), None, true),
    ("ttunlov:rpc/memory", rpc_memory_js, "rpc/memory.ts", Some("rpc/memory.d.ts"), None, true),
    ("ttunlov:serialize/_internal/binary-document", serialize_internal_binary_document_js, "serialize/_internal/binary-document.ts", Some("serialize/_internal/binary-document.d.ts"), None, true),
    ("ttunlov:serialize/_internal/text", serialize_internal_text_js, "serialize/_internal/text.ts", Some("serialize/_internal/text.d.ts"), None, true),
    ("ttunlov:serialize/cbor", serialize_cbor_js, "serialize/cbor.ts", Some("serialize/cbor.d.ts"), None, true),
    ("ttunlov:serialize/csv", serialize_csv_js, "serialize/csv.ts", Some("serialize/csv.d.ts"), None, true),
    ("ttunlov:serialize/_json5/lexer", serialize_json5_lexer_js, "serialize/_json5/lexer.ts", Some("serialize/_json5/lexer.d.ts"), None, true),
    ("ttunlov:serialize/_json5/parser", serialize_json5_parser_js, "serialize/_json5/parser.ts", Some("serialize/_json5/parser.d.ts"), None, true),
    ("ttunlov:serialize/_json5/stringify", serialize_json5_stringify_js, "serialize/_json5/stringify.ts", Some("serialize/_json5/stringify.d.ts"), None, true),
    ("ttunlov:serialize/json5", serialize_json5_js, "serialize/json5.ts", Some("serialize/json5.d.ts"), None, true),
    ("ttunlov:serialize/jsonc", serialize_jsonc_js, "serialize/jsonc.ts", Some("serialize/jsonc.d.ts"), None, true),
    ("ttunlov:serialize/jsonl", serialize_jsonl_js, "serialize/jsonl.ts", Some("serialize/jsonl.d.ts"), None, true),
    ("ttunlov:serialize/msgpack", serialize_msgpack_js, "serialize/msgpack.ts", Some("serialize/msgpack.d.ts"), None, true),
    ("ttunlov:serialize/_structured-clone/types", serialize_structured_clone_types_js, "serialize/_structured-clone/types.ts", Some("serialize/_structured-clone/types.d.ts"), None, true),
    ("ttunlov:serialize/_structured-clone/serialize", serialize_structured_clone_serialize_js, "serialize/_structured-clone/serialize.ts", Some("serialize/_structured-clone/serialize.d.ts"), None, true),
    ("ttunlov:serialize/_structured-clone/deserialize", serialize_structured_clone_deserialize_js, "serialize/_structured-clone/deserialize.ts", Some("serialize/_structured-clone/deserialize.d.ts"), None, true),
    ("ttunlov:serialize/_structured-clone/clone", serialize_structured_clone_clone_js, "serialize/_structured-clone/clone.ts", Some("serialize/_structured-clone/clone.d.ts"), None, true),
    ("ttunlov:serialize/structured-clone", serialize_structured_clone_js, "serialize/structured-clone.ts", Some("serialize/structured-clone.d.ts"), None, true),
    ("ttunlov:serialize/_toml/cursor", serialize_toml_cursor_js, "serialize/_toml/cursor.ts", Some("serialize/_toml/cursor.d.ts"), None, true),
    ("ttunlov:serialize/_toml/parser", serialize_toml_parser_js, "serialize/_toml/parser.ts", Some("serialize/_toml/parser.d.ts"), None, true),
    ("ttunlov:serialize/_toml/scalars", serialize_toml_scalars_js, "serialize/_toml/scalars.ts", Some("serialize/_toml/scalars.d.ts"), None, true),
    ("ttunlov:serialize/_toml/stringify", serialize_toml_stringify_js, "serialize/_toml/stringify.ts", Some("serialize/_toml/stringify.d.ts"), None, true),
    ("ttunlov:serialize/_toml/strings", serialize_toml_strings_js, "serialize/_toml/strings.ts", Some("serialize/_toml/strings.d.ts"), None, true),
    ("ttunlov:serialize/_toml/types", serialize_toml_types_js, "serialize/_toml/types.ts", Some("serialize/_toml/types.d.ts"), None, true),
    ("ttunlov:serialize/toml", serialize_toml_js, "serialize/toml.ts", Some("serialize/toml.d.ts"), None, true),
    ("ttunlov:serialize/types", serialize_types_js, "serialize/types.ts", Some("serialize/types.d.ts"), None, true),
    ("ttunlov:serialize/values", serialize_values_js, "serialize/values.ts", Some("serialize/values.d.ts"), None, true),
    ("ttunlov:serialize/_yaml/collections", serialize_yaml_collections_js, "serialize/_yaml/collections.ts", Some("serialize/_yaml/collections.d.ts"), None, true),
    ("ttunlov:serialize/_yaml/cursor", serialize_yaml_cursor_js, "serialize/_yaml/cursor.ts", Some("serialize/_yaml/cursor.d.ts"), None, true),
    ("ttunlov:serialize/_yaml/flow", serialize_yaml_flow_js, "serialize/_yaml/flow.ts", Some("serialize/_yaml/flow.d.ts"), None, true),
    ("ttunlov:serialize/_yaml/properties", serialize_yaml_properties_js, "serialize/_yaml/properties.ts", Some("serialize/_yaml/properties.d.ts"), None, true),
    ("ttunlov:serialize/_yaml/resolver", serialize_yaml_resolver_js, "serialize/_yaml/resolver.ts", Some("serialize/_yaml/resolver.d.ts"), None, true),
    ("ttunlov:serialize/_yaml/scalars", serialize_yaml_scalars_js, "serialize/_yaml/scalars.ts", Some("serialize/_yaml/scalars.d.ts"), None, true),
    ("ttunlov:serialize/_yaml/stringify", serialize_yaml_stringify_js, "serialize/_yaml/stringify.ts", Some("serialize/_yaml/stringify.d.ts"), None, true),
    ("ttunlov:serialize/_yaml/types", serialize_yaml_types_js, "serialize/_yaml/types.ts", Some("serialize/_yaml/types.d.ts"), None, true),
    ("ttunlov:serialize/_yaml/parser", serialize_yaml_parser_js, "serialize/_yaml/parser.ts", Some("serialize/_yaml/parser.d.ts"), None, true),
    ("ttunlov:serialize/yaml", serialize_yaml_js, "serialize/yaml.ts", Some("serialize/yaml.d.ts"), None, true),
    ("ttunlov:text/_fluent/lexer", text_fluent_lexer_js, "text/_fluent/lexer.ts", Some("text/_fluent/lexer.d.ts"), None, true),
    ("ttunlov:text/_fluent/parser", text_fluent_parser_js, "text/_fluent/parser.ts", Some("text/_fluent/parser.d.ts"), None, true),
    ("ttunlov:text/_fluent/resolver", text_fluent_resolver_js, "text/_fluent/resolver.ts", Some("text/_fluent/resolver.d.ts"), None, true),
    ("ttunlov:text/_fluent/types", text_fluent_types_js, "text/_fluent/types.ts", Some("text/_fluent/types.d.ts"), None, true),
    ("ttunlov:text/_fluent/bundle", text_fluent_bundle_js, "text/_fluent/bundle.ts", Some("text/_fluent/bundle.d.ts"), None, true),
    ("ttunlov:text/_jinja2/evaluator", text_jinja2_evaluator_js, "text/_jinja2/evaluator.ts", Some("text/_jinja2/evaluator.d.ts"), None, true),
    ("ttunlov:text/_jinja2/expression-lexer", text_jinja2_expression_lexer_js, "text/_jinja2/expression-lexer.ts", Some("text/_jinja2/expression-lexer.d.ts"), None, true),
    ("ttunlov:text/_jinja2/expression-parser", text_jinja2_expression_parser_js, "text/_jinja2/expression-parser.ts", Some("text/_jinja2/expression-parser.d.ts"), None, true),
    ("ttunlov:text/_jinja2/expressions", text_jinja2_expressions_js, "text/_jinja2/expressions.ts", Some("text/_jinja2/expressions.d.ts"), None, true),
    ("ttunlov:text/_jinja2/filters", text_jinja2_filters_js, "text/_jinja2/filters.ts", Some("text/_jinja2/filters.d.ts"), None, true),
    ("ttunlov:text/_jinja2/functions", text_jinja2_functions_js, "text/_jinja2/functions.ts", Some("text/_jinja2/functions.d.ts"), None, true),
    ("ttunlov:text/_jinja2/lexer", text_jinja2_lexer_js, "text/_jinja2/lexer.ts", Some("text/_jinja2/lexer.d.ts"), None, true),
    ("ttunlov:text/_jinja2/parser", text_jinja2_parser_js, "text/_jinja2/parser.ts", Some("text/_jinja2/parser.d.ts"), None, true),
    ("ttunlov:text/_jinja2/tests", text_jinja2_tests_js, "text/_jinja2/tests.ts", Some("text/_jinja2/tests.d.ts"), None, true),
    ("ttunlov:text/_jinja2/types", text_jinja2_types_js, "text/_jinja2/types.ts", Some("text/_jinja2/types.d.ts"), None, true),
    ("ttunlov:text/_jinja2/values", text_jinja2_values_js, "text/_jinja2/values.ts", Some("text/_jinja2/values.d.ts"), None, true),
    ("ttunlov:text/_jinja2/environment", text_jinja2_environment_js, "text/_jinja2/environment.ts", Some("text/_jinja2/environment.d.ts"), None, true),
    ("ttunlov:text/_ansi/types", text_ansi_types_js, "text/_ansi/types.ts", Some("text/_ansi/types.d.ts"), None, true),
    ("ttunlov:text/_ansi/render", text_ansi_render_js, "text/_ansi/render.ts", Some("text/_ansi/render.d.ts"), None, true),
    ("ttunlov:text/_ansi/helpers", text_ansi_helpers_js, "text/_ansi/helpers.ts", Some("text/_ansi/helpers.d.ts"), None, true),
    ("ttunlov:text/ansi", text_ansi_js, "text/ansi.ts", Some("text/ansi.d.ts"), None, true),
    ("ttunlov:text/case", text_case_js, "text/case.ts", Some("text/case.d.ts"), None, true),
    ("ttunlov:text/fluent", text_fluent_js, "text/fluent.ts", Some("text/fluent.d.ts"), None, true),
    ("ttunlov:text/format", text_format_js, "text/format.ts", Some("text/format.d.ts"), None, true),
    ("ttunlov:text/glob", text_glob_js, "text/glob.ts", Some("text/glob.d.ts"), None, true),
    ("ttunlov:text/highlight", text_highlight_js, "text/highlight.ts", Some("text/highlight.d.ts"), Some(CapabilityId::TextHighlight), true),
    ("ttunlov:text/jinja2", text_jinja2_js, "text/jinja2.ts", Some("text/jinja2.d.ts"), None, true),
    ("ttunlov:text/lines", text_lines_js, "text/lines.ts", Some("text/lines.d.ts"), None, true),
    ("ttunlov:text/media-types", text_media_types_js, "text/media-types.ts", Some("text/media-types.d.ts"), None, true),
    ("ttunlov:text/similarity", text_similarity_js, "text/similarity.ts", Some("text/similarity.d.ts"), None, true),
    ("ttunlov:text/slugify", text_slugify_js, "text/slugify.ts", Some("text/slugify.d.ts"), None, true),
    ("ttunlov:text/strings", text_strings_js, "text/strings.ts", Some("text/strings.d.ts"), None, true),
    ("ttunlov:cli/_internal/file-option-loader", cli_internal_file_option_loader_js, "cli/_internal/file-option-loader.ts", Some("cli/_internal/file-option-loader.d.ts"), None, true),
    ("ttunlov:cli/_command/builders", cli_command_builders_js, "cli/_command/builders.ts", Some("cli/_command/builders.d.ts"), None, true),
    ("ttunlov:cli/_command/completion", cli_command_completion_js, "cli/_command/completion.ts", Some("cli/_command/completion.d.ts"), None, true),
    ("ttunlov:cli/_command/help", cli_command_help_js, "cli/_command/help.ts", Some("cli/_command/help.d.ts"), None, true),
    ("ttunlov:cli/_command/parser", cli_command_parser_js, "cli/_command/parser.ts", Some("cli/_command/parser.d.ts"), None, true),
    ("ttunlov:cli/_command/runner", cli_command_runner_js, "cli/_command/runner.ts", Some("cli/_command/runner.d.ts"), None, true),
    ("ttunlov:cli/_command/schema", cli_command_schema_js, "cli/_command/schema.ts", Some("cli/_command/schema.d.ts"), None, true),
    ("ttunlov:cli/_command/types", cli_command_types_js, "cli/_command/types.ts", Some("cli/_command/types.d.ts"), None, true),
    ("ttunlov:cli/_command/validation", cli_command_validation_js, "cli/_command/validation.ts", Some("cli/_command/validation.d.ts"), None, true),
    ("ttunlov:cli/command", cli_command_js, "cli/command.ts", Some("cli/command.d.ts"), None, true),
    ("ttunlov:cli/environment", cli_environment_js, "cli/environment.ts", Some("cli/environment.d.ts"), None, true),
    ("ttunlov:cli/json", cli_json_js, "cli/json.ts", Some("cli/json.d.ts"), None, true),
    ("ttunlov:cli/json5", cli_json5_js, "cli/json5.ts", Some("cli/json5.d.ts"), None, true),
    ("ttunlov:cli/jsonc", cli_jsonc_js, "cli/jsonc.ts", Some("cli/jsonc.d.ts"), None, true),
    ("ttunlov:cli/toml", cli_toml_js, "cli/toml.ts", Some("cli/toml.d.ts"), None, true),
    ("ttunlov:cli/types", cli_types_js, "cli/types.ts", Some("cli/types.d.ts"), None, true),
    ("ttunlov:cli/yaml", cli_yaml_js, "cli/yaml.ts", Some("cli/yaml.d.ts"), None, true),
    ("ttunlov:crypto/_asymmetric-encryptions/rsa", crypto_asymmetric_encryptions_rsa_js, "crypto/_asymmetric-encryptions/rsa.ts", Some("crypto/_asymmetric-encryptions/rsa.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/_asymmetric-encryptions/types", crypto_asymmetric_encryptions_types_js, "crypto/_asymmetric-encryptions/types.ts", Some("crypto/_asymmetric-encryptions/types.d.ts"), None, true),
    ("ttunlov:crypto/_asymmetric-encryptions/operations", crypto_asymmetric_encryptions_operations_js, "crypto/_asymmetric-encryptions/operations.ts", Some("crypto/_asymmetric-encryptions/operations.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/_digests/fnv1a", crypto_digests_fnv1a_js, "crypto/_digests/fnv1a.ts", Some("crypto/_digests/fnv1a.d.ts"), None, true),
    ("ttunlov:crypto/_digests/md5", crypto_digests_md5_js, "crypto/_digests/md5.ts", Some("crypto/_digests/md5.d.ts"), Some(CapabilityId::CryptoDigest), true),
    ("ttunlov:crypto/_digests/sha", crypto_digests_sha_js, "crypto/_digests/sha.ts", Some("crypto/_digests/sha.d.ts"), Some(CapabilityId::CryptoDigest), true),
    ("ttunlov:crypto/_digests/types", crypto_digests_types_js, "crypto/_digests/types.ts", Some("crypto/_digests/types.d.ts"), None, true),
    ("ttunlov:crypto/_digests/operations", crypto_digests_operations_js, "crypto/_digests/operations.ts", Some("crypto/_digests/operations.d.ts"), Some(CapabilityId::CryptoDigest), true),
    ("ttunlov:crypto/_exchanges/ecdh", crypto_exchanges_ecdh_js, "crypto/_exchanges/ecdh.ts", Some("crypto/_exchanges/ecdh.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/_exchanges/types", crypto_exchanges_types_js, "crypto/_exchanges/types.ts", Some("crypto/_exchanges/types.d.ts"), None, true),
    ("ttunlov:crypto/_exchanges/x25519", crypto_exchanges_x25519_js, "crypto/_exchanges/x25519.ts", Some("crypto/_exchanges/x25519.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/_exchanges/operations", crypto_exchanges_operations_js, "crypto/_exchanges/operations.ts", Some("crypto/_exchanges/operations.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/_internal/channels", crypto_internal_channels_js, "crypto/_internal/channels.ts", Some("crypto/_internal/channels.d.ts"), None, true),
    ("ttunlov:crypto/_internal/keys", crypto_internal_keys_js, "crypto/_internal/keys.ts", Some("crypto/_internal/keys.d.ts"), None, true),
    ("ttunlov:crypto/_internal/streams", crypto_internal_streams_js, "crypto/_internal/streams.ts", Some("crypto/_internal/streams.d.ts"), None, true),
    ("ttunlov:crypto/_signatures/ecdsa", crypto_signatures_ecdsa_js, "crypto/_signatures/ecdsa.ts", Some("crypto/_signatures/ecdsa.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/_signatures/ed25519", crypto_signatures_ed25519_js, "crypto/_signatures/ed25519.ts", Some("crypto/_signatures/ed25519.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/_signatures/rsa", crypto_signatures_rsa_js, "crypto/_signatures/rsa.ts", Some("crypto/_signatures/rsa.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/_signatures/types", crypto_signatures_types_js, "crypto/_signatures/types.ts", Some("crypto/_signatures/types.d.ts"), None, true),
    ("ttunlov:crypto/_signatures/operations", crypto_signatures_operations_js, "crypto/_signatures/operations.ts", Some("crypto/_signatures/operations.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/_symmetric-encryptions/aes", crypto_symmetric_encryptions_aes_js, "crypto/_symmetric-encryptions/aes.ts", Some("crypto/_symmetric-encryptions/aes.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/_symmetric-encryptions/chacha", crypto_symmetric_encryptions_chacha_js, "crypto/_symmetric-encryptions/chacha.ts", Some("crypto/_symmetric-encryptions/chacha.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/_symmetric-encryptions/types", crypto_symmetric_encryptions_types_js, "crypto/_symmetric-encryptions/types.ts", Some("crypto/_symmetric-encryptions/types.d.ts"), None, true),
    ("ttunlov:crypto/_symmetric-encryptions/operations", crypto_symmetric_encryptions_operations_js, "crypto/_symmetric-encryptions/operations.ts", Some("crypto/_symmetric-encryptions/operations.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/asymmetric-encryption", crypto_asymmetric_encryption_js, "crypto/asymmetric-encryption.ts", Some("crypto/asymmetric-encryption.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/digest", crypto_digest_js, "crypto/digest.ts", Some("crypto/digest.d.ts"), Some(CapabilityId::CryptoDigest), true),
    ("ttunlov:crypto/exchange", crypto_exchange_js, "crypto/exchange.ts", Some("crypto/exchange.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/key-derivation", crypto_key_derivation_js, "crypto/key-derivation.ts", Some("crypto/key-derivation.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/message-authentication", crypto_message_authentication_js, "crypto/message-authentication.ts", Some("crypto/message-authentication.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/random", crypto_random_js, "crypto/random.ts", Some("crypto/random.d.ts"), Some(CapabilityId::CryptoRandom), true),
    ("ttunlov:crypto/signature", crypto_signature_js, "crypto/signature.ts", Some("crypto/signature.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:crypto/symmetric-encryption", crypto_symmetric_encryption_js, "crypto/symmetric-encryption.ts", Some("crypto/symmetric-encryption.d.ts"), Some(CapabilityId::CryptoCiphers), true),
    ("ttunlov:encoding/_internal/alphabets", encoding_internal_alphabets_js, "encoding/_internal/alphabets.ts", Some("encoding/_internal/alphabets.d.ts"), None, true),
    ("ttunlov:encoding/_internal/base32", encoding_internal_base32_js, "encoding/_internal/base32.ts", Some("encoding/_internal/base32.d.ts"), None, true),
    ("ttunlov:encoding/_internal/block-streams", encoding_internal_block_streams_js, "encoding/_internal/block-streams.ts", Some("encoding/_internal/block-streams.d.ts"), None, true),
    ("ttunlov:encoding/_internal/percent", encoding_internal_percent_js, "encoding/_internal/percent.ts", Some("encoding/_internal/percent.d.ts"), None, true),
    ("ttunlov:encoding/base16", encoding_base16_js, "encoding/base16.ts", Some("encoding/base16.d.ts"), None, true),
    ("ttunlov:encoding/base32", encoding_base32_js, "encoding/base32.ts", Some("encoding/base32.d.ts"), None, true),
    ("ttunlov:encoding/base64", encoding_base64_js, "encoding/base64.ts", Some("encoding/base64.d.ts"), None, true),
    ("ttunlov:encoding/base64url", encoding_base64url_js, "encoding/base64url.ts", Some("encoding/base64url.d.ts"), None, true),
    ("ttunlov:encoding/binary", encoding_binary_js, "encoding/binary.ts", Some("encoding/binary.d.ts"), None, true),
    ("ttunlov:encoding/crockford32", encoding_crockford32_js, "encoding/crockford32.ts", Some("encoding/crockford32.d.ts"), None, true),
    ("ttunlov:encoding/data-url", encoding_data_url_js, "encoding/data-url.ts", Some("encoding/data-url.d.ts"), None, true),
    ("ttunlov:encoding/entities", encoding_entities_js, "encoding/entities.ts", Some("encoding/entities.d.ts"), None, true),
    ("ttunlov:encoding/form-urlencoded", encoding_form_urlencoded_js, "encoding/form-urlencoded.ts", Some("encoding/form-urlencoded.d.ts"), None, true),
    ("ttunlov:encoding/hex", encoding_hex_js, "encoding/hex.ts", Some("encoding/hex.d.ts"), None, true),
    ("ttunlov:encoding/latin1", encoding_latin1_js, "encoding/latin1.ts", Some("encoding/latin1.d.ts"), None, true),
    ("ttunlov:encoding/percent", encoding_percent_js, "encoding/percent.ts", Some("encoding/percent.d.ts"), None, true),
    ("ttunlov:encoding/utf8", encoding_utf8_js, "encoding/utf8.ts", Some("encoding/utf8.d.ts"), None, true),
    ("ttunlov:encoding/vlq", encoding_vlq_js, "encoding/vlq.ts", Some("encoding/vlq.d.ts"), None, true),
    ("ttunlov:identifiers/_internal/bytes", identifiers_internal_bytes_js, "identifiers/_internal/bytes.ts", Some("identifiers/_internal/bytes.d.ts"), None, true),
    ("ttunlov:identifiers/_internal/timestamp", identifiers_internal_timestamp_js, "identifiers/_internal/timestamp.ts", Some("identifiers/_internal/timestamp.d.ts"), None, true),
    ("ttunlov:identifiers/ulid", identifiers_ulid_js, "identifiers/ulid.ts", Some("identifiers/ulid.d.ts"), Some(CapabilityId::CryptoRandom), true),
    ("ttunlov:identifiers/_uuid/types", identifiers_uuid_types_js, "identifiers/_uuid/types.ts", Some("identifiers/_uuid/types.d.ts"), None, true),
    ("ttunlov:identifiers/_uuid/codec", identifiers_uuid_codec_js, "identifiers/_uuid/codec.ts", Some("identifiers/_uuid/codec.d.ts"), None, true),
    ("ttunlov:identifiers/_uuid/generator", identifiers_uuid_generator_js, "identifiers/_uuid/generator.ts", Some("identifiers/_uuid/generator.d.ts"), None, true),
    ("ttunlov:identifiers/uuid", identifiers_uuid_js, "identifiers/uuid.ts", Some("identifiers/uuid.d.ts"), Some(CapabilityId::CryptoRandom), true),
    ("ttunlov:math/clamp", math_clamp_js, "math/clamp.ts", Some("math/clamp.d.ts"), None, true),
    ("ttunlov:random/_internal/defaults", random_internal_defaults_js, "random/_internal/defaults.ts", Some("random/_internal/defaults.d.ts"), Some(CapabilityId::CryptoRandom), true),
    ("ttunlov:random/_internal/lanes", random_internal_lanes_js, "random/_internal/lanes.ts", Some("random/_internal/lanes.d.ts"), None, true),
    ("ttunlov:random/_internal/seeding", random_internal_seeding_js, "random/_internal/seeding.ts", Some("random/_internal/seeding.d.ts"), Some(CapabilityId::CryptoRandom), true),
    ("ttunlov:random/chacha12", random_chacha12_js, "random/chacha12.ts", Some("random/chacha12.d.ts"), None, true),
    ("ttunlov:random/collections", random_collections_js, "random/collections.ts", Some("random/collections.d.ts"), None, true),
    ("ttunlov:random/csprng", random_csprng_js, "random/csprng.ts", Some("random/csprng.d.ts"), Some(CapabilityId::CryptoRandom), true),
    ("ttunlov:random/distributions", random_distributions_js, "random/distributions.ts", Some("random/distributions.d.ts"), None, true),
    ("ttunlov:random/seed", random_seed_js, "random/seed.ts", Some("random/seed.d.ts"), None, true),
    ("ttunlov:random/types", random_types_js, "random/types.ts", Some("random/types.d.ts"), None, true),
    ("ttunlov:random/uniform", random_uniform_js, "random/uniform.ts", Some("random/uniform.d.ts"), None, true),
    ("ttunlov:random/xorshift128plus", random_xorshift128plus_js, "random/xorshift128plus.ts", Some("random/xorshift128plus.d.ts"), None, true),
    ("ttunlov:random/xoshiro256plusplus", random_xoshiro256plusplus_js, "random/xoshiro256plusplus.ts", Some("random/xoshiro256plusplus.d.ts"), None, true),
    ("ttunlov:net/tls", net_tls_js, "net/tls.ts", Some("net/tls.d.ts"), Some(CapabilityId::NetTls), false),
    ("ttunlov:net/tcp", net_tcp_js, "net/tcp.ts", Some("net/tcp.d.ts"), Some(CapabilityId::NetTcp), false),
    ("ttunlov:net/unix", net_unix_js, "net/unix.ts", Some("net/unix.d.ts"), Some(CapabilityId::NetUnix), true),
    ("ttunlov:net/udp", net_udp_js, "net/udp.ts", Some("net/udp.d.ts"), Some(CapabilityId::NetUdp), false),
    ("ttunlov:net/quic", net_quic_js, "net/quic.ts", Some("net/quic.d.ts"), Some(CapabilityId::NetQuic), false),
    ("ttunlov:net/_http/types", net_http_types_js, "net/_http/types.ts", Some("net/_http/types.d.ts"), None, true),
    ("ttunlov:net/_http/server", net_http_server_js, "net/_http/server.ts", Some("net/_http/server.d.ts"), Some(CapabilityId::NetHttp), false),
    ("ttunlov:net/http", net_http_js, "net/http.ts", Some("net/http.d.ts"), None, false),
    ("ttunlov:net/sse", net_sse_js, "net/sse.ts", Some("net/sse.d.ts"), None, true),
    ("ttunlov:net/websocket", net_websocket_js, "net/websocket.ts", Some("net/websocket.d.ts"), Some(CapabilityId::NetWebSocket), false),
    ("ttunlov:net/webtransport", net_webtransport_js, "net/webtransport.ts", Some("net/webtransport.d.ts"), Some(CapabilityId::NetWebTransport), false),
    ("ttunlov:net/webrtc", net_webrtc_js, "net/webrtc.ts", Some("net/webrtc.d.ts"), Some(CapabilityId::NetWebRtc), false),
    ("ttunlov:app/accelerator", ui_accelerator_js, "app/accelerator.ts", Some("app/accelerator.d.ts"), None, true),
    ("ttunlov:app/_window/bridge", ui_window_bridge_js, "app/_window/bridge.ts", Some("app/_window/bridge.d.ts"), Some(CapabilityId::AppWindow), false),
    ("ttunlov:app/_window/document", ui_window_document_js, "app/_window/document.ts", Some("app/_window/document.d.ts"), Some(CapabilityId::AppWindow), false),
    ("ttunlov:app/_window/dom-nodes", ui_window_dom_nodes_js, "app/_window/dom-nodes.ts", Some("app/_window/dom-nodes.d.ts"), Some(CapabilityId::AppWindow), false),
    ("ttunlov:app/_window/events", ui_window_events_js, "app/_window/events.ts", Some("app/_window/events.d.ts"), Some(CapabilityId::AppWindow), false),
    ("ttunlov:app/_window/style", ui_window_style_js, "app/_window/style.ts", Some("app/_window/style.d.ts"), Some(CapabilityId::AppWindow), false),
    ("ttunlov:app/_window/types", ui_window_types_js, "app/_window/types.ts", Some("app/_window/types.d.ts"), Some(CapabilityId::AppWindow), false),
    ("ttunlov:app/_window/lifecycle", ui_window_lifecycle_js, "app/_window/lifecycle.ts", Some("app/_window/lifecycle.d.ts"), Some(CapabilityId::AppWindow), false),
    ("ttunlov:app/window", ui_window_js, "app/window.ts", Some("app/window.d.ts"), Some(CapabilityId::AppWindow), false),
    ("ttunlov:svelte/_internal/context", svelte_internal_context_js, "svelte/_internal/context.ts", Some("svelte/_internal/context.d.ts"), None, true),
    ("ttunlov:svelte/errors", svelte_errors_js, "svelte/errors.ts", Some("svelte/errors.d.ts"), None, true),
    ("ttunlov:svelte/window", svelte_window_js, "svelte/window.ts", Some("svelte/window.d.ts"), Some(CapabilityId::AppWindow), false),
    ("ttunlov:svelte/assets", svelte_assets_js, "svelte/assets.ts", Some("svelte/assets.d.ts"), None, true),
    ("ttunlov:svelte/reactivity", svelte_reactivity_js, "svelte/reactivity.ts", Some("svelte/reactivity.d.ts"), None, false),
    ("ttunlov:app/display", ui_display_js, "app/display.ts", Some("app/display.d.ts"), Some(CapabilityId::AppDisplay), false),
    ("ttunlov:app/theme", ui_theme_js, "app/theme.ts", Some("app/theme.d.ts"), Some(CapabilityId::AppTheme), false),
    ("ttunlov:app/_dialogs/types", ui_dialogs_types_js, "app/_dialogs/types.ts", Some("app/_dialogs/types.d.ts"), None, true),
    ("ttunlov:app/_dialogs/pickers", ui_dialogs_pickers_js, "app/_dialogs/pickers.ts", Some("app/_dialogs/pickers.d.ts"), Some(CapabilityId::AppPickers), true),
    ("ttunlov:app/_dialogs/prompts", ui_dialogs_prompts_js, "app/_dialogs/prompts.ts", Some("app/_dialogs/prompts.d.ts"), Some(CapabilityId::AppDialogs), true),
    ("ttunlov:app/dialogs", ui_dialogs_js, "app/dialogs.ts", Some("app/dialogs.d.ts"), None, true),
    ("ttunlov:app/_menu/types", ui_menu_types_js, "app/_menu/types.ts", Some("app/_menu/types.d.ts"), None, true),
    ("ttunlov:app/_menu/builder", ui_menu_builder_js, "app/_menu/builder.ts", Some("app/_menu/builder.d.ts"), None, true),
    ("ttunlov:app/menu", ui_menu_js, "app/menu.ts", Some("app/menu.d.ts"), None, true),
    ("ttunlov:app/tray", ui_tray_js, "app/tray.ts", Some("app/tray.d.ts"), Some(CapabilityId::AppTray), true),
    ("ttunlov:test/_internal/assertions", test_internal_assertions_js, "test/_internal/assertions.ts", Some("test/_internal/assertions.d.ts"), None, true),
    ("ttunlov:test/_internal/binary", test_internal_binary_js, "test/_internal/binary.ts", Some("test/_internal/binary.d.ts"), None, true),
    ("ttunlov:test/_internal/streams", test_internal_streams_js, "test/_internal/streams.ts", Some("test/_internal/streams.d.ts"), None, true),
    ("ttunlov:test/_internal/contracts", test_internal_contracts_js, "test/_internal/contracts.ts", Some("test/_internal/contracts.d.ts"), None, true),
    ("ttunlov:test/_asserts/runtime", test_asserts_runtime_js, "test/_asserts/runtime.ts", Some("test/_asserts/runtime.d.ts"), None, true),
    ("ttunlov:test/_asserts/types", test_asserts_types_js, "test/_asserts/types.ts", Some("test/_asserts/types.d.ts"), None, true),
    ("ttunlov:test/asserts", test_asserts_js, "test/asserts.ts", Some("test/asserts.d.ts"), None, true),
    ("ttunlov:test/_expect/types", test_expect_types_js, "test/_expect/types.ts", Some("test/_expect/types.d.ts"), None, true),
    ("ttunlov:test/_expect/asymmetric", test_expect_asymmetric_js, "test/_expect/asymmetric.ts", Some("test/_expect/asymmetric.d.ts"), None, true),
    ("ttunlov:test/_expect/matchers", test_expect_matchers_js, "test/_expect/matchers.ts", Some("test/_expect/matchers.d.ts"), None, true),
    ("ttunlov:test/expect", test_expect_js, "test/expect.ts", Some("test/expect.d.ts"), None, true),
    ("ttunlov:test/_runner/executor", test_runner_executor_js, "test/_runner/executor.ts", Some("test/_runner/executor.d.ts"), None, true),
    ("ttunlov:test/_runner/registry", test_runner_registry_js, "test/_runner/registry.ts", Some("test/_runner/registry.d.ts"), None, true),
    ("ttunlov:test/_runner/types", test_runner_types_js, "test/_runner/types.ts", Some("test/_runner/types.d.ts"), None, true),
    ("ttunlov:test/runner", test_runner_js, "test/runner.ts", Some("test/runner.d.ts"), None, true),
    ("ttunlov:webapp/_internal/scopes", webapp_internal_scopes_js, "webapp/_internal/scopes.ts", Some("webapp/_internal/scopes.d.ts"), None, true),
    ("ttunlov:webapp/_internal/server", webapp_internal_server_js, "webapp/_internal/server.ts", Some("webapp/_internal/server.d.ts"), None, true),
    ("ttunlov:webapp/_internal/shared", webapp_internal_shared_js, "webapp/_internal/shared.ts", Some("webapp/_internal/shared.d.ts"), None, true),
    ("ttunlov:web/_internal/channels", web_internal_channels_js, "web/_internal/channels.ts", Some("web/_internal/channels.d.ts"), None, true),
    ("ttunlov:web/_internal/messages", web_internal_messages_js, "web/_internal/messages.ts", Some("web/_internal/messages.d.ts"), None, true),
    ("ttunlov:web/_internal/runtime", web_internal_runtime_js, "web/_internal/runtime.ts", Some("web/_internal/runtime.d.ts"), None, true),
    ("ttunlov:web/_internal/streams", web_internal_streams_js, "web/_internal/streams.ts", Some("web/_internal/streams.d.ts"), None, true),
    ("ttunlov:webapp/_client/links", webapp_client_links_js, "webapp/_client/links.ts", Some("webapp/_client/links.d.ts"), None, true),
    ("ttunlov:webapp/_client/root", webapp_client_root_js, "webapp/_client/root.ts", Some("webapp/_client/root.d.ts"), None, true),
    ("ttunlov:webapp/client", webapp_client_js, "webapp/client.ts", Some("webapp/client.d.ts"), None, true),
    ("ttunlov:webapp/compression", webapp_compression_js, "webapp/compression.ts", Some("webapp/compression.d.ts"), None, true),
    ("ttunlov:webapp/_cookies/types", webapp_cookies_types_js, "webapp/_cookies/types.ts", Some("webapp/_cookies/types.d.ts"), None, true),
    ("ttunlov:webapp/_cookies/codec", webapp_cookies_codec_js, "webapp/_cookies/codec.ts", Some("webapp/_cookies/codec.d.ts"), None, true),
    ("ttunlov:webapp/_cookies/jar", webapp_cookies_jar_js, "webapp/_cookies/jar.ts", Some("webapp/_cookies/jar.d.ts"), None, true),
    ("ttunlov:webapp/_cookies/handles", webapp_cookies_handles_js, "webapp/_cookies/handles.ts", Some("webapp/_cookies/handles.d.ts"), None, true),
    ("ttunlov:webapp/cookies", webapp_cookies_js, "webapp/cookies.ts", Some("webapp/cookies.d.ts"), None, true),
    ("ttunlov:webapp/environment", webapp_environment_js, "webapp/environment.ts", Some("webapp/environment.d.ts"), None, true),
    ("ttunlov:webapp/hot-reload", webapp_hot_reload_js, "webapp/hot-reload.ts", Some("webapp/hot-reload.d.ts"), None, true),
    ("ttunlov:webapp/jinja2", webapp_jinja2_js, "webapp/jinja2.ts", Some("webapp/jinja2.d.ts"), None, true),
    ("ttunlov:webapp/logger", webapp_logger_js, "webapp/logger.ts", Some("webapp/logger.d.ts"), None, true),
    ("ttunlov:webapp/middleware", webapp_middleware_js, "webapp/middleware.ts", Some("webapp/middleware.d.ts"), None, true),
    ("ttunlov:webapp/mpa", webapp_mpa_js, "webapp/mpa.ts", Some("webapp/mpa.d.ts"), None, true),
    ("ttunlov:webapp/request", webapp_request_js, "webapp/request.ts", Some("webapp/request.d.ts"), None, true),
    ("ttunlov:webapp/router", webapp_router_js, "webapp/router.ts", Some("webapp/router.d.ts"), None, true),
    ("ttunlov:webapp/rpc", webapp_rpc_js, "webapp/rpc.ts", Some("webapp/rpc.d.ts"), None, true),
    ("ttunlov:webapp/_security/cors", webapp_security_cors_js, "webapp/_security/cors.ts", Some("webapp/_security/cors.d.ts"), None, true),
    ("ttunlov:webapp/_security/csp", webapp_security_csp_js, "webapp/_security/csp.ts", Some("webapp/_security/csp.d.ts"), None, true),
    ("ttunlov:webapp/_security/csrf", webapp_security_csrf_js, "webapp/_security/csrf.ts", Some("webapp/_security/csrf.d.ts"), None, true),
    ("ttunlov:webapp/_security/headers", webapp_security_headers_js, "webapp/_security/headers.ts", Some("webapp/_security/headers.d.ts"), None, true),
    ("ttunlov:webapp/_security/types", webapp_security_types_js, "webapp/_security/types.ts", Some("webapp/_security/types.d.ts"), None, true),
    ("ttunlov:webapp/security", webapp_security_js, "webapp/security.ts", Some("webapp/security.d.ts"), None, true),
    ("ttunlov:webapp/server", webapp_server_js, "webapp/server.ts", Some("webapp/server.d.ts"), None, true),
    ("ttunlov:webapp/spa", webapp_spa_js, "webapp/spa.ts", Some("webapp/spa.d.ts"), None, true),
    ("ttunlov:webapp/ssg", webapp_ssg_js, "webapp/ssg.ts", Some("webapp/ssg.d.ts"), None, true),
    ("ttunlov:webapp/ssr", webapp_ssr_js, "webapp/ssr.ts", Some("webapp/ssr.d.ts"), None, true),
    ("ttunlov:webapp/svelte", webapp_svelte_js, "webapp/svelte.ts", Some("webapp/svelte.d.ts"), None, true),
    ("ttunlov:webapp/types", webapp_types_js, "webapp/types.ts", Some("webapp/types.d.ts"), None, true),
    ("ttunlov:webapp/vfs", webapp_vfs_js, "webapp/vfs.ts", Some("webapp/vfs.d.ts"), None, true),
    ("svelte/reactivity/window", svelte_reactivity_window_js, "svelte/reactivity/window.ts", None, Some(CapabilityId::AppWindow), false),
}

macro_rules! define_internal_shim_modules {
    ($( $relative:literal ),* $(,)?) => {
        const INTERNAL_SHIM_RELATIVE_PATHS: &[&str] = &[
            $( $relative, )*
        ];

        /// Returns the type-stripped, ES2021-lowered JavaScript for a private
        /// `stdlib/{web,js}/_<mod>/*.ts` helper referenced by relative import from an
        /// ambient boot shim.
        #[must_use]
        pub fn lookup_internal_shim_js(relative_path: &str) -> Option<&'static str> {
            match relative_path {
                $(
                    $relative => {
                        static CACHED: LazyLock<String> = LazyLock::new(|| {
                            transpile_stdlib_ts(
                                concat!("stdlib/", $relative),
                                include_str!(concat!("../../../stdlib/", $relative)),
                            )
                        });
                        Some(CACHED.as_str())
                    }
                )*
                _ => None,
            }
        }

        #[cfg(test)]
        const INTERNAL_SHIM_TS_ASSETS: &[StdlibAsset] = &[
            $( ts_asset!($relative), )*
        ];
    };
}

// Private boot-shim helper modules resolved exclusively via relative `./` or `../`
// imports from `stdlib/{web,js}/*` shims (never exposed as `ttunlov:*` specifiers).
define_internal_shim_modules! {
    "js/_es2026/shared.ts",
    "js/_es2026/uint8array-encoding.ts",
    "js/_es2026/float16.ts",
    "js/_es2026/iterator-helpers.ts",
    "js/_es2026/set-methods.ts",
    "js/_es2026/misc.ts",
    "web/_core/dom-exception.ts",
    "web/_core/events.ts",
    "web/_core/event-target.ts",
    "web/_core/abort.ts",
    "web/_fetch/types.ts",
    "web/_fetch/headers.ts",
    "web/_fetch/body.ts",
    "web/_fetch/alt-svc.ts",
    "web/_fetch/event-source.ts",
    "web/_fetch/cache.ts",
    "web/_filesystem/blob-backing.ts",
    "web/_filesystem/streams.ts",
    "web/_filesystem/observer.ts",
    "web/_streams/types.ts",
    "web/_streams/readable-readers.ts",
    "web/_streams/readable.ts",
    "web/_streams/pipe-tee.ts",
    "web/_streams/writable.ts",
    "web/_streams/transform.ts",
    "web/_webrtc/types.ts",
    "web/_webrtc/data-channel.ts",
    "web/_webtransport/pending-requests.ts",
    "web/_webtransport/streams.ts",
}

/// Resolves a relative `./` or `../` import from an embedded `stdlib/` boot shim
/// against the private boot-shim helper table.
#[must_use]
pub fn resolve_internal_shim_relative(
    importer_relative_path: &str,
    specifier: &str,
) -> Option<&'static str> {
    let normalized = normalize_relative_module_path(importer_relative_path, specifier)?;
    let candidates = [normalized.clone(), format!("{normalized}.ts")];
    for candidate in &candidates {
        if let Some(&matched) = INTERNAL_SHIM_RELATIVE_PATHS
            .iter()
            .find(|&&entry| entry == candidate.as_str())
        {
            return Some(matched);
        }
    }
    None
}

/// Returns all embedded TypeScript runtime shims checked by strict `tsrs` validation.
#[cfg(test)]
#[must_use]
pub fn runtime_ts_sources() -> &'static [StdlibAsset] {
    static CACHED: LazyLock<Vec<StdlibAsset>> = LazyLock::new(|| {
        let mut assets = Vec::with_capacity(
            GLOBAL_RUNTIME_TS_ASSETS.len()
                + INTERNAL_SHIM_TS_ASSETS.len()
                + SCOPED_RUNTIME_TS_ASSETS.len(),
        );
        assets.extend_from_slice(GLOBAL_RUNTIME_TS_ASSETS);
        assets.extend_from_slice(INTERNAL_SHIM_TS_ASSETS);
        for &asset in SCOPED_RUNTIME_TS_ASSETS {
            if !asset.virtual_path.is_empty() {
                assets.push(asset);
            }
        }
        assets
    });
    CACHED.as_slice()
}

const STATIC_AMBIENT_ASSETS: &[StdlibAsset] = &[
    dts_asset!("ambient/console.d.ts"),
    dts_asset!("ambient/core.d.ts"),
    dts_asset!("ambient/performance.d.ts"),
    dts_asset!("ambient/scheduling.d.ts"),
    dts_asset!("ambient/encoding.d.ts"),
    dts_asset!("ambient/es-primitives.d.ts"),
    dts_asset!("ambient/es-objects.d.ts"),
    dts_asset!("ambient/es-collections.d.ts"),
    dts_asset!("ambient/es-binary.d.ts"),
    dts_asset!("ambient/es-control.d.ts"),
    dts_asset!("ambient/async-context.d.ts"),
    dts_asset!("ambient/es2026.d.ts"),
    dts_asset!("ambient/temporal.d.ts"),
    dts_asset!("ambient/intl.d.ts"),
    dts_asset!("ambient/streams.d.ts"),
    dts_asset!("ambient/compression.d.ts"),
    dts_asset!("ambient/blob.d.ts"),
    dts_asset!("ambient/url.d.ts"),
    dts_asset!("ambient/urlpattern.d.ts"),
    dts_asset!("ambient/crypto.d.ts"),
    dts_asset!("ambient/timers.d.ts"),
    dts_asset!("ambient/filesystem.d.ts"),
    dts_asset!("ambient/storage.d.ts"),
    dts_asset!("ambient/channels.d.ts"),
    dts_asset!("ambient/locks.d.ts"),
    dts_asset!("ambient/navigator.d.ts"),
    dts_asset!("ambient/notifications.d.ts"),
    dts_asset!("ambient/fetch.d.ts"),
    dts_asset!("ambient/websocket.d.ts"),
    dts_asset!("ambient/webtransport.d.ts"),
    dts_asset!("ambient/webrtc.d.ts"),
    dts_asset!("ambient/dom.d.ts"),
    dts_asset!("ambient/svelte-runes.d.ts"),
    dts_asset!("svelte/mod.d.ts"),
];

/// Returns all ambient `.d.ts` declarations (static Web/ES globals + generated `declare module "ttunlov:*"`).
#[must_use]
pub fn ambient_declarations() -> &'static [StdlibAsset] {
    static CACHED: LazyLock<Vec<StdlibAsset>> = LazyLock::new(|| {
        let mut assets =
            Vec::with_capacity(STATIC_AMBIENT_ASSETS.len() + GENERATED_MODULE_SOURCES.len());
        assets.extend_from_slice(STATIC_AMBIENT_ASSETS);
        for &(specifier, virtual_path, ts_source) in GENERATED_MODULE_SOURCES {
            if specifier.is_empty() {
                continue;
            }
            let generated = generate_ambient_module_dts(specifier, ts_source);
            assets.push(StdlibAsset {
                virtual_path,
                contents: Box::leak(generated.into_boxed_str()),
            });
        }
        assets
    });
    CACHED.as_slice()
}

/// Client `"svelte"` entry wrapper that re-exports upstream `src/index-client.js`
/// together with `effect` and `get_current_window` helpers consumed by `ttunlov:svelte/*`.
pub const SVELTE_CLIENT_ENTRY_WRAPPER_JS: &str = "\
import { $window } from './internal/client/dom/operations.js';\n\
export * from './index-client.js';\n\
export { user_effect as effect } from './internal/client/index.js';\n\
export function get_current_window() { return $window; }\n";

/// Virtual `esm-env` module for client-target Svelte bundles (`BROWSER = true`).
const ESM_ENV_CLIENT_JS: &str = "export const DEV = false;\nexport const BROWSER = true;\n";

/// Virtual `esm-env` module for server-target Svelte bundles (`BROWSER = false`).
const ESM_ENV_SERVER_JS: &str = "export const DEV = false;\nexport const BROWSER = false;\n";

/// Lightweight `devalue` shim providing `uneval` for upstream `svelte/internal/server`.
const DEVALUE_SHIM_JS: &str = r#"function escape_string(text) {
  return JSON.stringify(text)
    .replace(/</g, "\\u003C")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
export function uneval(value, replacer) {
  const seen = new Set();
  function walk(current) {
    if (typeof replacer === "function") {
      const replaced = replacer(current);
      if (replaced !== undefined) return replaced;
    }
    if (current === undefined) return "void 0";
    if (current === null) return "null";
    const kind = typeof current;
    if (kind === "boolean") return current ? "true" : "false";
    if (kind === "number") {
      if (Object.is(current, -0)) return "-0";
      if (Number.isNaN(current)) return "NaN";
      if (current === Infinity) return "Infinity";
      if (current === -Infinity) return "-Infinity";
      return String(current);
    }
    if (kind === "bigint") return String(current) + "n";
    if (kind === "string") return escape_string(current);
    if (current instanceof Date) {
      return "new Date(" + (Number.isNaN(current.getTime()) ? "NaN" : current.getTime()) + ")";
    }
    if (current instanceof RegExp) return current.toString();
    if (current instanceof URL) return "new URL(" + escape_string(current.href) + ")";
    if (seen.has(current)) throw new Error("Cannot stringify circular reference");
    seen.add(current);
    try {
      if (Array.isArray(current)) {
        return "[" + current.map((entry) => walk(entry)).join(",") + "]";
      }
      if (current instanceof Map) {
        const entries = Array.from(current.entries()).map(
          ([key, entry]) => "[" + walk(key) + "," + walk(entry) + "]"
        );
        return "new Map([" + entries.join(",") + "])";
      }
      if (current instanceof Set) {
        const entries = Array.from(current.values()).map((entry) => walk(entry));
        return "new Set([" + entries.join(",") + "])";
      }
      const entries = Object.keys(current).map(
        (key) => escape_string(key) + ":" + walk(current[key])
      );
      return "{" + entries.join(",") + "}";
    } finally {
      seen.delete(current);
    }
  }
  return walk(value);
}
"#;

/// Resolution result for a vendored Svelte 5 or Svelte support specifier.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SvelteModuleResolution {
    /// A `.js` file under `vendor/svelte/packages/svelte/src/` (patched into `OUT_DIR`).
    VendoredFile(&'static str),
    /// The client `"svelte"` entry wrapper (re-exports `./index-client.js` plus `ttunlov` helpers).
    ClientEntryWrapper,
    /// A small inline virtual JS module (`svelte/reactivity/window`, `esm-env`, `devalue`, etc.).
    InlineModule {
        /// Stable virtual module identifier (without leading `\0`).
        virtual_id: &'static str,
        /// JavaScript source text.
        code: &'static str,
    },
}

/// Looks up a patched vendored Svelte runtime `.js` file by its path relative to
/// `vendor/svelte/packages/svelte/src/`.
#[must_use]
pub fn lookup_vendored_svelte_file(relative_path: &str) -> Option<&'static str> {
    vendored_svelte::VENDORED_SVELTE_FILES
        .binary_search_by_key(&relative_path, |&(key, _)| key)
        .ok()
        .map(|index| vendored_svelte::VENDORED_SVELTE_FILES[index].1)
}

/// Resolves a relative import (`./...` or `../...`) originating from a vendored Svelte `.js`
/// file to the canonical relative key in `VENDORED_SVELTE_FILES`.
#[must_use]
fn normalize_relative_module_path(importer_relative_path: &str, specifier: &str) -> Option<String> {
    if !specifier.starts_with("./") && !specifier.starts_with("../") {
        return None;
    }

    let mut segments: Vec<&str> = importer_relative_path.split('/').collect();
    // Drop the importer filename to obtain its parent directory segments.
    let _ = segments.pop();

    for part in specifier.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                segments.pop()?;
            }
            segment => segments.push(segment),
        }
    }

    Some(segments.join("/"))
}

pub fn resolve_vendored_svelte_relative(
    importer_relative_path: &str,
    specifier: &str,
) -> Option<&'static str> {
    let normalized = normalize_relative_module_path(importer_relative_path, specifier)?;
    let candidates = [
        normalized.clone(),
        format!("{normalized}.js"),
        format!("{normalized}/index.js"),
    ];
    for candidate in &candidates {
        if let Ok(index) = vendored_svelte::VENDORED_SVELTE_FILES
            .binary_search_by_key(&candidate.as_str(), |&(key, _)| key)
        {
            return Some(vendored_svelte::VENDORED_SVELTE_FILES[index].0);
        }
    }
    None
}

/// Resolves a bare `svelte`, `svelte/*`, `#client/constants`, `esm-env`, `devalue`, or
/// `node:async_hooks` specifier according to `vendor/svelte/packages/svelte/package.json`
/// `"exports"` for the given [`SvelteTarget`].
#[must_use]
pub fn resolve_svelte_specifier(
    specifier: &str,
    target: SvelteTarget,
) -> Option<SvelteModuleResolution> {
    let is_client = matches!(target, SvelteTarget::Client);
    match specifier {
        "svelte" => Some(if is_client {
            SvelteModuleResolution::ClientEntryWrapper
        } else {
            SvelteModuleResolution::VendoredFile("index-server.js")
        }),
        "svelte/animate" => Some(SvelteModuleResolution::VendoredFile("animate/index.js")),
        "svelte/attachments" => Some(SvelteModuleResolution::VendoredFile("attachments/index.js")),
        "svelte/easing" => Some(SvelteModuleResolution::VendoredFile("easing/index.js")),
        "svelte/events" => Some(SvelteModuleResolution::VendoredFile("events/index.js")),
        "svelte/internal" => Some(SvelteModuleResolution::VendoredFile("internal/index.js")),
        "svelte/internal/client" => Some(SvelteModuleResolution::VendoredFile(
            "internal/client/index.js",
        )),
        "svelte/internal/server" => Some(SvelteModuleResolution::VendoredFile(
            "internal/server/index.js",
        )),
        "svelte/internal/disclose-version" => Some(SvelteModuleResolution::VendoredFile(
            "internal/disclose-version.js",
        )),
        "svelte/internal/init-operations" => {
            Some(SvelteModuleResolution::VendoredFile(if is_client {
                "internal/init-operations.js"
            } else {
                "internal/server/init-operations.js"
            }))
        }
        "svelte/internal/flags/async" => Some(SvelteModuleResolution::VendoredFile(
            "internal/flags/async.js",
        )),
        "svelte/internal/flags/legacy" => Some(SvelteModuleResolution::VendoredFile(
            "internal/flags/legacy.js",
        )),
        "svelte/internal/flags/tracing" => Some(SvelteModuleResolution::VendoredFile(
            "internal/flags/tracing.js",
        )),
        "svelte/internal/flags/custom-renderer" => {
            Some(SvelteModuleResolution::VendoredFile(if is_client {
                "internal/flags/custom-renderer.js"
            } else {
                "internal/flags/custom-renderer-server.js"
            }))
        }
        "svelte/legacy" => Some(SvelteModuleResolution::VendoredFile(if is_client {
            "legacy/legacy-client.js"
        } else {
            "legacy/legacy-server.js"
        })),
        "svelte/motion" => Some(SvelteModuleResolution::VendoredFile("motion/index.js")),
        "svelte/reactivity" => Some(SvelteModuleResolution::VendoredFile(if is_client {
            "reactivity/index-client.js"
        } else {
            "reactivity/index-server.js"
        })),
        "svelte/reactivity/window" => Some(SvelteModuleResolution::InlineModule {
            virtual_id: "svelte/reactivity/window",
            code: svelte_reactivity_window_js(),
        }),
        "svelte/renderer" => Some(SvelteModuleResolution::VendoredFile(if is_client {
            "renderer/index.js"
        } else {
            "renderer/index-server.js"
        })),
        "svelte/server" => Some(SvelteModuleResolution::VendoredFile("server/index.js")),
        "svelte/store" => Some(SvelteModuleResolution::VendoredFile(if is_client {
            "store/index-client.js"
        } else {
            "store/index-server.js"
        })),
        "svelte/transition" => Some(SvelteModuleResolution::VendoredFile("transition/index.js")),
        "#client/constants" => Some(SvelteModuleResolution::VendoredFile(
            "internal/client/constants.js",
        )),
        "esm-env" => Some(SvelteModuleResolution::InlineModule {
            virtual_id: if is_client {
                "esm-env:client"
            } else {
                "esm-env:server"
            },
            code: if is_client {
                ESM_ENV_CLIENT_JS
            } else {
                ESM_ENV_SERVER_JS
            },
        }),
        "devalue" => Some(SvelteModuleResolution::InlineModule {
            virtual_id: "devalue",
            code: DEVALUE_SHIM_JS,
        }),
        _ => None,
    }
}

/// Returns `true` if `specifier` is a known `svelte` or `svelte/*` runtime export.
#[must_use]
pub fn is_known_svelte_specifier(specifier: &str) -> bool {
    (specifier == "svelte" || specifier.starts_with("svelte/"))
        && resolve_svelte_specifier(specifier, SvelteTarget::Client).is_some()
}
