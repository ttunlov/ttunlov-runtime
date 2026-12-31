#!/usr/bin/env bash
set -euo pipefail

BRIDGE_ONLY=0
PREPARE_ONLY=0
RELEASE_BUILD=0
for arg in "$@"; do
	case "${arg}" in
	--bridge-only)
		BRIDGE_ONLY=1
		;;
	--prepare-only)
		PREPARE_ONLY=1
		;;
	--release)
		RELEASE_BUILD=1
		;;
	*)
		echo "Usage: $0 [--bridge-only | --prepare-only] [--release]" >&2
		exit 2
		;;
	esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
HERMES_VENDOR_DIR="${REPO_ROOT}/vendor/hermes"
PATCHES_DIR="${REPO_ROOT}/patches/hermes"
BUILD_ROOT="${SCRIPT_DIR}/.build"
HERMES_SRC="${BUILD_ROOT}/hermes-src"
HERMES_SRC_STAMP="${BUILD_ROOT}/hermes-src.stamp"
if [ "${RELEASE_BUILD}" -eq 1 ]; then
	HERMES_BUILD="${BUILD_ROOT}/hermes-build-release"
	BRIDGE_BUILD="${BUILD_ROOT}/bridge-build-release"
else
	HERMES_BUILD="${BUILD_ROOT}/hermes-build"
	BRIDGE_BUILD="${BUILD_ROOT}/bridge-build"
fi
DIST_DIR="${SCRIPT_DIR}/dist"

if [ -f "${REPO_ROOT}/toolchain/llvm-manifest.env" ]; then
	# shellcheck source=../../toolchain/llvm-manifest.env
	source "${REPO_ROOT}/toolchain/llvm-manifest.env"
else
	LLVM_VERSION="19.1.7"
fi

TTUNLOV_BUILD_JOBS="${TTUNLOV_BUILD_JOBS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)}"
CMAKE_GENERATOR="Unix Makefiles"
if command -v ninja >/dev/null 2>&1; then
	CMAKE_GENERATOR="Ninja"
fi

TTUNLOV_TOOLCHAIN_DIRECTORY="${TTUNLOV_TOOLCHAIN_DIRECTORY:-${REPO_ROOT}/toolchain/dist/llvm}"
if [ -z "${TTUNLOV_LIBCXX_INCLUDE_DIRECTORY:-}" ]; then
	if [ -d "${REPO_ROOT}/toolchain/dist/runtimes/include/c++/v1" ]; then
		TTUNLOV_LIBCXX_INCLUDE_DIRECTORY="${REPO_ROOT}/toolchain/dist/runtimes/include/c++/v1"
	else
		TTUNLOV_LIBCXX_INCLUDE_DIRECTORY="${REPO_ROOT}/toolchain/.build/llvm-runtimes/include/c++/v1"
	fi
fi
TTUNLOV_LIBCXX_LIBRARY_DIRECTORY="${TTUNLOV_LIBCXX_LIBRARY_DIRECTORY:-${REPO_ROOT}/toolchain/dist/runtimes}"

CC_BIN="${CC:-}"
CXX_BIN="${CXX:-}"
if [ -z "${CC_BIN}" ] && [ -x "${TTUNLOV_TOOLCHAIN_DIRECTORY}/bin/clang" ]; then
	CC_BIN="${TTUNLOV_TOOLCHAIN_DIRECTORY}/bin/clang"
elif [ -z "${CC_BIN}" ] && command -v clang >/dev/null 2>&1; then
	CC_BIN="$(command -v clang)"
fi
if [ -z "${CXX_BIN}" ] && [ -x "${TTUNLOV_TOOLCHAIN_DIRECTORY}/bin/clang++" ]; then
	CXX_BIN="${TTUNLOV_TOOLCHAIN_DIRECTORY}/bin/clang++"
elif [ -z "${CXX_BIN}" ] && command -v clang++ >/dev/null 2>&1; then
	CXX_BIN="$(command -v clang++)"
fi

USE_LIBCXX=0
if [ -d "${TTUNLOV_LIBCXX_INCLUDE_DIRECTORY}" ] && [ -f "${TTUNLOV_LIBCXX_LIBRARY_DIRECTORY}/libc++.a" ]; then
	USE_LIBCXX=1
