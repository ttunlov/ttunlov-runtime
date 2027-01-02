//! AOT TypeScript and Svelte 5 compiler, bundler, syntax lowering, capability analyzer,
//! embedded stdlib registry, and C ABI bootstrap generator for `ttunlov`.

pub mod app_config;
pub mod boot;
pub mod browser_bundle;
pub(crate) mod browser_entries;
pub mod capabilities;
pub(crate) mod dts_rollup;
pub mod frontend;
pub(crate) mod importmap;
pub(crate) mod jsx;
pub mod lowering;
pub(crate) mod module_graph;
pub mod sourcemap_chain;
pub(crate) mod stdlib;
pub mod type_aware_lint;
pub(crate) mod worker_entries;
