#!/usr/bin/env bash
# Reproducible build & packaging script for ttunlov's single-driver LLVM Clang+lld
# binary and Clang builtin headers.
#
# Usage:
#   ./toolchain/build_llvm_driver.sh [options]
#
# Options:
#   --source-dir <dir>   Existing llvm-project source tree (skips download)
#   --download           Download pinned llvm-project tarball from GitHub releases
#   --build-dir <dir>    CMake build directory (default: toolchain/.build/llvm-driver)
#   --stage-dir <dir>    Staging directory before archiving (default: toolchain/.stage/<ver>)
#   --out-dir <dir>      Output directory for .tar.zst archive (default: toolchain/dist)
#   --lto <OFF|Thin|Full> Enable LTO when building the driver (default: OFF)
#   --jobs <n>           Parallel ninja jobs (default: nproc)
#   --release            Build MinSizeRel stripped release driver with max zstd compression
#   --no-strip           Do not strip the driver binary

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=common.sh
source "${SCRIPT_DIR}/common.sh"

SOURCE_DIR=""
DOWNLOAD=0
BUILD_DIR=""
STAGE_DIR=""
OUT_DIR="${SCRIPT_DIR}/dist"
LLVM_LTO="OFF"
JOBS=""
RELEASE_BUILD=0
NO_STRIP=0

while [[ $# -gt 0 ]]; do
	case "$1" in
	--source-dir)
		require_arg "$1" "$#"
		SOURCE_DIR="$2"
		shift 2
		;;
	--download)
		DOWNLOAD=1
		shift
		;;
	--build-dir)
		require_arg "$1" "$#"
		BUILD_DIR="$2"
		shift 2
		;;
	--stage-dir)
		require_arg "$1" "$#"
		STAGE_DIR="$2"
		shift 2
		;;
	--out-dir)
		require_arg "$1" "$#"
		OUT_DIR="$2"
		shift 2
		;;
	--lto)
		require_arg "$1" "$#"
		LLVM_LTO="$2"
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
	--no-strip)
		NO_STRIP=1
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

HOST_PLATFORM="$(detect_host_platform)"
HOST_ARCH="$(detect_host_arch)"
if [[ -z "${BUILD_DIR}" ]]; then
	if [[ "${RELEASE_BUILD}" -eq 1 ]]; then
		BUILD_DIR="${SCRIPT_DIR}/.build/llvm-driver-release"
	else
		BUILD_DIR="${SCRIPT_DIR}/.build/llvm-driver"
	fi
fi
STAGE_DIR="${STAGE_DIR:-${SCRIPT_DIR}/.stage/llvm-${LLVM_VERSION}-${HOST_PLATFORM}-${HOST_ARCH}}"
JOBS="${JOBS:-$(detect_jobs)}"
if [[ "${RELEASE_BUILD}" -eq 1 ]]; then
	ZSTD_LEVEL="${TOOLCHAIN_ZSTD_LEVEL}"
else
	ZSTD_LEVEL="1"
	NO_STRIP=1
fi

require_tools cmake ninja zstd tar

EXTRACT_TMP_DIR=""
ARCHIVE_TMP_PATH=""
cleanup() {
	if [[ -n "${EXTRACT_TMP_DIR}" ]]; then
		rm -rf "${EXTRACT_TMP_DIR}"
	fi
	if [[ -n "${ARCHIVE_TMP_PATH}" ]]; then
		rm -f "${ARCHIVE_TMP_PATH}"
	fi
}
trap cleanup EXIT

