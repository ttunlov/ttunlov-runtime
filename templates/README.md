# Zero-SDK Export Templates (`templates/`)

Scripts and C ABI headers for assembling `ttunlov` zero-SDK host export templates
([Architecture ADR 3](../docs/architecture/003-bundled-llvm-driver-and-zero-sdk-export-templates.md)).

## Contents

- `include/ttunlov_app_config.h` — Stable `ttunlov_app_config_t` C ABI header shared by generated `app_config.c` and prebuilt `libhost_runtime.a`.
- `include/linux/*.h` — Minimal self-contained Linux C headers for zero-SDK compilation of `shermes`-emitted `app_unit.c` and `app_config.c`.
- `generate_linux_stubs.sh` — Generates minimal baseline glibc dynamic link stubs (`libc.so.6`, `libm.so.6`, `libdl.so.2`, `libpthread.so.0`, `librt.so.1`) and minimal CRT objects (`crt1.o`, `crti.o`, `crtn.o`) for zero-SDK linking.
- `assemble_host_template.sh` — Assembles `templates/<platform>/<arch>/` with `libhost_runtime.a`, `libhermes_bridge.a`, `libhermes_lean.a`, `libc++.a`, `libunwind.a`, `libclang_rt.builtins.a`, `shermes` headers, `ttunlov_app_config.h`, and OS link stubs.
