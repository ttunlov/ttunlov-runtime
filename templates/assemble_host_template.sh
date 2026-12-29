#!/usr/bin/env bash
# Assembles a host (platform, arch) zero-SDK export template under
# templates/<platform>/<arch>/ containing:
#   - libhost_runtime.a
#   - libhermes_bridge.a
#   - libhermes_lean.a
#   - libc++.a (plus libc++abi.a if separate)
#   - libunwind.a
#   - libclang_rt.builtins.a
#   - shermes C runtime headers
#   - ttunlov_app_config.h
#   - minimal host OS C headers + dynamic link stubs + CRT objects
#
# Usage:
#   ./templates/assemble_host_template.sh [options]
#
# Options:
#   --platform <linux|macos|windows>   Target platform (default: detected host)
#   --arch <x86-64|arm64>              Target arch (default: detected host)
#   --out-dir <dir>                    Template output dir (default: templates/<platform>/<arch>)
#   --host-runtime <path/to/libhost_runtime.a>
#   --hermes-bridge <path/to/libhermes_bridge.a>
#   --hermes-lean <path/to/libhermes_lean.a>
#   --shermes-include <dir>            Directory containing shermes runtime headers
#   --runtimes-dir <dir>               Directory containing libc++.a, libunwind.a, libclang_rt.builtins.a
#   --cc <path/to/clang>               Clang binary for generating OS link stubs

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

detect_host_platform() {
	case "$(uname -s)" in
	Linux) echo "linux" ;;
	Darwin) echo "macos" ;;
	MINGW* | MSYS* | CYGWIN*) echo "windows" ;;
	*)
		echo "Unsupported host OS: $(uname -s)" >&2; exit 1
		;;
	esac
}

detect_host_arch() {
	case "$(uname -m)" in
	x86_64 | amd64) echo "x86-64" ;;
	aarch64 | arm64) echo "arm64" ;;
	*)
		echo "Unsupported host arch: $(uname -m)" >&2; exit 1
		;;
	esac
}

PLATFORM="$(detect_host_platform)"
ARCH="$(detect_host_arch)"
OUT_DIR=""
HOST_RUNTIME=""
TOOLCHAIN_BRIDGE=""
HERMES_BRIDGE=""
HERMES_LEAN=""
SHERMES_INCLUDE=""
RUNTIMES_DIR="${REPO_ROOT}/toolchain/dist/runtimes"
CC="${CC:-clang}"

require_arg() {
	if [[ "$2" -lt 2 ]]; then
		echo "error: $1 requires a value" >&2
		exit 1
	fi
}

while [[ $# -gt 0 ]]; do
	case "$1" in
	--platform)
		require_arg "$1" "$#"
		PLATFORM="$2"; shift 2
		;;
	--arch)
		require_arg "$1" "$#"
		ARCH="$2"; shift 2
		;;
	--out-dir)
		require_arg "$1" "$#"
		OUT_DIR="$2"; shift 2
		;;
	--host-runtime)
		require_arg "$1" "$#"
		HOST_RUNTIME="$2"; shift 2
		;;
	--toolchain-bridge)
		require_arg "$1" "$#"
		TOOLCHAIN_BRIDGE="$2"; shift 2
		;;
	--hermes-bridge)
		require_arg "$1" "$#"
		HERMES_BRIDGE="$2"; shift 2
		;;
	--hermes-lean)
		require_arg "$1" "$#"
		HERMES_LEAN="$2"; shift 2
		;;
	--shermes-include)
		require_arg "$1" "$#"
		SHERMES_INCLUDE="$2"; shift 2
		;;
	--runtimes-dir)
		require_arg "$1" "$#"
		RUNTIMES_DIR="$2"; shift 2
		;;
	--cc)
		require_arg "$1" "$#"
		CC="$2"; shift 2
		;;
	-h | --help)
		sed -n '2,27p' "$0"
		exit 0
		;;
	*)
		echo "Unknown argument: $1" >&2
		exit 1
		;;
	esac
done

OUT_DIR="${OUT_DIR:-${SCRIPT_DIR}/${PLATFORM}/${ARCH}}"