if [[ -z "${SOURCE_DIR}" ]]; then
	CACHE_SRC="${SCRIPT_DIR}/.src/llvm-project-${LLVM_VERSION}.src"
	if [[ -d "${CACHE_SRC}/llvm" ]]; then
		SOURCE_DIR="${CACHE_SRC}"
	elif [[ "${DOWNLOAD}" -eq 1 ]]; then
		mkdir -p "${SCRIPT_DIR}/.src"
		TARBALL="${SCRIPT_DIR}/.src/llvm-project-${LLVM_VERSION}.src.tar.xz"
		if [[ ! -f "${TARBALL}" ]]; then
			require_tools curl
			echo "==> Downloading ${LLVM_SOURCE_URL}"
			curl -fSL --retry 3 -o "${TARBALL}.tmp" "${LLVM_SOURCE_URL}"
			mv "${TARBALL}.tmp" "${TARBALL}"
		fi
		verify_sha256_hash "${LLVM_SOURCE_SHA256}" "${TARBALL}"
		echo "==> Extracting ${TARBALL}"
		EXTRACT_TMP_DIR="$(mktemp -d "${SCRIPT_DIR}/.src/.extract-${LLVM_VERSION}.XXXXXX")"
		if command -v xz >/dev/null 2>&1; then
			xz -dc -T0 "${TARBALL}" | tar -xf - -C "${EXTRACT_TMP_DIR}"
		else
			tar -xJf "${TARBALL}" -C "${EXTRACT_TMP_DIR}"
		fi
		rm -rf "${CACHE_SRC}"
		mv "${EXTRACT_TMP_DIR}/llvm-project-${LLVM_VERSION}.src" "${CACHE_SRC}"
		rm -rf "${EXTRACT_TMP_DIR}"
		EXTRACT_TMP_DIR=""
		SOURCE_DIR="${CACHE_SRC}"
	else
		echo "error: provide --source-dir <llvm-project> or --download" >&2
		exit 1
	fi
fi

if [[ ! -f "${SOURCE_DIR}/llvm/CMakeLists.txt" ]]; then
	echo "error: invalid llvm-project source directory: ${SOURCE_DIR}" >&2
	exit 1
fi

EXTRA_CMAKE_ARGS=()
if command -v clang >/dev/null 2>&1 && command -v clang++ >/dev/null 2>&1; then
	EXTRA_CMAKE_ARGS+=(-DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++)
fi
if command -v ld.lld >/dev/null 2>&1; then
	EXTRA_CMAKE_ARGS+=(-DLLVM_USE_LINKER=lld)
fi
if command -v sccache >/dev/null 2>&1; then
	EXTRA_CMAKE_ARGS+=(-DCMAKE_C_COMPILER_LAUNCHER=sccache -DCMAKE_CXX_COMPILER_LAUNCHER=sccache)
elif command -v ccache >/dev/null 2>&1; then
	EXTRA_CMAKE_ARGS+=(-DCMAKE_C_COMPILER_LAUNCHER=ccache -DCMAKE_CXX_COMPILER_LAUNCHER=ccache)
fi
EXTRA_CMAKE_ARGS+=(-DLLVM_PARALLEL_LINK_JOBS="${LLVM_PARALLEL_LINK_JOBS:-2}")
if [[ "${LLVM_LTO}" != "OFF" ]]; then
	EXTRA_CMAKE_ARGS+=(-DLLVM_ENABLE_LTO="${LLVM_LTO}")
fi

if [[ "${RELEASE_BUILD}" -eq 1 ]]; then
	EXTRA_CMAKE_ARGS+=(
		-DCMAKE_BUILD_TYPE=MinSizeRel
		-DLLVM_ENABLE_ASSERTIONS=OFF
	)
else
	EXTRA_CMAKE_ARGS+=(
		-DCMAKE_BUILD_TYPE=Debug
		-DLLVM_OPTIMIZED_TABLEGEN=ON
		-DCMAKE_C_FLAGS_DEBUG="-O0 -gline-tables-only"
		-DCMAKE_CXX_FLAGS_DEBUG="-O0 -gline-tables-only"
		-DLLVM_ENABLE_ASSERTIONS=ON
	)
fi

clean_stale_cmake_build_dir "${BUILD_DIR}"