fi

CXX_FLAGS="-ffunction-sections -fdata-sections"
EXE_LINKER_FLAGS=""
if [ "${USE_LIBCXX}" -eq 1 ]; then
	CXX_FLAGS="${CXX_FLAGS} -nostdinc++ -isystem ${TTUNLOV_LIBCXX_INCLUDE_DIRECTORY}"
	EXE_LINKER_FLAGS="-fuse-ld=lld -nostdlib++ -Wl,--start-group ${TTUNLOV_LIBCXX_LIBRARY_DIRECTORY}/libc++.a ${TTUNLOV_LIBCXX_LIBRARY_DIRECTORY}/libc++abi.a ${TTUNLOV_LIBCXX_LIBRARY_DIRECTORY}/libunwind.a -Wl,--end-group -lpthread -ldl -lm"
fi

build_bridge_archive() {
	cp -f "${SCRIPT_DIR}/include/hermes_bridge.h" "${DIST_DIR}/include/hermes_bridge.h"
	if [ -z "${CXX_BIN}" ]; then
		echo "ERROR: No C++ compiler found for bridge build" >&2
		exit 1
	fi
	local opt_flags=(-O0 -gline-tables-only -DNDEBUG)
	if [ "${RELEASE_BUILD}" -eq 1 ]; then
		opt_flags=(-Oz -DNDEBUG)
	fi
	local direct_cxx_args=(
		-std=c++17 "${opt_flags[@]}" -ffunction-sections -fdata-sections -Wall -Wextra
		-I "${SCRIPT_DIR}/include"
		-I "${DIST_DIR}/include"
		-I "${HERMES_SRC}/API"
		-I "${HERMES_SRC}/API/jsi"
		-I "${HERMES_SRC}/public"
		-I "${HERMES_SRC}/include"
		-I "${HERMES_BUILD}/include"
	)
	if [ "${USE_LIBCXX}" -eq 1 ]; then
		direct_cxx_args+=(-nostdinc++ -isystem "${TTUNLOV_LIBCXX_INCLUDE_DIRECTORY}")
	fi
	"${CXX_BIN}" "${direct_cxx_args[@]}" -c "${SCRIPT_DIR}/src/hermes_bridge.cpp" -o "${BRIDGE_BUILD}/hermes_bridge.cpp.o"
	rm -f "${DIST_DIR}/lib/libhermes_bridge.a"
	ar rcs "${DIST_DIR}/lib/libhermes_bridge.a" "${BRIDGE_BUILD}/hermes_bridge.cpp.o"
}

verify_no_libcxx11() {
	if [ "${USE_LIBCXX}" -ne 1 ]; then
		return
	fi
	echo "==> Verifying zero libstdc++ (std::__cxx11) undefined symbols in static archives"
	if nm -u "${DIST_DIR}/lib/libhermes_lean.a" "${DIST_DIR}/lib/libhermes_bridge.a" 2>/dev/null | grep -q "__cxx11"; then
		echo "ERROR: Found libstdc++ __cxx11 undefined symbols in libhermes_lean.a or libhermes_bridge.a!" >&2
		nm -u "${DIST_DIR}/lib/libhermes_lean.a" "${DIST_DIR}/lib/libhermes_bridge.a" | grep "__cxx11" | head -n 20 >&2
		exit 1
	fi
	echo "    [OK] Zero __cxx11 undefined symbols in libhermes_lean.a and libhermes_bridge.a"
}

if [ "${BRIDGE_ONLY}" -eq 1 ]; then
	echo "==> Rebuilding libhermes_bridge.a only (libc++=${USE_LIBCXX})"
	mkdir -p "${BUILD_ROOT}" "${BRIDGE_BUILD}" "${DIST_DIR}/bin" "${DIST_DIR}/lib" "${DIST_DIR}/include"
	build_bridge_archive
	verify_no_libcxx11
	echo "==> Bridge-only build complete: ${DIST_DIR}/lib/libhermes_bridge.a"
	exit 0
fi

if [ ! -f "${HERMES_VENDOR_DIR}/CMakeLists.txt" ]; then
	echo "ERROR: Upstream Hermes submodule not found at ${HERMES_VENDOR_DIR}. Run 'just vendor-sync' first." >&2
	exit 1
