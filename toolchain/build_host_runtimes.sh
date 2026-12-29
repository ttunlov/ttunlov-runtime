#!/usr/bin/env bash
# Builds static C++ and compiler runtime archives (libc++.a, libc++abi.a,
# libunwind.a, libclang_rt.builtins.a) with -ffunction-sections -fdata-sections
# for ttunlov export templates.
#
# Usage:
#   ./toolchain/build_host_runtimes.sh [--source-dir <llvm-project>] [--build-dir <dir>] [--out-dir <dir>] [--jobs <n>] [--release]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=common.sh
source "${SCRIPT_DIR}/common.sh"

SOURCE_DIR=""
BUILD_DIR=""
OUT_DIR="${SCRIPT_DIR}/dist/runtimes"
JOBS=""
RELEASE_BUILD=0

while [[ $# -gt 0 ]]; do
	case "$1" in
	--source-dir)
		require_arg "$1" "$#"
		SOURCE_DIR="$2"
		shift 2
		;;
	--build-dir)
		require_arg "$1" "$#"
		BUILD_DIR="$2"
		shift 2
		;;
	--out-dir)
		require_arg "$1" "$#"
		OUT_DIR="$2"
		shift 2
		;;
	--jobs)
		require_arg "$1" "$#"
		JOBS="$2"
		shift 2
		;;
	--release)
		RELEASE_BUILD=1
		shift
		;;
	-h | --help)
		print_usage "$0"
		exit 0
		;;
	*)
		echo "Unknown argument: $1" >&2
		exit 1
		;;
	esac
done

require_tools cmake ninja clang clang++

if [[ -z "${SOURCE_DIR}" ]]; then
	SOURCE_DIR="${SCRIPT_DIR}/.src/llvm-project-${LLVM_VERSION}.src"
fi

if [[ ! -f "${SOURCE_DIR}/runtimes/CMakeLists.txt" ]]; then
	echo "error: llvm-project source tree not found at '${SOURCE_DIR}' (pass --source-dir or run build_llvm_driver.sh --download first)" >&2
	exit 1
fi

JOBS="${JOBS:-$(detect_jobs)}"
if [[ -z "${BUILD_DIR}" ]]; then
	if [[ "${RELEASE_BUILD}" -eq 1 ]]; then
		BUILD_DIR="${SCRIPT_DIR}/.build/llvm-runtimes-release"
	else
		BUILD_DIR="${SCRIPT_DIR}/.build/llvm-runtimes"
	fi
fi

SECTION_FLAGS="-ffunction-sections -fdata-sections"
BUILD_TYPE_ARGS=()
if [[ "${RELEASE_BUILD}" -eq 1 ]]; then
	BUILD_TYPE_ARGS+=(
		-DCMAKE_BUILD_TYPE=Release
		-DCMAKE_C_FLAGS_RELEASE="-Oz -DNDEBUG"
		-DCMAKE_CXX_FLAGS_RELEASE="-Oz -DNDEBUG"
		-DLIBCXXABI_ENABLE_DEMANGLING=OFF
	)
else
	BUILD_TYPE_ARGS+=(
		-DCMAKE_BUILD_TYPE=Debug
		-DCMAKE_C_FLAGS_DEBUG="-O0 -gline-tables-only"
		-DCMAKE_CXX_FLAGS_DEBUG="-O0 -gline-tables-only"
		-DLIBCXXABI_ENABLE_DEMANGLING=ON
	)
fi

if command -v ld.lld >/dev/null 2>&1; then
	BUILD_TYPE_ARGS+=(-DLLVM_USE_LINKER=lld)
fi
if command -v sccache >/dev/null 2>&1; then
	BUILD_TYPE_ARGS+=(-DCMAKE_C_COMPILER_LAUNCHER=sccache -DCMAKE_CXX_COMPILER_LAUNCHER=sccache)
elif command -v ccache >/dev/null 2>&1; then
	BUILD_TYPE_ARGS+=(-DCMAKE_C_COMPILER_LAUNCHER=ccache -DCMAKE_CXX_COMPILER_LAUNCHER=ccache)