echo "==> Configuring single-driver LLVM ${LLVM_VERSION} (${HOST_PLATFORM}/${HOST_ARCH})"
cmake -G Ninja \
	-S "${SOURCE_DIR}/llvm" \
	-B "${BUILD_DIR}" \
	-DLLVM_ENABLE_PROJECTS="${LLVM_ENABLE_PROJECTS}" \
	-DLLVM_TARGETS_TO_BUILD="${LLVM_TARGETS_TO_BUILD}" \
	-DLLVM_TOOL_LLVM_DRIVER_BUILD=ON \
	-DLLVM_ENABLE_BINDINGS=OFF \
	-DLLVM_ENABLE_OCAMLDOC=OFF \
	-DLLVM_ENABLE_Z3_SOLVER=OFF \
	-DLLVM_ENABLE_LIBXML2=OFF \
	-DLLVM_ENABLE_ZSTD=OFF \
	-DLLVM_ENABLE_ZLIB=OFF \
	-DLLVM_ENABLE_TERMINFO=OFF \
	-DLLVM_INCLUDE_BENCHMARKS=OFF \
	-DLLVM_INCLUDE_EXAMPLES=OFF \
	-DLLVM_INCLUDE_TESTS=OFF \
	-DLLVM_INCLUDE_DOCS=OFF \
	-DLLVM_BUILD_TOOLS=OFF \
	-DLLVM_BUILD_UTILS=OFF \
	-DLLVM_INSTALL_TOOLCHAIN_ONLY=ON \
	-DLLVM_STATIC_LINK_CXX_STDLIB=ON \
	-DCLANG_BUILD_TOOLS=ON \
	-DCLANG_ENABLE_ARCMT=OFF \
	-DCLANG_ENABLE_STATIC_ANALYZER=OFF \
	-DCLANG_ENABLE_OBJC_REWRITER=OFF \
	-DCLANG_INCLUDE_TESTS=OFF \
	-DCLANG_INCLUDE_DOCS=OFF \
	"${EXTRA_CMAKE_ARGS[@]}"

echo "==> Building single-driver 'llvm' and 'clang-resource-headers' (-j${JOBS})"
ninja -C "${BUILD_DIR}" -j "${JOBS}" llvm clang-resource-headers

echo "==> Staging toolchain into ${STAGE_DIR}"
rm -rf "${STAGE_DIR}"
mkdir -p "${STAGE_DIR}/bin" "${STAGE_DIR}/lib/clang/${LLVM_MAJOR}/include"

cp "${BUILD_DIR}/bin/llvm" "${STAGE_DIR}/bin/llvm"
chmod +x "${STAGE_DIR}/bin/llvm"

if [[ "${NO_STRIP}" -eq 0 ]]; then
	if command -v llvm-strip >/dev/null 2>&1; then
		llvm-strip "${STAGE_DIR}/bin/llvm"
	elif command -v strip >/dev/null 2>&1; then
		strip "${STAGE_DIR}/bin/llvm"
	fi
fi

# Create multiplexed driver symlinks for Clang and all lld flavors.
for tool in clang clang++ lld ld.lld lld-link ld64.lld; do
	ln -sf llvm "${STAGE_DIR}/bin/${tool}"
done

# Copy Clang builtin headers (stddef.h, stdint.h, stdbool.h, stdarg.h, atomics, intrinsics).
cp -a "${BUILD_DIR}/lib/clang/${LLVM_MAJOR}/include/." "${STAGE_DIR}/lib/clang/${LLVM_MAJOR}/include/"

# Include Apache 2.0 with LLVM Exception license.
cp "${SOURCE_DIR}/llvm/LICENSE.TXT" "${STAGE_DIR}/LICENSE.TXT"

echo "==> Smoke-testing staged single-driver binary"
"${STAGE_DIR}/bin/clang" --version
"${STAGE_DIR}/bin/ld.lld" --version

mkdir -p "${OUT_DIR}"
ARCHIVE_NAME="ttunlov-llvm-${LLVM_VERSION}-${HOST_PLATFORM}-${HOST_ARCH}.tar.zst"
ARCHIVE_PATH="${OUT_DIR}/${ARCHIVE_NAME}"

echo "==> Archiving and compressing to ${ARCHIVE_PATH} (zstd -${ZSTD_LEVEL})"
ARCHIVE_TMP_PATH="${ARCHIVE_PATH}.tmp"
tar -C "${STAGE_DIR}" -cf - . | zstd -"${ZSTD_LEVEL}" -T0 -f -o "${ARCHIVE_TMP_PATH}"
mv -f "${ARCHIVE_TMP_PATH}" "${ARCHIVE_PATH}"
ARCHIVE_TMP_PATH=""

write_sha256_file "${OUT_DIR}" "${ARCHIVE_NAME}"

ls -lh "${ARCHIVE_PATH}"
echo "==> Done: ${ARCHIVE_PATH}"
