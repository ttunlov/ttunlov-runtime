#ifndef _TTUNLOV_ERRNO_H
#define _TTUNLOV_ERRNO_H
#ifdef __cplusplus
extern "C" {
#endif
extern int *__errno_location(void);
#define errno (*__errno_location())
#ifdef __cplusplus
}
#endif
#endif
