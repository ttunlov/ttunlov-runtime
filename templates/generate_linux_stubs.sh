#!/usr/bin/env bash
# Generates minimal Linux dynamic link stubs (libc, libm, libdl, libpthread, librt),
# minimal CRT startup objects (crt1.o, crti.o, crtn.o), and minimal C headers
# for zero-SDK linking with ttunlov's bundled Clang + lld.
#
# Usage:
#   ./templates/generate_linux_stubs.sh \
#     --arch <x86-64|arm64> \
#     --out-dir <templates/linux/x86-64> \
#     [--cc <path-to-clang>] \
#     [--scan-archive <path.a> ...] \
#     [--sysroot-libc <path>]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ARCH="x86-64"
OUT_DIR=""
CC="${CC:-clang}"
SYSROOT_LIBC=""
SCAN_ARCHIVES=()

require_arg() {
	if [[ "$2" -lt 2 ]]; then
		echo "error: $1 requires a value" >&2
		exit 1
	fi
}

while [[ $# -gt 0 ]]; do
	case "$1" in
	--arch)
		require_arg "$1" "$#"
		ARCH="$2"; shift 2
		;;
	--out-dir)
		require_arg "$1" "$#"
		OUT_DIR="$2"; shift 2
		;;
	--cc)
		require_arg "$1" "$#"
		CC="$2"; shift 2
		;;
	--scan-archive)
		require_arg "$1" "$#"
		SCAN_ARCHIVES+=("$2"); shift 2
		;;
	--sysroot-libc)
		require_arg "$1" "$#"
		SYSROOT_LIBC="$2"; shift 2
		;;
	-h | --help)
		sed -n '2,13p' "$0"
		exit 0
		;;
	*)
		echo "Unknown argument: $1" >&2
		exit 1
		;;
	esac
done

if [[ -z "${OUT_DIR}" ]]; then
	echo "error: --out-dir is required" >&2
	exit 1
fi

case "${ARCH}" in
x86-64)
	TRIPLE="x86_64-unknown-linux-gnu"
	LD_LINUX="/lib64/ld-linux-x86-64.so.2"
	;;
arm64)
	TRIPLE="aarch64-unknown-linux-gnu"
	LD_LINUX="/lib/ld-linux-aarch64.so.1"
	;;
*)
	echo "error: unsupported Linux arch '${ARCH}' (expected x86-64 or arm64)" >&2
	exit 1
	;;
esac

LIB_DIR="${OUT_DIR}/lib"
INC_DIR="${OUT_DIR}/include"
mkdir -p "${LIB_DIR}" "${INC_DIR}"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

# Build a minimal dynamic link stub .so. Most symbols are left unversioned so
# Linux ld.so binds them to the host glibc's default version across releases;
# on x86-64, pthread_cond_* MUST carry @@GLIBC_2.3.2 and realpath MUST carry
# @@GLIBC_2.3 because glibc retains incompatible GLIBC_2.2.5 compat versions
# that unversioned UND refs would otherwise bind to (causing futex deadlocks
# on condition_variable teardown and EINVAL from realpath(path, NULL) in
# Rust's std::fs::canonicalize).
# Function symbols are emitted as STT_FUNC and data symbols as STT_OBJECT.
build_stub_so() {
	local soname="$1"
	local linkname="$2"
	local func_list_file="$3"
	local data_list_file="$4"
	local version_script="${5:-}"

	local stub_c="${TMP_DIR}/${linkname}.c"

	{
		echo "/* Auto-generated minimal dynamic link stub for ${soname} */"
		if [[ -s "${func_list_file}" ]]; then
			while IFS= read -r sym; do
				[[ -n "${sym}" ]] && echo "void ${sym}(void) {}"
			done <"${func_list_file}"
		fi
		if [[ -s "${data_list_file}" ]]; then
			while IFS= read -r sym; do
				[[ -n "${sym}" ]] && echo "void *${sym} = 0;"
			done <"${data_list_file}"
		fi
	} >"${stub_c}"

	local ver_flags=()
	if [[ -n "${version_script}" && -f "${version_script}" ]]; then
		ver_flags+=(-Wl,--version-script="${version_script}")
	fi

	"${CC}" --target="${TRIPLE}" \
		-shared -nostdlib -fPIC \
		-Wno-incompatible-library-redeclaration \
		-Wno-builtin-requires-header \
		-Wno-invalid-noreturn \
		-fuse-ld=lld \
		-Wl,--soname="${soname}" \
		"${ver_flags[@]}" \
		-o "${LIB_DIR}/${soname}" \
		"${stub_c}"

	ln -sf "${soname}" "${LIB_DIR}/${linkname}"
}

