#!/usr/bin/env bash
# Atomic runtime extraction helper for ttunlov's bundled single-driver LLVM toolchain.
# Extracts a packaged .tar.zst archive into ~/.ttunlov/toolchain/<llvm-version>/.
#
# Usage:
#   ./toolchain/extract_toolchain.sh [<archive.tar.zst>] [--version <llvm-version>] [--dest <dir>] [--force]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=common.sh
source "${SCRIPT_DIR}/common.sh"

ARCHIVE=""
VERSION="${LLVM_VERSION}"
DEST_ROOT="${TTUNLOV_HOME:-${HOME}/.ttunlov}/toolchain"
DEST_ROOT_EXPLICIT=0
FORCE=0

while [[ $# -gt 0 ]]; do
	case "$1" in
	--version)
		require_arg "$1" "$#"
		VERSION="$2"
		shift 2
		;;
	--dest)
		require_arg "$1" "$#"
		DEST_ROOT="$2"
		DEST_ROOT_EXPLICIT=1
		shift 2
		;;
	--force)
		FORCE=1
		shift
		;;
	-h | --help)
		print_usage "$0"
		exit 0
		;;
	-*)
		echo "Unknown option: $1" >&2
		exit 1
		;;
	*)
		if [[ -n "${ARCHIVE}" ]]; then
			echo "error: unexpected extra argument: $1" >&2
			exit 1
		fi
		ARCHIVE="$1"
		shift
		;;
	esac
done

if [[ -z "${ARCHIVE}" ]]; then
	HOST_PLATFORM="$(detect_host_platform)"
	HOST_ARCH="$(detect_host_arch)"
	ARCHIVE="${SCRIPT_DIR}/dist/ttunlov-llvm-${VERSION}-${HOST_PLATFORM}-${HOST_ARCH}.tar.zst"
fi

if [[ ! -f "${ARCHIVE}" ]]; then
	echo "error: archive not found: ${ARCHIVE}" >&2
	exit 1
fi

require_tools zstd tar

if [[ "${DEST_ROOT_EXPLICIT}" -eq 0 && -n "${TTUNLOV_TOOLCHAIN_DIRECTORY:-}" ]]; then
	TARGET_DIR="${TTUNLOV_TOOLCHAIN_DIRECTORY}"
	PARENT_DIR="$(dirname "${TARGET_DIR}")"
else
	TARGET_DIR="${DEST_ROOT}/${VERSION}"
	PARENT_DIR="${DEST_ROOT}"
fi
MARKER="${TARGET_DIR}/.complete"

if [[ -f "${MARKER}" && "${FORCE}" -eq 0 ]]; then
	echo "${TARGET_DIR}"
	exit 0
fi

# Verify SHA-256 sidecar if present.
if [[ -f "${ARCHIVE}.sha256" ]]; then
	verify_sha256_file "${ARCHIVE}.sha256"
fi

mkdir -p "${PARENT_DIR}"
TMP_DIR="$(mktemp -d "${PARENT_DIR}/.extract-${VERSION}.XXXXXX")"
cleanup() {
	rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

zstd -dc "${ARCHIVE}" | tar -xf - -C "${TMP_DIR}"

if [[ ! -x "${TMP_DIR}/bin/clang" || ! -x "${TMP_DIR}/bin/ld.lld" ]]; then
	echo "error: extracted archive is missing bin/clang or bin/ld.lld" >&2
	exit 1
fi

touch "${TMP_DIR}/.complete"

if [[ -e "${TARGET_DIR}" ]]; then
	rm -rf "${TARGET_DIR}"
fi
mv "${TMP_DIR}" "${TARGET_DIR}"
trap - EXIT

echo "${TARGET_DIR}"
