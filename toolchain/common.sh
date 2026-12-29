#!/usr/bin/env bash
# Shared shell helpers and pinned LLVM manifest loader for toolchain/ scripts.
# Sourced by build_llvm_driver.sh, build_host_runtimes.sh, and extract_toolchain.sh.

# shellcheck source=llvm-manifest.env
source "${SCRIPT_DIR}/llvm-manifest.env"

print_usage() {
	local script_path="$1"
	local line_number=0
	local line=""
	while IFS= read -r line; do
		line_number=$((line_number + 1))
		if [[ "${line_number}" -eq 1 ]]; then
			continue
		fi
		if [[ "${line}" == \#* ]]; then
			printf '%s\n' "${line}"
		else
			break
		fi
	done <"${script_path}"
}

require_arg() {
	local flag_name="$1"
	local remaining_args="$2"
	if [[ "${remaining_args}" -lt 2 ]]; then
		echo "error: ${flag_name} requires a value" >&2
		exit 1
	fi
}

require_tools() {
	local tool
	for tool in "$@"; do
		if ! command -v "${tool}" >/dev/null 2>&1; then
			echo "error: required tool '${tool}' not found in PATH" >&2
			exit 1
		fi
	done
}

detect_host_platform() {
	case "$(uname -s)" in
	Linux) echo "linux" ;;
	Darwin) echo "macos" ;;
	MINGW* | MSYS* | CYGWIN*) echo "windows" ;;
	*)
		echo "error: unsupported host OS: $(uname -s)" >&2
		exit 1
		;;
	esac
}

detect_host_arch() {
	case "$(uname -m)" in
	x86_64 | amd64) echo "x86-64" ;;
	aarch64 | arm64) echo "arm64" ;;
	*)
		echo "error: unsupported host architecture: $(uname -m)" >&2
		exit 1
		;;
	esac
}

detect_jobs() {
	if command -v nproc >/dev/null 2>&1; then
		nproc
	elif command -v sysctl >/dev/null 2>&1; then
		sysctl -n hw.ncpu
	else
		echo "4"
	fi
}

verify_sha256_hash() {
	local expected_hash="$1"
	local file_path="$2"
	if command -v sha256sum >/dev/null 2>&1; then
		printf '%s  %s\n' "${expected_hash}" "${file_path}" | sha256sum -c -
	elif command -v shasum >/dev/null 2>&1; then
		printf '%s  %s\n' "${expected_hash}" "${file_path}" | shasum -a 256 -c -
	else
		echo "error: neither 'sha256sum' nor 'shasum' found in PATH" >&2
		exit 1
	fi
}

verify_sha256_file() {
	local checksum_file="$1"
	local checksum_dir
	checksum_dir="$(cd "$(dirname "${checksum_file}")" && pwd)"
	local checksum_name
	checksum_name="$(basename "${checksum_file}")"
	if command -v sha256sum >/dev/null 2>&1; then
		(cd "${checksum_dir}" && sha256sum -c "${checksum_name}" >&2)
	elif command -v shasum >/dev/null 2>&1; then
		(cd "${checksum_dir}" && shasum -a 256 -c "${checksum_name}" >&2)
	else
		echo "error: neither 'sha256sum' nor 'shasum' found in PATH" >&2
		exit 1
	fi
}

write_sha256_file() {
	local target_dir="$1"
	local target_name="$2"
	if command -v sha256sum >/dev/null 2>&1; then
		(cd "${target_dir}" && sha256sum "${target_name}" >"${target_name}.sha256")
	elif command -v shasum >/dev/null 2>&1; then
		(cd "${target_dir}" && shasum -a 256 "${target_name}" >"${target_name}.sha256")
	else
		echo "error: neither 'sha256sum' nor 'shasum' found in PATH" >&2
		exit 1
	fi
}

clean_stale_cmake_build_dir() {
	local build_dir="$1"
	local cache_file="${build_dir}/CMakeCache.txt"
	if [[ -f "${cache_file}" ]]; then
		local cached_dir
		cached_dir="$(grep -m1 '^CMAKE_CACHEFILE_DIR:INTERNAL=' "${cache_file}" | cut -d= -f2- || true)"
		if [[ -n "${cached_dir}" && "${cached_dir}" != "${build_dir}" ]]; then
			echo "==> Removing stale CMake build directory (${cached_dir} != ${build_dir})"
			rm -rf "${build_dir}"
		fi
	fi
}