case "${PLATFORM}:${ARCH}" in
linux:x86-64) TRIPLE="x86_64-unknown-linux-gnu" ;;
linux:arm64) TRIPLE="aarch64-unknown-linux-gnu" ;;
macos:arm64) TRIPLE="arm64-apple-darwin" ;;
macos:x86-64) TRIPLE="x86_64-apple-darwin" ;;
windows:x86-64) TRIPLE="x86_64-pc-windows-gnu" ;;
*)
	echo "error: unsupported host template target ${PLATFORM}/${ARCH}" >&2
	exit 1
	;;
esac

if [[ "${PLATFORM}" != "linux" ]]; then
	echo "error: host template assembly for '${PLATFORM}' is not implemented yet" >&2
	exit 1
fi

mkdir -p "$(dirname "${OUT_DIR}")"
STAGING_DIR="$(mktemp -d "${OUT_DIR}.staging.XXXXXX")"
trap 'rm -rf "${STAGING_DIR}"' EXIT
LIB_DIR="${STAGING_DIR}/lib"
INC_DIR="${STAGING_DIR}/include"
mkdir -p "${LIB_DIR}" "${INC_DIR}"

file_stamp() {
	local target="$1"
	if [[ -f "${target}" ]]; then
		stat -c '%Y:%s' "${target}" 2>/dev/null || stat -f '%m:%z' "${target}"
	else
		echo "missing"
	fi
}

copy_fast() {
	local src="$1"
	local dst="$2"
	cp --reflink=auto "${src}" "${dst}" 2>/dev/null || cp "${src}" "${dst}"
}

copy_required() {
	local src="$1"
	local dst="$2"
	local label="$3"
	if [[ -n "${src}" && -f "${src}" ]]; then
		copy_fast "${src}" "${dst}"
		echo "  [+] ${label} <- ${src}"
	else
		echo "error: required archive '${label}' not found (${src:-unset})" >&2
		exit 1
	fi
}

TEMPLATE_STAMP=$(
	printf '%s\n' \
		"platform=${PLATFORM}" \
		"arch=${ARCH}" \
		"triple=${TRIPLE}" \
		"script=$(file_stamp "${SCRIPT_DIR}/assemble_host_template.sh")" \
		"stubs_script=$(file_stamp "${SCRIPT_DIR}/generate_linux_stubs.sh")" \
		"abi_header=$(file_stamp "${SCRIPT_DIR}/include/ttunlov_app_config.h")" \
		"host_runtime=$(file_stamp "${HOST_RUNTIME}")" \
		"toolchain_bridge=$(file_stamp "${TOOLCHAIN_BRIDGE}")" \
		"hermes_bridge=$(file_stamp "${HERMES_BRIDGE}")" \
		"hermes_lean=$(file_stamp "${HERMES_LEAN}")" \
		"libcxx=$(file_stamp "${RUNTIMES_DIR}/libc++.a")" \
		"libcxxabi=$(file_stamp "${RUNTIMES_DIR}/libc++abi.a")" \
		"libunwind=$(file_stamp "${RUNTIMES_DIR}/libunwind.a")" \
		"libclang_rt=$(file_stamp "${RUNTIMES_DIR}/libclang_rt.builtins.a")"
)

if [[ -f "${OUT_DIR}/.template.stamp" && -f "${OUT_DIR}/lib/libhost_runtime.a" ]] && [[ "$(<"${OUT_DIR}/.template.stamp")" == "${TEMPLATE_STAMP}" ]]; then
	echo "==> Export template up-to-date: ${OUT_DIR}"
	exit 0
fi

echo "==> Assembling export template ${PLATFORM}/${ARCH} (${TRIPLE}) in ${OUT_DIR}"

# 1. Copy ttunlov C ABI header.
copy_fast "${SCRIPT_DIR}/include/ttunlov_app_config.h" "${INC_DIR}/ttunlov_app_config.h"