fi

mkdir -p "${BUILD_ROOT}" "${BRIDGE_BUILD}" "${DIST_DIR}/bin" "${DIST_DIR}/lib" "${DIST_DIR}/include"

TTUNLOV_HERMES_COMMIT="${TTUNLOV_HERMES_COMMIT:-$(git -C "${HERMES_VENDOR_DIR}" rev-parse HEAD)}"

compute_hermes_source_stamp() {
	local commit="$1"
	local patches_dir="$2"
	(
		LC_ALL=C
		shopt -s nullglob
		printf 'commit=%s\n' "${commit}"
		if [ -d "${patches_dir}" ]; then
			local patch_path
			local patch_digest
			for patch_path in "${patches_dir}"/*.patch; do
				patch_digest="$(sha256sum -- "${patch_path}")"
				printf 'patch=%s %s\n' "$(basename "${patch_path}")" "${patch_digest%% *}"
			done
		fi
	)
}

echo "==> Preparing Static Hermes (${TTUNLOV_HERMES_COMMIT}) in ${HERMES_SRC}"
EXPECTED_STAMP="$(compute_hermes_source_stamp "${TTUNLOV_HERMES_COMMIT}" "${PATCHES_DIR}")"
RECORDED_STAMP=""
if [ -f "${HERMES_SRC_STAMP}" ]; then
	RECORDED_STAMP="$(cat "${HERMES_SRC_STAMP}")"
fi

if [ ! -f "${HERMES_SRC}/CMakeLists.txt" ] || [ "${RECORDED_STAMP}" != "${EXPECTED_STAMP}" ]; then
	echo "==> Copying clean upstream Hermes from ${HERMES_VENDOR_DIR} to ${HERMES_SRC}"
	rm -f "${HERMES_SRC_STAMP}"
	if [ -d "${HERMES_SRC}" ]; then
		chmod -R u+w "${HERMES_SRC}" 2>/dev/null || true
	fi
	rm -rf "${HERMES_SRC}"
	mkdir -p "${HERMES_SRC}"
	tar -C "${HERMES_VENDOR_DIR}" --exclude=.git -cf - . | tar -C "${HERMES_SRC}" -xf -
	chmod -R u+w "${HERMES_SRC}"

	BUILD_ROOT_REAL="$(cd "${BUILD_ROOT}" && pwd -P)"
	if [ -d "${PATCHES_DIR}" ]; then
		(
			LC_ALL=C
			shopt -s nullglob
			for patch_path in "${PATCHES_DIR}"/*.patch; do
				echo "==> Applying patch $(basename "${patch_path}")"
				GIT_CEILING_DIRECTORIES="${BUILD_ROOT_REAL}" git -C "${HERMES_SRC}" apply "${patch_path}"
			done
		)
	fi
	printf '%s\n' "${EXPECTED_STAMP}" >"${HERMES_SRC_STAMP}"
else
	echo "    Scratch Hermes source is up to date."
fi

if [ "${PREPARE_ONLY}" -eq 1 ]; then
	echo "==> Prepare-only complete: ${HERMES_SRC}"
	exit 0
fi

if [ -f "${HERMES_BUILD}/CMakeCache.txt" ]; then
	CACHED_HERMES_BUILD="$(grep -m1 '^CMAKE_CACHEFILE_DIR:INTERNAL=' "${HERMES_BUILD}/CMakeCache.txt" | cut -d= -f2- || true)"
	if [ -n "${CACHED_HERMES_BUILD}" ] && [ "${CACHED_HERMES_BUILD}" != "${HERMES_BUILD}" ]; then
		echo "==> Removing stale CMake build directory (${CACHED_HERMES_BUILD} != ${HERMES_BUILD})"
		rm -rf "${HERMES_BUILD}"
	fi
fi

echo "==> Configuring Static Hermes (commit ${TTUNLOV_HERMES_COMMIT}) with generator=${CMAKE_GENERATOR} (libc++=${USE_LIBCXX})"

CMAKE_ARGS=(
	-G "${CMAKE_GENERATOR}"
	-S "${HERMES_SRC}"
	-B "${HERMES_BUILD}"
)
if [ "${RELEASE_BUILD}" -eq 1 ]; then
	CMAKE_ARGS+=(
		-DCMAKE_BUILD_TYPE=Release
		"-DCMAKE_C_FLAGS_RELEASE=-Oz -DNDEBUG"
		"-DCMAKE_CXX_FLAGS_RELEASE=-Oz -DNDEBUG -DHERMESVM_DISABLE_CODE_COVERAGE_PROFILER"
	)
else
	CMAKE_ARGS+=(
		-DCMAKE_BUILD_TYPE=Debug
		-DHERMES_SLOW_DEBUG=OFF
		"-DCMAKE_C_FLAGS_DEBUG=-O0 -gline-tables-only -DNDEBUG"
		"-DCMAKE_CXX_FLAGS_DEBUG=-O0 -gline-tables-only -DNDEBUG -DHERMESVM_DISABLE_CODE_COVERAGE_PROFILER"
	)
fi
CMAKE_ARGS+=(
	-DHERMESVM_INTERNAL_JAVASCRIPT_NATIVE=ON
	-DHERMES_UNICODE_LITE=OFF
	-DHERMES_ENABLE_INTL=OFF
	-DHERMES_ENABLE_TEST_SUITE=OFF
	-DHERMES_ENABLE_NAPI=OFF
	-DHERMES_ENABLE_CORE_EXTENSIONS=ON
	-DHERMES_ENABLE_CONTRIB_EXTENSIONS=ON
	-DHERMES_BUILD_SHARED_JSI=OFF
	"-DCMAKE_C_FLAGS=-ffunction-sections -fdata-sections"
	"-DCMAKE_CXX_FLAGS=${CXX_FLAGS}"
)
if command -v sccache >/dev/null 2>&1; then
	CMAKE_ARGS+=(-DCMAKE_C_COMPILER_LAUNCHER=sccache -DCMAKE_CXX_COMPILER_LAUNCHER=sccache)
elif command -v ccache >/dev/null 2>&1; then
	CMAKE_ARGS+=(-DCMAKE_C_COMPILER_LAUNCHER=ccache -DCMAKE_CXX_COMPILER_LAUNCHER=ccache)
fi

if [ -n "${EXE_LINKER_FLAGS}" ]; then
	CMAKE_ARGS+=("-DCMAKE_EXE_LINKER_FLAGS=${EXE_LINKER_FLAGS}")
	CMAKE_ARGS+=("-DCMAKE_SHARED_LINKER_FLAGS=${EXE_LINKER_FLAGS}")
fi

if [ -n "${CC_BIN}" ]; then
	CMAKE_ARGS+=("-DCMAKE_C_COMPILER=${CC_BIN}")
fi
if [ -n "${CXX_BIN}" ]; then
	CMAKE_ARGS+=("-DCMAKE_CXX_COMPILER=${CXX_BIN}")
fi

cmake "${CMAKE_ARGS[@]}"

echo "==> Building shermes and hermesvmlean_a (${TTUNLOV_BUILD_JOBS} jobs)"
cmake --build "${HERMES_BUILD}" --target shermes hermesvmlean_a --parallel "${TTUNLOV_BUILD_JOBS}"

SHERMES_BIN="$(find "${HERMES_BUILD}" -maxdepth 4 -type f -name shermes -perm -111 | head -n 1)"
HERMES_LEAN_ARCHIVE="$(find "${HERMES_BUILD}" -maxdepth 5 -type f -name 'libhermesvmlean_a.a' | head -n 1)"

if [ -z "${SHERMES_BIN}" ] || [ -z "${HERMES_LEAN_ARCHIVE}" ]; then
	echo "ERROR: Could not locate shermes or libhermesvmlean_a.a under ${HERMES_BUILD}" >&2
	exit 1
fi

echo "==> Staging shermes, self-contained libhermes_lean.a, and headers into ${DIST_DIR}"
cp -f "${SHERMES_BIN}" "${DIST_DIR}/bin/shermes"
cp -f "${SCRIPT_DIR}/include/hermes_bridge.h" "${DIST_DIR}/include/hermes_bridge.h"

# Merge libhermesvmlean_a.a with sibling static archives (jsi, boost_context) into a single
# self-contained libhermes_lean.a and strip default Extensions/Worker/Dummy objects so
# libhermes_bridge.a's selective installExtensions() (TextEncoder + TextDecoder only) is sole provider.
MRI_SCRIPT="${BUILD_ROOT}/merge_hermes_lean.mri"
{
	echo "CREATE ${DIST_DIR}/lib/libhermes_lean.a"
	echo "ADDLIB ${HERMES_LEAN_ARCHIVE}"
	for extra_name in libjsi.a libboost_context.a libhermesPublic.a; do
		extra_lib="$(find "${HERMES_BUILD}" -type f -name "${extra_name}" | head -n 1 || true)"
		if [ -n "${extra_lib}" ]; then
			echo "ADDLIB ${extra_lib}"
		fi
	done
	echo "SAVE"
	echo "END"
} >"${MRI_SCRIPT}"
ar -M <"${MRI_SCRIPT}"

# Remove default umbrella extension installer and unwanted prototype extension objects
# so libhermes_bridge.a's selective installExtensions() is the sole definition.
ar d "${DIST_DIR}/lib/libhermes_lean.a" Extensions.cpp.o Worker.cpp.o Dummy.cpp.o ContribExtensions.cpp.o ContribDummy.cpp.o 2>/dev/null || true
ranlib "${DIST_DIR}/lib/libhermes_lean.a"

# Stage self-contained Static Hermes C runtime headers required to compile shermes -emit-c units.
mkdir -p \
	"${DIST_DIR}/include/hermes/VM/JIT" \
	"${DIST_DIR}/include/hermes/VMLayouts" \
	"${DIST_DIR}/include/hermes/Support" \
	"${DIST_DIR}/include/hermes/FrontEndDefs"
shopt -s nullglob
for hdr in \
	"${HERMES_SRC}/include/hermes/VM/"static_h*.h \
	"${HERMES_SRC}/include/hermes/VM/"sh_*.h \
	"${HERMES_SRC}/include/hermes/VM/"*.def; do
	cp -f "${hdr}" "${DIST_DIR}/include/hermes/VM/"
done
for hdr in "${HERMES_SRC}/include/hermes/VM/JIT/"*.h; do
	cp -f "${hdr}" "${DIST_DIR}/include/hermes/VM/JIT/"
done
for hdr in "${HERMES_SRC}/include/hermes/VMLayouts/"sh_*.h; do
	cp -f "${hdr}" "${DIST_DIR}/include/hermes/VMLayouts/"
done
for hdr in "${HERMES_SRC}/include/hermes/Support/"sh_*.h; do
	cp -f "${hdr}" "${DIST_DIR}/include/hermes/Support/"
done
if [ -f "${HERMES_SRC}/include/hermes/FrontEndDefs/TypeOfIsTypes.h" ]; then
	cp -f "${HERMES_SRC}/include/hermes/FrontEndDefs/TypeOfIsTypes.h" \
		"${DIST_DIR}/include/hermes/FrontEndDefs/TypeOfIsTypes.h"
fi
if [ -d "${HERMES_BUILD}/include/hermes" ]; then
	cp -R "${HERMES_BUILD}/include/hermes/." "${DIST_DIR}/include/hermes/"
fi
if [ -f "${HERMES_BUILD}/lib/config/libhermesvm-config.h" ]; then
	cp -f "${HERMES_BUILD}/lib/config/libhermesvm-config.h" "${DIST_DIR}/include/libhermesvm-config.h"
fi
shopt -u nullglob
if [ ! -f "${DIST_DIR}/include/hermes/VM/static_h.h" ] || [ ! -f "${DIST_DIR}/include/libhermesvm-config.h" ]; then
	echo "ERROR: Expected Static Hermes headers (static_h.h, libhermesvm-config.h) were not found" >&2
	exit 1
fi

echo "==> Building libhermes_bridge.a"
build_bridge_archive
verify_no_libcxx11

echo "==> Build complete:"
echo "    shermes:          ${DIST_DIR}/bin/shermes"
echo "    libhermes_lean.a: ${DIST_DIR}/lib/libhermes_lean.a"
echo "    libhermes_bridge.a: ${DIST_DIR}/lib/libhermes_bridge.a"
echo "    header:           ${DIST_DIR}/include/hermes_bridge.h"
echo "    pinned commit:    ${TTUNLOV_HERMES_COMMIT}"