# Baseline glibc function symbols needed by C/C++/Rust runtimes.
LIBC_FUNC_SYMS=(
	__libc_start_main
	__cxa_atexit
	__cxa_finalize
	__errno_location
	_setjmp
	__sigsetjmp
	longjmp
	_exit
	abort
	exit
	malloc
	calloc
	realloc
	free
	posix_memalign
	aligned_alloc
	memcpy
	memmove
	memset
	memcmp
	memchr
	strlen
	strnlen
	strcmp
	strncmp
	strcpy
	strncpy
	strchr
	strrchr
	strstr
	strerror
	strerror_r
	strtol
	strtoul
	strtoll
	strtoull
	strtod
	strtof
	qsort
	bsearch
	getenv
	setenv
	unsetenv
	getcwd
	write
	read
	pread
	pwrite
	open
	open64
	close
	lseek
	lseek64
	fstat
	stat
	lstat
	fcntl
	ioctl
	isatty
	mmap
	mmap64
	munmap
	mprotect
	madvise
	sysconf
	syscall
	clock_gettime
	gettimeofday
	nanosleep
	sched_yield
	getpid
	sigaction
	sigaltstack
	sigemptyset
	dl_iterate_phdr
	printf
	fprintf
	sprintf
	snprintf
	vsnprintf
	puts
	fputs
	fwrite
	fread
	fflush
	fopen
	fclose
	poll
	epoll_create1
	epoll_ctl
	epoll_wait
	socket
	connect
	bind
	listen
	accept4
	send
	recv
	sendto
	recvfrom
	setsockopt
	getsockopt
	shutdown
	getaddrinfo
	freeaddrinfo
	gai_strerror
	pipe2
	dup2
	eventfd
	prctl
	getrandom
	unlink
	rename
	mkdir
	rmdir
	opendir
	readdir
	closedir
	realpath
	readlink
	chmod
	ftruncate
	fsync
	fdatasync
	fork
	execve
	waitpid
	kill
	pthread_mutexattr_init
	pthread_mutexattr_destroy
	pthread_mutexattr_settype
	pthread_condattr_init
	pthread_condattr_destroy
	pthread_condattr_setclock
	pthread_rwlock_init
	pthread_rwlock_destroy
	pthread_rwlock_rdlock
	pthread_rwlock_wrlock
	pthread_rwlock_unlock
)

# Baseline glibc data (STT_OBJECT) symbols.
LIBC_DATA_SYMS=(
	stdin
	stdout
	stderr
	environ
	__environ
	optarg
	optind
	opterr
	optopt
	tzname
	timezone
	daylight
)

LIBM_SYMS=(
	acos
	acosf
	acosh
	acoshf
	asin
	asinf
	asinh
	asinhf
	atan
	atanf
	atan2
	atan2f
	atanh
	atanhf
	cbrt
	cbrtf
	ceil
	ceilf
	copysign
	copysignf
	cos
	cosf
	cosh
	coshf
	exp
	expf
	exp2
	exp2f
	expm1
	expm1f
	fabs
	fabsf
	floor
	floorf
	fma
	fmaf
	fmod
	fmodf
	frexp
	frexpf
	hypot
	hypotf
	ldexp
	ldexpf
	log
	logf
	log10
	log10f
	log1p
	log1pf
	log2
	log2f
	modf
	modff
	nan
	nanf
	nextafter
	nextafterf
	pow
	powf
	remainder
	remainderf
	rint
	rintf
	round
	roundf
	sin
	sincos
	sincosf
	sinf
	sinh
	sinhf
	sqrt
	sqrtf
	tan
	tanf
	tanh
	tanhf
	trunc
	truncf
)

LIBDL_SYMS=(
	dlopen
	dlsym
	dlclose
	dlerror
	dladdr
)

LIBPTHREAD_SYMS=(
	pthread_create
	pthread_join
	pthread_detach
	pthread_self
	pthread_mutex_init
	pthread_mutex_destroy
	pthread_mutex_lock
	pthread_mutex_trylock
	pthread_mutex_unlock
	pthread_cond_init
	pthread_cond_destroy
	pthread_cond_wait
	pthread_cond_timedwait
	pthread_cond_signal
	pthread_cond_broadcast
	pthread_key_create
	pthread_key_delete
	pthread_getspecific
	pthread_setspecific
	pthread_once
	pthread_attr_init
	pthread_attr_destroy
	pthread_attr_setstacksize
	pthread_getattr_np
	pthread_attr_getstack
)

LIBRT_SYMS=(
	clock_gettime
	clock_getres
	clock_nanosleep
)

