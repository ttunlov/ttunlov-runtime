#ifndef _TTUNLOV_SETJMP_H
#define _TTUNLOV_SETJMP_H
#ifdef __cplusplus
extern "C" {
#endif
/* Must remain 8-byte aligned (matching glibc struct __jmp_buf_tag on x86-64 and
 * aarch64) so offsetof(SHJmpBuf, buf) == 8 matches libhermes_lean.a. */
typedef long jmp_buf[40];
int _setjmp(jmp_buf env) __attribute__((returns_twice));
void longjmp(jmp_buf env, int val) __attribute__((noreturn));
#define setjmp(env) _setjmp(env)
#ifdef __cplusplus
}
#endif
#endif
