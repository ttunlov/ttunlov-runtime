# ADR 4: Pure-Rust Cross-Platform Binary Packaging, Manifest Patching, and Code Signing

## Context

Producing runnable binaries and installable mobile packages across Linux, Windows, macOS, Android, and iOS ordinarily delegates final linking, bundle assembly, manifest generation, and code signing to platform-native tools such as `xcodebuild`, `codesign`, `lipo`, `aapt2`, `zipalign`, `apksigner`, or `link.exe`. Requiring those tools makes cross-compilation from a single developer workstation impossible without external SDKs.

An alternative was restricting each host OS to building only its own native format, or requiring developers to supply external signing and packaging scripts after `lld` finishes. Both options break the zero-SDK cross-compilation model established in [ADR 3](./003-bundled-llvm-driver-export-templates-and-binary-size-profile.md) and leave Apple Silicon and Android artifacts unexecutable without manual post-processing.

## Decision

We will implement all Stage 6 binary packaging, manifest patching, and code signing across all five target platforms in pure Rust inside the toolchain bridge (`ttunlov:toolchain/packaging` and `ttunlov:toolchain/signing`, [ADR 10](./010-isolated-toolchain-bridge-and-toolchain-stdlib-modules.md)), invoked by the self-hosted CLI ([ADR 11](./011-self-hosted-typescript-cli-bootstrap-target-matrix-and-caching.md)) over the prebuilt export template stubs and bundled `lld` outputs.

On Linux, `ld.lld` emits a stripped ELF executable (`0o755`) linked against minimal glibc 2.28 baseline headers, `crt1.o`/`crti.o`/`crtn.o`, `.so` link stubs (`libc`, `libm`, `libdl`, `libpthread`), and static `libc++.a` and `libunwind.a`, while UI and portal integrations use runtime `dlopen` and pure-Rust `zbus` with zero GTK3 dependencies ([ADR 37](./037-cross-platform-desktop-integration-and-zero-gtk-linux-architecture.md)). On Windows, `ld.lld` emits a standalone PE/COFF `.exe` against MinGW-w64 UCRT headers, CRT objects, and `.a` import stubs (`kernel32`, `ws2_32`, `bcrypt`, `user32`, `d3d12`, `dxgi`), patching the PE32/PE32+ header to select the `CONSOLE` subsystem for headless builds and the `WINDOWS` subsystem with attach-if-present console support when `ttunlov:app/window` is linked.

On macOS (`aarch64-apple-macos12.0` and `x86_64-apple-macos12.0`) and iOS (`aarch64-apple-ios15.0`), `ld64.lld` links against minimal Darwin/iOS `.tbd` framework stubs (including precompiled `launcher.o` on iOS for `UIApplicationMain` and Metal hosting). A pure-Rust Mach-O stitcher combines `arm64` and `x86-64` slices into 16 KB page-aligned universal fat binaries on macOS, the packager assembles `.app` directories (and compresses `Payload/<App>.app` into `.ipa` on iOS) with `Info.plist` normalizing `_` to `-` in `CFBundleIdentifier`, and `apple-codesign` applies mandatory ad-hoc signing in pure Rust so Apple Silicon executes immediately without Xcode.

On Android (`aarch64-linux-android24`, `armv7a-linux-androideabi24`, `x86_64-linux-android24`, `i686-linux-android24`), `ld.lld --shared` links `libapp.so` per ABI against Bionic API 24 stub `.so`s (`libc`, `libm`, `libdl`, `liblog`, `libandroid`, `libvulkan`) and `libc++_static.a`. The packager injects `lib/<abi>/libapp.so` into the prebuilt compiled `.apk` or `.aab` shell template (hosting a minimal `NativeActivity`/JNI bootstrap), patches the binary `AndroidManifest.xml` `package` attribute (normalizing `-` to `_` from `<PROJECT-ID>`) and app label in Rust, 4-byte/page-aligns uncompressed `.so` entries, and signs with APK Signature Scheme v2/v3 in pure Rust using an auto-generated debug keystore in the CLI's OS-native application data directory (`<ApplicationDirectories.data>/signing/android/debug.keystore`). Custom Developer ID, production Android keystores, and iOS `.p12`/`.mobileprovision` configuration are deferred for future specification ([ADR 21](./021-permanently-excluded-and-deferred-platform-apis.md)).

## Status

Accepted

## Consequences

Any host OS can produce ready-to-run desktop executables, signed universal macOS `.app` bundles, debug-signed Android `.apk`/`.aab` packages, and ad-hoc signed iOS `.app`/`.ipa` archives without installing Xcode, the Android NDK, Gradle, or MSVC. Separating packaging (`ttunlov:toolchain/packaging`) from cryptographic signing (`ttunlov:toolchain/signing`) keeps each toolchain engine focused and independently reusable.

Ad-hoc Apple signatures and cached Android debug keys suffice for local execution and testing, but distribution through the Apple App Store or Google Play Store requires external re-signing until production signing metadata is added to `ttunlov.toml` ([ADR 6](./006-project-manifest-and-deterministic-project-id-derivation.md)). In addition, the toolchain bridge must maintain binary `AndroidManifest.xml`, APK v2/v3, PE subsystem, and Mach-O fat-header encoders directly in Rust.