fi

clean_stale_cmake_build_dir "${BUILD_DIR}"

cmake -G Ninja \
	-S "${SOURCE_DIR}/runtimes" \
	-B "${BUILD_DIR}" \
	"${BUILD_TYPE_ARGS[@]}" \
	-DCMAKE_C_COMPILER=clang \
	-DCMAKE_CXX_COMPILER=clang++ \
	-DCMAKE_C_FLAGS="${SECTION_FLAGS}" \
	-DCMAKE_CXX_FLAGS="${SECTION_FLAGS}" \
	-DLLVM_ENABLE_RUNTIMES="${LLVM_ENABLE_RUNTIMES}" \
	-DCOMPILER_RT_BUILD_BUILTINS=ON \
	-DCOMPILER_RT_BUILD_CRT=ON \
	-DCOMPILER_RT_BUILD_SANITIZERS=OFF \
	-DCOMPILER_RT_BUILD_XRAY=OFF \
	-DCOMPILER_RT_BUILD_LIBFUZZER=OFF \
	-DCOMPILER_RT_BUILD_PROFILE=OFF \
	-DCOMPILER_RT_BUILD_MEMPROF=OFF \
	-DCOMPILER_RT_BUILD_ORC=OFF \
	-DLIBUNWIND_ENABLE_SHARED=OFF \
	-DLIBUNWIND_ENABLE_STATIC=ON \
	-DLIBCXXABI_ENABLE_SHARED=OFF \
	-DLIBCXXABI_ENABLE_STATIC=ON \
	-DLIBCXXABI_USE_LLVM_UNWINDER=ON \
	-DLIBCXXABI_ENABLE_STATIC_UNWINDER=ON \
	-DLIBCXX_ENABLE_SHARED=OFF \
	-DLIBCXX_ENABLE_STATIC=ON \
	-DLIBCXX_ENABLE_STATIC_ABI_LIBRARY=ON \
	-DLIBCXX_USE_COMPILER_RT=ON \
	-DLIBCXX_CXX_ABI=libcxxabi

ninja -C "${BUILD_DIR}" -j "${JOBS}" builtins unwind cxxabi cxx

mkdir -p "$(dirname "${OUT_DIR}")"
STAGING_DIR="$(mktemp -d "${OUT_DIR}.staging.XXXXXX")"
trap 'rm -rf "${STAGING_DIR}"' EXIT

copy_built_archive() {
	local pattern="$1"
	local dst_name="$2"
	local required="$3"
	local found=""
	local candidate=""
	while IFS= read -r candidate; do
		found="${candidate}"
		break
	done < <(find "${BUILD_DIR}" -type f -name "${pattern}" | LC_ALL=C sort)
	if [[ -n "${found}" ]]; then
		cp "${found}" "${STAGING_DIR}/${dst_name}"
	elif [[ "${required}" == "required" ]]; then
		echo "error: expected built archive matching '${pattern}' not found under ${BUILD_DIR}" >&2
		exit 1
	fi
}

copy_built_archive 'libc++.a' 'libc++.a' required
copy_built_archive 'libc++abi.a' 'libc++abi.a' optional
copy_built_archive 'libunwind.a' 'libunwind.a' required
copy_built_archive 'libclang_rt.builtins*.a' 'libclang_rt.builtins.a' required

if [[ -d "${BUILD_DIR}/include/c++/v1" ]]; then
	mkdir -p "${STAGING_DIR}/include/c++"
	cp -a "${BUILD_DIR}/include/c++/v1" "${STAGING_DIR}/include/c++/v1"
else
	echo "error: expected built libc++ headers at '${BUILD_DIR}/include/c++/v1'" >&2
	exit 1
fi

rm -rf "${OUT_DIR}"
mv "${STAGING_DIR}" "${OUT_DIR}"
trap - EXIT

ls -lh "${OUT_DIR}"