# glibc >= 2.34 exports pthread_* directly from libc.so.6 as well.
LIBC_FUNC_SYMS+=("${LIBPTHREAD_SYMS[@]}")

# If prebuilt archives were provided, scan undefined symbols and append any
# extra baseline libc symbols, preserving STT_FUNC vs STT_OBJECT from host libc.
NM_TOOL="$(command -v llvm-nm 2>/dev/null || command -v nm 2>/dev/null || true)"
if [[ "${#SCAN_ARCHIVES[@]}" -gt 0 && -n "${NM_TOOL}" ]]; then
	"${NM_TOOL}" -u "${SCAN_ARCHIVES[@]}" 2>/dev/null |
		awk '$1 == "U" { print $2 }' |
		sed 's/@.*//' |
		grep -E '^[A-Za-z_][A-Za-z0-9_]*$' |
		sort -u >"${TMP_DIR}/extra_syms.txt" || true
	if [[ -s "${TMP_DIR}/extra_syms.txt" ]]; then
		TARGET_LIBC=""
		if [[ -n "${SYSROOT_LIBC}" ]]; then
			if [[ ! -f "${SYSROOT_LIBC}" ]]; then
				echo "error: --sysroot-libc '${SYSROOT_LIBC}' not found" >&2
				exit 1
			fi
			TARGET_LIBC="${SYSROOT_LIBC}"
		else
			case "$(uname -m)" in
			x86_64 | amd64) HOST_ARCH="x86-64" ;;
			aarch64 | arm64) HOST_ARCH="arm64" ;;
			*) HOST_ARCH="" ;;
			esac
			if [[ "${ARCH}" == "${HOST_ARCH}" ]]; then
				TARGET_LIBC="$(ldd /bin/sh 2>/dev/null | awk '/libc\.so\.6/ { print $3; exit }' || true)"
			else
				echo "note: skipping host libc scan for cross-arch '${ARCH}' (pass --sysroot-libc to enable)" >&2
			fi
		fi
		if [[ -n "${TARGET_LIBC}" && -f "${TARGET_LIBC}" ]] && command -v nm >/dev/null 2>&1; then
			nm -D --defined-only "${TARGET_LIBC}" 2>/dev/null |
				awk '{ sub(/@.*/, "", $3); print $2, $3 }' |
				sort -u >"${TMP_DIR}/host_libc_typed_syms.txt"
			awk -v data_out="${TMP_DIR}/extra_data.txt" -v func_out="${TMP_DIR}/extra_funcs.txt" '
        NR == FNR {
          if (!($2 in sym_type)) {
            sym_type[$2] = $1
          }
          next
        }
        ($1 in sym_type) {
          t = sym_type[$1]
          if (t ~ /^[BbCcDdGgRrSsVv]$/) {
            print $1 > data_out
          } else if (t ~ /^[TtWwi]$/) {
            print $1 > func_out
          }
        }
      ' "${TMP_DIR}/host_libc_typed_syms.txt" "${TMP_DIR}/extra_syms.txt"
			if [[ -s "${TMP_DIR}/extra_data.txt" ]]; then
				mapfile -t EXTRA_DATA_SYMS <"${TMP_DIR}/extra_data.txt"
				LIBC_DATA_SYMS+=("${EXTRA_DATA_SYMS[@]}")
			fi
			if [[ -s "${TMP_DIR}/extra_funcs.txt" ]]; then
				mapfile -t EXTRA_FUNC_SYMS <"${TMP_DIR}/extra_funcs.txt"
				LIBC_FUNC_SYMS+=("${EXTRA_FUNC_SYMS[@]}")
			fi
		fi
	fi
fi

# Deduplicate symbol lists into temp files (excluding data symbols from funcs).
printf '%s\n' "${LIBC_DATA_SYMS[@]}" | sort -u >"${TMP_DIR}/libc_data.txt"
printf '%s\n' "${LIBC_FUNC_SYMS[@]}" | sort -u | grep -vxFf "${TMP_DIR}/libc_data.txt" >"${TMP_DIR}/libc_funcs.txt"
printf '%s\n' "${LIBM_SYMS[@]}" | sort -u >"${TMP_DIR}/libm_funcs.txt"
printf '%s\n' "${LIBDL_SYMS[@]}" | sort -u >"${TMP_DIR}/libdl_funcs.txt"
printf '%s\n' "${LIBPTHREAD_SYMS[@]}" | sort -u >"${TMP_DIR}/libpthread_funcs.txt"
printf '%s\n' "${LIBRT_SYMS[@]}" | sort -u >"${TMP_DIR}/librt_funcs.txt"
: >"${TMP_DIR}/empty.txt"