# 2. Copy prebuilt Rust & Hermes static archives.
copy_required "${HOST_RUNTIME}" "${LIB_DIR}/libhost_runtime.a" "libhost_runtime.a"
TOOLCHAIN_BRIDGE_STAMP="$(file_stamp "${TOOLCHAIN_BRIDGE}")"
if [[ -n "${TOOLCHAIN_BRIDGE}" && -f "${TOOLCHAIN_BRIDGE}" ]]; then
	if [[ -f "${OUT_DIR}/.toolchain_bridge.stamp" && -f "${OUT_DIR}/lib/libtoolchain_bridge.a" ]] && [[ "$(<"${OUT_DIR}/.toolchain_bridge.stamp")" == "${TOOLCHAIN_BRIDGE_STAMP}" ]]; then
		copy_fast "${OUT_DIR}/lib/libtoolchain_bridge.a" "${LIB_DIR}/libtoolchain_bridge.a"
		echo "  [+] libtoolchain_bridge.a <- cached (unchanged)"
	else
		LLD_BIN="$(dirname "${CC}")/ld.lld"
		if [[ ! -x "${LLD_BIN}" ]]; then
			LLD_BIN="ld.lld"
		fi
		UNDEFINED_FLAGS=()
		while IFS= read -r symbol_name; do
			if [[ -n "${symbol_name}" ]]; then
				UNDEFINED_FLAGS+=("-u" "${symbol_name}")
			fi
		done < <(nm -g --defined-only "${TOOLCHAIN_BRIDGE}" | awk '$3 ~ /^ttunlov_toolchain_/ { print $3 }' | sort -u)
		"${LLD_BIN}" -r "${UNDEFINED_FLAGS[@]}" "${TOOLCHAIN_BRIDGE}" -o "${STAGING_DIR}/toolchain_bridge.o"
		objcopy -w -G 'ttunlov_toolchain_*' -G 'DW.ref.*' "${STAGING_DIR}/toolchain_bridge.o"
		ar rcs "${LIB_DIR}/libtoolchain_bridge.a" "${STAGING_DIR}/toolchain_bridge.o"
		echo "  [+] libtoolchain_bridge.a <- ${TOOLCHAIN_BRIDGE} (localized)"
	fi
	printf '%s\n' "${TOOLCHAIN_BRIDGE_STAMP}" >"${STAGING_DIR}/.toolchain_bridge.stamp"
fi
copy_required "${HERMES_BRIDGE}" "${LIB_DIR}/libhermes_bridge.a" "libhermes_bridge.a"
copy_required "${HERMES_LEAN}" "${LIB_DIR}/libhermes_lean.a" "libhermes_lean.a"

# 3. Copy C++ and compiler runtime static archives.
copy_required "${RUNTIMES_DIR}/libc++.a" "${LIB_DIR}/libc++.a" "libc++.a"
if [[ -f "${RUNTIMES_DIR}/libc++abi.a" ]]; then
	copy_fast "${RUNTIMES_DIR}/libc++abi.a" "${LIB_DIR}/libc++abi.a"
	echo "  [+] libc++abi.a <- ${RUNTIMES_DIR}/libc++abi.a"
fi
copy_required "${RUNTIMES_DIR}/libunwind.a" "${LIB_DIR}/libunwind.a" "libunwind.a"
copy_required "${RUNTIMES_DIR}/libclang_rt.builtins.a" "${LIB_DIR}/libclang_rt.builtins.a" "libclang_rt.builtins.a"

# 4. Copy shermes C runtime headers.
if [[ -n "${SHERMES_INCLUDE}" && -d "${SHERMES_INCLUDE}" ]]; then
	cp -a "${SHERMES_INCLUDE}/." "${INC_DIR}/"
	echo "  [+] shermes headers <- ${SHERMES_INCLUDE}"
else
	echo "error: --shermes-include directory not found (${SHERMES_INCLUDE:-unset})" >&2
	exit 1
fi

# 5. Generate minimal host OS C headers and dynamic link stubs.
SCAN_ARGS=()
shopt -s nullglob
for archive in "${LIB_DIR}"/*.a; do
	if [[ -f "${archive}" ]]; then
		SCAN_ARGS+=(--scan-archive "${archive}")
	fi
done
shopt -u nullglob
bash "${SCRIPT_DIR}/generate_linux_stubs.sh" \
	--arch "${ARCH}" \
	--out-dir "${STAGING_DIR}" \
	--cc "${CC}" \
	"${SCAN_ARGS[@]}"

printf '%s\n' "${TEMPLATE_STAMP}" >"${STAGING_DIR}/.template.stamp"

rm -rf "${OUT_DIR}"
mv "${STAGING_DIR}" "${OUT_DIR}"

echo "==> Export template ready: ${OUT_DIR}"