LIBC_VER_SCRIPT=""
PTHREAD_VER_SCRIPT=""
if [[ "${ARCH}" == "x86-64" ]]; then
	PTHREAD_VER_SCRIPT="${TMP_DIR}/glibc_2_3_2_cond.map"
	cat >"${PTHREAD_VER_SCRIPT}" <<'EOF'
GLIBC_2.3.2 {
  global:
    pthread_cond_init;
    pthread_cond_destroy;
    pthread_cond_wait;
    pthread_cond_timedwait;
    pthread_cond_signal;
    pthread_cond_broadcast;
};
EOF
	LIBC_VER_SCRIPT="${TMP_DIR}/glibc_libc.map"
	cat >"${LIBC_VER_SCRIPT}" <<'EOF'
GLIBC_2.3 {
  global:
    realpath;
};
GLIBC_2.3.2 {
  global:
    pthread_cond_init;
    pthread_cond_destroy;
    pthread_cond_wait;
    pthread_cond_timedwait;
    pthread_cond_signal;
    pthread_cond_broadcast;
};
EOF
fi

echo "==> Generating Linux dynamic link stubs in ${LIB_DIR} (${TRIPLE})"
build_stub_so "libc.so.6" "libc.so" "${TMP_DIR}/libc_funcs.txt" "${TMP_DIR}/libc_data.txt" "${LIBC_VER_SCRIPT}"
build_stub_so "libm.so.6" "libm.so" "${TMP_DIR}/libm_funcs.txt" "${TMP_DIR}/empty.txt"
build_stub_so "libdl.so.2" "libdl.so" "${TMP_DIR}/libdl_funcs.txt" "${TMP_DIR}/empty.txt"
build_stub_so "libpthread.so.0" "libpthread.so" "${TMP_DIR}/libpthread_funcs.txt" "${TMP_DIR}/empty.txt" "${PTHREAD_VER_SCRIPT}"
build_stub_so "librt.so.1" "librt.so" "${TMP_DIR}/librt_funcs.txt" "${TMP_DIR}/empty.txt"

# Generate minimal CRT startup objects (crt1.o, crti.o, crtn.o).
echo "==> Generating minimal CRT startup objects in ${LIB_DIR}"
if [[ "${ARCH}" == "x86-64" ]]; then
	cat >"${TMP_DIR}/crt1.S" <<'EOF'
.text
.globl _start
.type _start, @function
_start:
  xorl %ebp, %ebp
  movq %rdx, %r9
  popq %rsi
  movq %rsp, %rdx
  andq $-16, %rsp
  pushq %rax
  pushq %rsp
  xorl %r8d, %r8d
  xorl %ecx, %ecx
  leaq main(%rip), %rdi
  call __libc_start_main@PLT
  hlt
.size _start, .-_start
EOF
else
	cat >"${TMP_DIR}/crt1.S" <<'EOF'
.text
.globl _start
.type _start, @function
_start:
  mov x29, #0
  mov x30, #0
  mov x5, x0
  ldr x1, [sp]
  add x2, sp, #8
  mov x6, sp
  adrp x0, :got:main
  ldr x0, [x0, :got_lo12:main]
  mov x3, #0
  mov x4, #0
  bl __libc_start_main
  bl abort
.size _start, .-_start
EOF
fi

cat >"${TMP_DIR}/crti.S" <<'EOF'
.section .init,"ax",@progbits
.globl _init
.type _init, @function
_init:
.section .fini,"ax",@progbits
.globl _fini
.type _fini, @function
_fini:
EOF

cat >"${TMP_DIR}/crtn.S" <<'EOF'
.section .init,"ax",@progbits
  ret
.section .fini,"ax",@progbits
  ret
EOF

"${CC}" --target="${TRIPLE}" -c -fPIC -o "${LIB_DIR}/crt1.o" "${TMP_DIR}/crt1.S"
"${CC}" --target="${TRIPLE}" -c -fPIC -o "${LIB_DIR}/crti.o" "${TMP_DIR}/crti.S"
"${CC}" --target="${TRIPLE}" -c -fPIC -o "${LIB_DIR}/crtn.o" "${TMP_DIR}/crtn.S"

# Copy minimal self-contained C headers for zero-SDK compilation of
# shermes-emitted app_unit.c and app_config.c.
echo "==> Copying minimal OS C headers into ${INC_DIR}"
cp "${SCRIPT_DIR}/include/linux/"*.h "${INC_DIR}/"

cat >"${OUT_DIR}/dynamic-linker.txt" <<EOF
${LD_LINUX}
EOF

echo "==> Generated Linux stubs, CRT objects, and minimal headers in ${OUT_DIR}"
